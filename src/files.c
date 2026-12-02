#ifndef _WIN32
#if defined(__linux__)
// renameat2 and RENAME_NOREPLACE are GNU extensions.
#define _GNU_SOURCE
#else
#define _POSIX_C_SOURCE 200809L
#endif
#if defined(__APPLE__)
// renamex_np and RENAME_EXCL are Darwin extensions.
#define _DARWIN_C_SOURCE
#endif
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

// ── Workspace operations: create, remove, rename and copy ────────────────────
// They live in the core rather than the bridge because the same rules apply to every path the
// editor touches: UTF-8 names, never following a symbolic link, and refusing instead of silently
// replacing an existing destination.

static int create_directory(const char *path)
{
    wchar_t *wide = wide_path(path);
    if (!wide)
        return MDEDITOR_IO;
    int ok = CreateDirectoryW(wide, NULL) != 0;
    free(wide);
    return ok ? MDEDITOR_OK : MDEDITOR_IO;
}

static int remove_tree(const wchar_t *path)
{
    DWORD attributes = GetFileAttributesW(path);
    if (attributes == INVALID_FILE_ATTRIBUTES)
        return MDEDITOR_IO;
    // A reparse point is a junction or a symlink: remove the link itself and never walk into it,
    // or deleting a link inside the workspace would delete a directory elsewhere.
    if (!(attributes & FILE_ATTRIBUTE_DIRECTORY) || (attributes & FILE_ATTRIBUTE_REPARSE_POINT)) {
        if (DeleteFileW(path) || RemoveDirectoryW(path))
            return MDEDITOR_OK;
        // A note synced from another program can carry the read-only attribute, which DeleteFileW
        // refuses. Clear it and try once more rather than failing the delete the user asked for.
        if ((attributes & FILE_ATTRIBUTE_READONLY) &&
            SetFileAttributesW(path, attributes & ~FILE_ATTRIBUTE_READONLY) &&
            (DeleteFileW(path) || RemoveDirectoryW(path)))
            return MDEDITOR_OK;
        return MDEDITOR_IO;
    }
    size_t length = wcslen(path);
    wchar_t *pattern = malloc((length + 3) * sizeof(wchar_t));
    if (!pattern)
        return MDEDITOR_MEMORY;
    wmemcpy(pattern, path, length);
    pattern[length] = L'\\';
    pattern[length + 1] = L'*';
    pattern[length + 2] = L'\0';
    WIN32_FIND_DATAW data;
    HANDLE find = FindFirstFileW(pattern, &data);
    free(pattern);
    if (find == INVALID_HANDLE_VALUE)
        return MDEDITOR_IO;
    int status = MDEDITOR_OK;
    do {
        if (wcscmp(data.cFileName, L".") == 0 || wcscmp(data.cFileName, L"..") == 0)
            continue;
        size_t name_length = wcslen(data.cFileName);
        wchar_t *child = malloc((length + 1 + name_length + 1) * sizeof(wchar_t));
        if (!child) {
            status = MDEDITOR_MEMORY;
            break;
        }
        wmemcpy(child, path, length);
        child[length] = L'\\';
        wmemcpy(child + length + 1, data.cFileName, name_length + 1);
        status = remove_tree(child);
        free(child);
        if (status != MDEDITOR_OK)
            break;
    } while (FindNextFileW(find, &data));
    FindClose(find);
    if (status == MDEDITOR_OK && !RemoveDirectoryW(path))
        status = MDEDITOR_IO;
    return status;
}

static int move_path(const char *from, const char *to)
{
    wchar_t *wide_from = wide_path(from);
    wchar_t *wide_to = wide_path(to);
    int status = MDEDITOR_IO;
    // Without MOVEFILE_REPLACE_EXISTING, MoveFileExW refuses an existing destination, which is the
    // rule here: a rename never destroys the file that was already there.
    if (wide_from && wide_to && MoveFileExW(wide_from, wide_to, 0))
        status = MDEDITOR_OK;
    free(wide_from);
    free(wide_to);
    return status;
}

static int create_file_exclusive(const char *path)
{
    wchar_t *wide = wide_path(path);
    if (!wide)
        return MDEDITOR_IO;
    HANDLE file = CreateFileW(wide, GENERIC_WRITE, 0, NULL, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, NULL);
    free(wide);
    if (file == INVALID_HANDLE_VALUE)
        return MDEDITOR_IO;
    return CloseHandle(file) ? MDEDITOR_OK : MDEDITOR_IO;
}

static int copy_file(const char *from, const char *to)
{
    wchar_t *wide_from = wide_path(from);
    wchar_t *wide_to = wide_path(to);
    int status = MDEDITOR_IO;
    if (wide_from && wide_to) {
        HANDLE source = CreateFileW(wide_from, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING,
                                    FILE_ATTRIBUTE_NORMAL, NULL);
        if (source != INVALID_HANDLE_VALUE) {
            LARGE_INTEGER size;
            if (GetFileType(source) == FILE_TYPE_DISK && GetFileSizeEx(source, &size)) {
                if (size.QuadPart > MDEDITOR_MAX_DOCUMENT_BYTES) {
                    status = MDEDITOR_LIMIT;
                } else {
                    HANDLE target = CreateFileW(wide_to, GENERIC_WRITE, 0, NULL, CREATE_NEW,
                                                FILE_ATTRIBUTE_NORMAL, NULL);
                    if (target != INVALID_HANDLE_VALUE) {
                        char chunk[65536];
                        status = MDEDITOR_OK;
                        while (status == MDEDITOR_OK) {
                            // ReadFile returns 0 at EOF as well as on error; the return value
                            // distinguishes the two and keeps a short copy from being reported
                            // as success.
                            DWORD read = 0;
                            if (!ReadFile(source, chunk, sizeof chunk, &read, NULL)) {
                                status = MDEDITOR_IO;
                                break;
                            }
                            if (read == 0)
                                break;
                            DWORD written = 0;
                            if (!WriteFile(target, chunk, read, &written, NULL) || written != read) {
                                status = MDEDITOR_IO;
                                break;
                            }
                        }
                        if (status == MDEDITOR_OK && !FlushFileBuffers(target))
                            status = MDEDITOR_IO;
                        if (!CloseHandle(target))
                            status = MDEDITOR_IO;
                        if (status != MDEDITOR_OK)
                            DeleteFileW(wide_to);
                    }
                }
            }
            CloseHandle(source);
        }
    }
    free(wide_from);
    free(wide_to);
    return status;
}
#else
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

// ── Workspace operations: create, remove, rename and copy ────────────────────
// The mode comes from the umask, like a document this editor creates; lstat is used throughout so
// a symbolic link is removed itself instead of the directory it points at.

static int create_directory(const char *path)
{
    return mkdir(path, 0777) == 0 ? MDEDITOR_OK : MDEDITOR_IO;
}

static int remove_tree(const char *path)
{
    struct stat info;
    if (lstat(path, &info) != 0)
        return MDEDITOR_IO;
    if (!S_ISDIR(info.st_mode))
        return unlink(path) == 0 ? MDEDITOR_OK : MDEDITOR_IO;
    DIR *directory = opendir(path);
    if (!directory)
        return MDEDITOR_IO;
    int status = MDEDITOR_OK;
    struct dirent *entry;
    while ((entry = readdir(directory)) != NULL) {
        if (strcmp(entry->d_name, ".") == 0 || strcmp(entry->d_name, "..") == 0)
            continue;
        size_t length = strlen(path);
        size_t name_length = strlen(entry->d_name);
        char *child = malloc(length + 1 + name_length + 1);
        if (!child) {
            status = MDEDITOR_MEMORY;
            break;
        }
        memcpy(child, path, length);
        child[length] = '/';
        memcpy(child + length + 1, entry->d_name, name_length + 1);
        status = remove_tree(child);
        free(child);
        if (status != MDEDITOR_OK)
            break;
    }
    closedir(directory);
    if (status == MDEDITOR_OK && rmdir(path) != 0)
        status = MDEDITOR_IO;
    return status;
}

static int move_path(const char *from, const char *to)
{
#if defined(__linux__)
    // RENAME_NOREPLACE makes "never replace an existing destination" atomic. The old
    // lstat-then-rename check left a window in which a file created by another process was
    // silently replaced.
#ifndef RENAME_NOREPLACE
#define RENAME_NOREPLACE (1 << 0)
#endif
    return renameat2(AT_FDCWD, from, AT_FDCWD, to, RENAME_NOREPLACE) == 0 ? MDEDITOR_OK
                                                                          : MDEDITOR_IO;
#elif defined(__APPLE__)
    // renamex_np is the macOS equivalent; RENAME_EXCL refuses an existing destination.
#ifndef RENAME_EXCL
#define RENAME_EXCL 0x00000004
#endif
    extern int renamex_np(const char *, const char *, unsigned int);
    return renamex_np(from, to, RENAME_EXCL) == 0 ? MDEDITOR_OK : MDEDITOR_IO;
#else
    struct stat info;
    // Fallback for Unix without an atomic no-replace rename. The destination is checked first;
    // this is still a small race, but no such platform is built by the release workflow.
    if (lstat(to, &info) == 0 || errno != ENOENT)
        return MDEDITOR_IO;
    return rename(from, to) == 0 ? MDEDITOR_OK : MDEDITOR_IO;
#endif
}

static int create_file_exclusive(const char *path)
{
    // O_EXCL is what makes "new file" safe: a name that appeared since the page checked is refused
    // by the kernel instead of being replaced.
    int fd = open(path, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
    if (fd < 0)
        return MDEDITOR_IO;
    return close(fd) == 0 ? MDEDITOR_OK : MDEDITOR_IO;
}

static int copy_file(const char *from, const char *to)
{
    int source = open(from, O_RDONLY | O_CLOEXEC);
    if (source < 0)
        return MDEDITOR_IO;
    struct stat info;
    if (fstat(source, &info) != 0 || !S_ISREG(info.st_mode)) {
        close(source);
        return MDEDITOR_IO;
    }
    if (info.st_size > MDEDITOR_MAX_DOCUMENT_BYTES) {
        close(source);
        return MDEDITOR_LIMIT;
    }
    int target = open(to, O_WRONLY | O_CREAT | O_EXCL | O_CLOEXEC, 0666);
    if (target < 0) {
        close(source);
        return MDEDITOR_IO;
    }
    int status = MDEDITOR_OK;
    char chunk[65536];
    while (status == MDEDITOR_OK) {
        ssize_t count = read(source, chunk, sizeof chunk);
        if (count < 0 && errno == EINTR)
            continue;
        if (count < 0) {
            status = MDEDITOR_IO;
            break;
        }
        if (count == 0)
            break;
        ssize_t offset = 0;
        while (offset < count) {
            ssize_t written = write(target, chunk + offset, (size_t)(count - offset));
            if (written < 0 && errno == EINTR)
                continue;
            if (written <= 0) {
                status = MDEDITOR_IO;
                break;
            }
            offset += written;
        }
    }
    if (status == MDEDITOR_OK && fsync(target) != 0)
        status = MDEDITOR_IO;
    if (close(target) != 0)
        status = MDEDITOR_IO;
    close(source);
    if (status != MDEDITOR_OK)
        unlink(to);
    return status;
}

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

int mdeditor_create_file(const char *path)
{
    if (!valid_path(path))
        return MDEDITOR_ARGUMENT;
    return create_file_exclusive(path);
}

int mdeditor_create_directory(const char *path)
{
    if (!valid_path(path))
        return MDEDITOR_ARGUMENT;
    return create_directory(path);
}

int mdeditor_remove(const char *path)
{
    if (!valid_path(path))
        return MDEDITOR_ARGUMENT;
#ifdef _WIN32
    // The recursive walk works on UTF-16 so it can build child paths without re-encoding. Passing
    // the UTF-8 bytes straight in made every delete fail with a garbage path, so the conversion is
    // explicit here and the helper is only ever called with a wide string.
    wchar_t *wide = wide_path(path);
    if (!wide)
        return MDEDITOR_IO;
    int status = remove_tree(wide);
    free(wide);
    return status;
#else
    return remove_tree(path);
#endif
}

int mdeditor_rename(const char *from, const char *to)
{
    if (!valid_path(from) || !valid_path(to))
        return MDEDITOR_ARGUMENT;
    return move_path(from, to);
}

int mdeditor_copy_file(const char *from, const char *to)
{
    if (!valid_path(from) || !valid_path(to))
        return MDEDITOR_ARGUMENT;
    return copy_file(from, to);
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

// Imported images are binary, so they take the same atomic path as a document but skip the UTF-8
// check that exists to protect Markdown.
int mdeditor_write_bytes(const char *path, const char *data, size_t len)
{
    if (!valid_path(path) || !data)
        return MDEDITOR_ARGUMENT;
    if (len > MDEDITOR_MAX_DOCUMENT_BYTES)
        return MDEDITOR_LIMIT;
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
