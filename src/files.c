#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include "internal.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#include <fcntl.h>
#include <io.h>

static wchar_t *wide_path(const char *path)
{
    int count = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, NULL, 0);
    if (count <= 0 || (size_t)count > SIZE_MAX / sizeof(wchar_t))
        return NULL;
    wchar_t *result = malloc((size_t)count * sizeof(wchar_t));
    if (result && !MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, path, -1, result, count)) {
        free(result);
        return NULL;
    }
    return result;
}

static int open_read(const char *path, FILE **out)
{
    wchar_t *wide = wide_path(path);
    if (!wide)
        return MDEDITOR_IO;
    // Avoid opening the Win32 device namespace. Extended-length disk paths still work.
    if (wcsncmp(wide, L"\\\\.\\", 4) == 0) {
        free(wide);
        return MDEDITOR_IO;
    }
    HANDLE handle = CreateFileW(wide, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE |
                               FILE_SHARE_DELETE, NULL, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL);
    free(wide);
    if (handle == INVALID_HANDLE_VALUE)
        return MDEDITOR_IO;
    LARGE_INTEGER size;
    if (GetFileType(handle) != FILE_TYPE_DISK || !GetFileSizeEx(handle, &size)) {
        CloseHandle(handle);
        return MDEDITOR_IO;
    }
    if (size.QuadPart > MDEDITOR_MAX_DOCUMENT_BYTES) {
        CloseHandle(handle);
        return MDEDITOR_LIMIT;
    }
    int fd = _open_osfhandle((intptr_t)handle, _O_RDONLY | _O_BINARY);
    if (fd < 0) {
        CloseHandle(handle);
        return MDEDITOR_IO;
    }
    *out = _fdopen(fd, "rb");
    if (!*out) {
        _close(fd);
        return MDEDITOR_IO;
    }
    return MDEDITOR_OK;
}

static int write_atomic(const char *path, const char *data, size_t len)
{
    static LONG sequence;
    wchar_t *wide = wide_path(path);
    if (!wide)
        return MDEDITOR_IO;
    wchar_t *name = wcsrchr(wide, L'\\');
    wchar_t *slash = wcsrchr(wide, L'/');
    if (slash && (!name || slash > name))
        name = slash;
    size_t prefix = name ? (size_t)(name - wide) + 1 : (wide[0] && wide[1] == L':' ? 2 : 0);
    if (prefix > SIZE_MAX / sizeof(wchar_t) - 40) {
        free(wide);
        return MDEDITOR_MEMORY;
    }
    wchar_t *temp = malloc((prefix + 40) * sizeof(wchar_t));
    if (!temp) {
        free(wide);
        return MDEDITOR_MEMORY;
    }
    wmemcpy(temp, wide, prefix);
    HANDLE file = INVALID_HANDLE_VALUE;
    for (int attempt = 0; attempt < 32; ++attempt) {
        swprintf(temp + prefix, 40, L".mdeditor-%08lx-%08lx.tmp",
                 (unsigned long)GetCurrentProcessId(), (unsigned long)InterlockedIncrement(&sequence));
        file = CreateFileW(temp, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
        if (file != INVALID_HANDLE_VALUE || GetLastError() != ERROR_FILE_EXISTS)
            break;
    }
    int ok = file != INVALID_HANDLE_VALUE;
    if (ok) {
        while (len != 0 && ok) {
            DWORD count = len > 65536 ? 65536 : (DWORD)len;
            DWORD written = 0;
            ok = WriteFile(file, data, count, &written, NULL) && written == count;
            data += written;
            len -= written;
        }
        if (ok)
            ok = FlushFileBuffers(file);
        if (!CloseHandle(file))
            ok = 0;
        if (ok)
            ok = MoveFileExW(temp, wide, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH);
        if (!ok)
            DeleteFileW(temp);
    }
    free(temp);
    free(wide);
    return ok ? MDEDITOR_OK : MDEDITOR_IO;
}
#else
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

static int open_read(const char *path, FILE **out)
{
    // Opening a FIFO for a blocking read would wait before we could check its type.
    int fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC | O_NOCTTY);
    if (fd < 0)
        return MDEDITOR_IO;
    struct stat info;
    if (fstat(fd, &info) != 0 || !S_ISREG(info.st_mode)) {
        close(fd);
        return MDEDITOR_IO;
    }
    if (info.st_size > MDEDITOR_MAX_DOCUMENT_BYTES) {
        close(fd);
        return MDEDITOR_LIMIT;
    }
    *out = fdopen(fd, "rb");
    if (!*out) {
        close(fd);
        return MDEDITOR_IO;
    }
    return MDEDITOR_OK;
}

// A rename is only durable once the directory entry itself is on disk. The data
// is already in place at this point, so a file system that rejects a directory
// sync (or a full disk) must not be reported as a failed write.
static void sync_directory(const char *path)
{
    const char *slash = strrchr(path, '/');
    char *directory;
    if (!slash) {
        directory = strdup(".");
    } else if (slash == path) {
        directory = strdup("/");
    } else {
        size_t length = (size_t)(slash - path);
        directory = malloc(length + 1);
        if (directory) {
            memcpy(directory, path, length);
            directory[length] = '\0';
        }
    }
    if (!directory)
        return;
    int fd = open(directory, O_RDONLY | O_CLOEXEC);
    if (fd >= 0) {
        (void)fsync(fd);
        close(fd);
    }
    free(directory);
}

// A document created by this editor should get the mode the user's umask asks for, which is what
// open(..., 0666) does. mkstemp always creates 0600, so the name is built here and the file opened
// with O_EXCL instead; a name another writer already took is retried.
static int create_temp(char *temp, size_t capacity, size_t prefix)
{
    static unsigned long sequence;
    for (int attempt = 0; attempt < 32; ++attempt) {
        unsigned long number = __sync_add_and_fetch(&sequence, 1);
        int length = snprintf(temp + prefix, capacity - prefix, ".mdeditor-%lx-%lx.tmp",
                              (unsigned long)getpid(), number);
        if (length <= 0 || (size_t)length >= capacity - prefix)
            return -1;
        int fd = open(temp, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
        if (fd >= 0 || errno != EEXIST)
            return fd;
    }
    return -1;
}

static int write_atomic(const char *path, const char *data, size_t len)
{
    struct stat original;
    int exists = lstat(path, &original) == 0;
    if ((exists && !S_ISREG(original.st_mode)) || (!exists && errno != ENOENT))
        return MDEDITOR_IO;
    const char *name = strrchr(path, '/');
    size_t prefix = name ? (size_t)(name - path) + 1 : 0;
    if (prefix > SIZE_MAX - 64)
        return MDEDITOR_MEMORY;
    size_t capacity = prefix + 64;
    char *temp = malloc(capacity);
    if (!temp)
        return MDEDITOR_MEMORY;
    memcpy(temp, path, prefix);
    int fd = create_temp(temp, capacity, prefix);
    int ok = fd >= 0;
    if (ok) {
        while (len != 0 && ok) {
            size_t count = len > 65536 ? 65536 : len;
            ssize_t written = write(fd, data, count);
            if (written < 0 && errno == EINTR)
                continue;
            if (written <= 0) {
                ok = 0;
            } else {
                data += written;
                len -= (size_t)written;
            }
        }
        if (ok && exists)
            ok = fchmod(fd, original.st_mode & 0777) == 0;
        if (ok)
            ok = fsync(fd) == 0;
        if (close(fd) != 0)
            ok = 0;
        if (ok)
            ok = rename(temp, path) == 0;
        if (ok)
            sync_directory(path);
        if (!ok)
            unlink(temp);
    }
    free(temp);
    return ok ? MDEDITOR_OK : MDEDITOR_IO;
}
#endif

static int valid_path(const char *path)
{
    return path && *path && mdeditor_valid_utf8(path, strlen(path));
}

static int regular_file(const char *path)
{
#ifdef _WIN32
    wchar_t *wide = wide_path(path);
    if (!wide)
        return 0;
    // Same device-namespace guard as open_read: a console is not a document.
    if (wcsncmp(wide, L"\\\\.\\", 4) == 0) {
        free(wide);
        return 0;
    }
    DWORD attributes = GetFileAttributesW(wide);
    free(wide);
    return attributes != INVALID_FILE_ATTRIBUTES && !(attributes & FILE_ATTRIBUTE_DIRECTORY);
#else
    struct stat info;
    return stat(path, &info) == 0 && S_ISREG(info.st_mode);
#endif
}

int mdeditor_open_argument(int argc, const char *const *argv, char *path, size_t capacity)
{
    if (!argv || !path || capacity == 0)
        return 0;
    for (int i = 1; i < argc; ++i) {
        const char *candidate = argv[i];
        if (!candidate || candidate[0] == '-' || !valid_path(candidate))
            continue;
        size_t length = strlen(candidate);
        if (length >= capacity || !regular_file(candidate))
            continue;
        memcpy(path, candidate, length + 1);
        return 1;
    }
    return 0;
}

int mdeditor_read_file(const char *path, mdeditor_buffer *out)
{
    if (!out)
        return MDEDITOR_ARGUMENT;
    *out = (mdeditor_buffer){0};
    if (!valid_path(path))
        return MDEDITOR_ARGUMENT;
    FILE *file;
    int status = open_read(path, &file);
    if (status != MDEDITOR_OK)
        return status;
    buffer_builder buffer = { .limit = MDEDITOR_MAX_DOCUMENT_BYTES };
    char chunk[8192];
    mdeditor_append(&buffer, "", 0);
    while (buffer.status == MDEDITOR_OK) {
        size_t count = fread(chunk, 1, sizeof chunk, file);
        if (ferror(file)) {
            buffer.status = MDEDITOR_IO;
            break;
        }
        mdeditor_append(&buffer, chunk, count);
        if (count < sizeof chunk)
            break;
    }
    if (fclose(file) != 0 && buffer.status == MDEDITOR_OK)
        buffer.status = MDEDITOR_IO;
    if (buffer.status == MDEDITOR_OK && !mdeditor_valid_utf8(buffer.value.data, buffer.value.len))
        buffer.status = MDEDITOR_UTF8;
    if (buffer.status == MDEDITOR_OK)
        *out = buffer.value;
    else
        free(buffer.value.data);
    return buffer.status;
}

int mdeditor_write_file(const char *path, const char *data, size_t len)
{
    if (!valid_path(path) || !data)
        return MDEDITOR_ARGUMENT;
    if (len > MDEDITOR_MAX_DOCUMENT_BYTES)
        return MDEDITOR_LIMIT;
    if (!mdeditor_valid_utf8(data, len))
        return MDEDITOR_UTF8;
    return write_atomic(path, data, len);
}

int mdeditor_session_read(const char *path, mdeditor_buffer *out)
{
    if (!out)
        return MDEDITOR_ARGUMENT;
    memset(out, 0, sizeof *out);
    int status = mdeditor_read_file(path, out);
    // A session file is JSON and small; a larger one is not something this editor wrote, so it is
    // refused instead of handed to the page.
    if (status == MDEDITOR_OK && out->len > MDEDITOR_MAX_SESSION_BYTES) {
        mdeditor_free(out->data);
        out->data = NULL;
        out->len = 0;
        return MDEDITOR_LIMIT;
    }
    return status;
}

int mdeditor_session_write(const char *path, const char *data, size_t len)

{
    if (len > MDEDITOR_MAX_SESSION_BYTES)
        return MDEDITOR_LIMIT;
    return mdeditor_write_file(path, data, len);
}
