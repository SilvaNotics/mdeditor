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
    MDEDITOR_RENDER,
    MDEDITOR_LIMIT
};

#define MDEDITOR_MAX_DOCUMENT_BYTES (16u * 1024u * 1024u)
#define MDEDITOR_MAX_HTML_BYTES (64u * 1024u * 1024u)
#define MDEDITOR_MAX_SESSION_BYTES (64u * 1024u)

/* Paths are NUL-terminated UTF-8. Text can contain NUL and is sized in bytes.
 * Documents are limited to 16 MiB and rendered HTML to 64 MiB.
 * Reads accept only regular files. Successful output is NUL-terminated.
 * Free it with mdeditor_free.
 * A failed read or render leaves the output buffer empty. */
int mdeditor_read_file(const char *path, mdeditor_buffer *out);
int mdeditor_write_file(const char *path, const char *data, size_t len);
/* Picks the file an application was asked to open from its command line, such as a drag onto
 * the executable or an "Open with" launch. Arguments are UTF-8 and start with the program name;
 * the first argument that names an existing regular file wins, while options (a leading '-')
 * and missing or directory arguments are skipped. Writes the path, NUL-terminated, and returns
 * 1 when one is found, 0 otherwise. A path that does not fit is skipped. */
int mdeditor_open_argument(int argc, const char *const *argv, char *path, size_t capacity);
/* The editor's session state — the window, the sidebars and the files that were open — lives in
 * its own small file beside the settings instead of the settings file itself. Writes are atomic
 * like document writes; reads accept only regular UTF-8 JSON up to MDEDITOR_MAX_SESSION_BYTES. */
int mdeditor_session_read(const char *path, mdeditor_buffer *out);
int mdeditor_session_write(const char *path, const char *data, size_t len);
/* Preview output can contain untrusted raw HTML and must be sanitized before display.
 * With preview set to zero, source HTML is escaped. */
int mdeditor_render(const char *data, size_t len, int preview, mdeditor_buffer *out);
const char *mdeditor_error(int status);
void mdeditor_free(void *data);

#ifdef __cplusplus
}
#endif
#endif
