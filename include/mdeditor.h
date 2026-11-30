#ifndef MDEDITOR_H
#define MDEDITOR_H

#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    char *data;
    size_t len;
} mdeditor_buffer;

enum {
    MDEDITOR_OK = 0,
    MDEDITOR_ARGUMENT,
    MDEDITOR_IO,
    MDEDITOR_UTF8,
    MDEDITOR_MEMORY,
    MDEDITOR_RENDER
};

/* Paths are NUL-terminated UTF-8. Text can contain NUL and is sized in bytes.
 * Successful output is NUL-terminated. Free it with mdeditor_free.
 * A failed read or render leaves the output buffer empty. */
int mdeditor_read_file(const char *path, mdeditor_buffer *out);
int mdeditor_write_file(const char *path, const char *data, size_t len);
int mdeditor_render(const char *data, size_t len, int preview, mdeditor_buffer *out);
const char *mdeditor_error(int status);
void mdeditor_free(void *data);

#ifdef __cplusplus
}
#endif
#endif
