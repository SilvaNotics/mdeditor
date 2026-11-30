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

static FILE *open_read(const char *path)
{
    wchar_t *wide = wide_path(path);
    FILE *file = wide ? _wfopen(wide, L"rb") : NULL;
    free(wide);
    return file;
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
#include <sys/stat.h>
#include <unistd.h>

static FILE *open_read(const char *path)
{
    return fopen(path, "rb");
}

static int write_atomic(const char *path, const char *data, size_t len)
{
    static const char suffix[] = ".mdeditor-XXXXXX";
    struct stat original;
    int exists = lstat(path, &original) == 0;
    if ((exists && !S_ISREG(original.st_mode)) || (!exists && errno != ENOENT))
        return MDEDITOR_IO;
    const char *name = strrchr(path, '/');
    size_t prefix = name ? (size_t)(name - path) + 1 : 0;
    char *temp = malloc(prefix + sizeof suffix);
    if (!temp)
        return MDEDITOR_MEMORY;
    memcpy(temp, path, prefix);
    memcpy(temp + prefix, suffix, sizeof suffix);
    int fd = mkstemp(temp);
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

int mdeditor_read_file(const char *path, mdeditor_buffer *out)
{
    if (!out)
        return MDEDITOR_ARGUMENT;
    *out = (mdeditor_buffer){0};
    if (!valid_path(path))
        return MDEDITOR_ARGUMENT;
    FILE *file = open_read(path);
    if (!file)
        return MDEDITOR_IO;
    buffer_builder buffer = {0};
    char chunk[8192];
    size_t count;
    mdeditor_append(&buffer, "", 0);
    while (buffer.status == MDEDITOR_OK && (count = fread(chunk, 1, sizeof chunk, file)) != 0)
        mdeditor_append(&buffer, chunk, count);
    if (ferror(file))
        buffer.status = MDEDITOR_IO;
    if (fclose(file) != 0)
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
    if (!mdeditor_valid_utf8(data, len))
        return MDEDITOR_UTF8;
    return write_atomic(path, data, len);
}
