#ifndef CLI_BUFFER_H
#define CLI_BUFFER_H
#include <stdbool.h>
#include <stddef.h>
typedef struct CliSnapshot CliSnapshot;
typedef struct {
    char *data;
    size_t len;
    char *path;
    char *saved;
    size_t saved_len;
    bool disk_exists, crlf, transaction;
    CliSnapshot *undo, *redo, *pending;
} CliBuffer;
bool cli_buffer_init(CliBuffer *, const char *, size_t);
void cli_buffer_destroy(CliBuffer *);
bool cli_buffer_load(CliBuffer *, const char *path, bool create, char *error, size_t error_size);
bool cli_buffer_save(CliBuffer *, const char *path, bool force, char *error, size_t error_size);
bool cli_buffer_dirty(const CliBuffer *);
/* Byte offsets; replacement bytes are preserved exactly. Begin/end groups a whole command. */
bool cli_buffer_begin(CliBuffer *, size_t cursor);
void cli_buffer_end(CliBuffer *);
bool cli_buffer_replace(CliBuffer *, size_t from, size_t to, const char *, size_t);
bool cli_buffer_undo(CliBuffer *, size_t *cursor);
bool cli_buffer_redo(CliBuffer *, size_t *cursor);
#endif
