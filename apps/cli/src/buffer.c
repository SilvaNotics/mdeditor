#define _POSIX_C_SOURCE 200809L
#include "cli_buffer.h"
#include "mdeditor.h"
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
struct CliSnapshot {
    char *data;
    size_t len, cursor;
    CliSnapshot *next;
};
static char *copy(const char *s, size_t n) {
    char *p = malloc(n + 1);
    if (p) {
        if (n)
            memcpy(p, s, n);
        p[n] = 0;
    }
    return p;
}
static void clear(CliSnapshot **s) {
    while (*s) {
        CliSnapshot *p = *s;
        *s = p->next;
        free(p->data);
        free(p);
    }
}
static CliSnapshot *snapshot(CliBuffer *b, size_t cursor) {
    CliSnapshot *s = calloc(1, sizeof *s);
    if (!s)
        return NULL;
    s->data = copy(b->data, b->len);
    if (!s->data) {
        free(s);
        return NULL;
    }
    s->len = b->len;
    s->cursor = cursor;
    return s;
}
static bool error_out(char *e, size_t n, const char *s) {
    if (e && n)
        snprintf(e, n, "%s", s);
    return false;
}
bool cli_buffer_init(CliBuffer *b, const char *s, size_t n) {
    memset(b, 0, sizeof *b);
    if (n > MDEDITOR_MAX_DOCUMENT_BYTES || (!s && n))
        return false;
    b->data = copy(s, n);
    b->saved = copy(s, n);
    if (!b->data || !b->saved) {
        cli_buffer_destroy(b);
        return false;
    }
    b->len = b->saved_len = n;
    for (size_t i = 0; i < n; i++)
        if (s[i] == '\n') {
            b->crlf = i > 0 && s[i - 1] == '\r';
            break;
        }
    return true;
}
void cli_buffer_destroy(CliBuffer *b) {
    free(b->data);
    free(b->saved);
    free(b->path);
    clear(&b->undo);
    clear(&b->redo);
    clear(&b->pending);
    memset(b, 0, sizeof *b);
}
bool cli_buffer_load(CliBuffer *b, const char *path, bool create, char *error, size_t error_size) {
    mdeditor_buffer raw = {0};
    struct stat st;
    bool exists = lstat(path, &st) == 0;
    if (!exists && (!create || errno != ENOENT))
        return error_out(error, error_size, "Cannot open file");
    int status = exists ? mdeditor_read_file(path, &raw) : MDEDITOR_OK;
    if (status)
        return error_out(error, error_size, mdeditor_error(status));
    CliBuffer next;
    if (!cli_buffer_init(&next, raw.data, raw.len)) {
        mdeditor_free(raw.data);
        return error_out(error, error_size, "Out of memory");
    }
    mdeditor_free(raw.data);
    next.path = copy(path, strlen(path));
    if (!next.path) {
        cli_buffer_destroy(&next);
        return error_out(error, error_size, "Out of memory");
    }
    next.disk_exists = exists;
    cli_buffer_destroy(b);
    *b = next;
    return true;
}
bool cli_buffer_save(CliBuffer *b, const char *path, bool force, char *error, size_t error_size) {
    const char *target = path && *path ? path : b->path;
    if (!target)
        return error_out(error, error_size, "No file name");
    bool same = b->path && !strcmp(target, b->path);
    struct stat st;
    bool exists = lstat(target, &st) == 0;
    if (!force) {
        if (same && b->disk_exists) {
            mdeditor_buffer raw = {0};
            int status = mdeditor_read_file(target, &raw);
            bool match = !status && raw.len == b->saved_len && !memcmp(raw.data, b->saved, raw.len);
            mdeditor_free(raw.data);
            if (!match)
                return error_out(error, error_size,
                                 "File changed outside editor; use :w! to overwrite");
        } else if (exists)
            return error_out(error, error_size, "File exists; use :w! to overwrite");
    }
    char *saved = copy(b->data, b->len), *newpath = copy(target, strlen(target));
    if (!saved || !newpath) {
        free(saved);
        free(newpath);
        return error_out(error, error_size, "Out of memory");
    }
    int status = mdeditor_write_file(target, b->data, b->len);
    if (status) {
        free(saved);
        free(newpath);
        return error_out(error, error_size, mdeditor_error(status));
    }
    free(b->saved);
    free(b->path);
    b->saved = saved;
    b->saved_len = b->len;
    b->path = newpath;
    b->disk_exists = true;
    return true;
}
bool cli_buffer_dirty(const CliBuffer *b) {
    return b->len != b->saved_len || (b->len && memcmp(b->data, b->saved, b->len));
}
bool cli_buffer_begin(CliBuffer *b, size_t cursor) {
    if (b->transaction)
        return true;
    b->pending = snapshot(b, cursor);
    if (!b->pending)
        return false;
    b->transaction = true;
    return true;
}
void cli_buffer_end(CliBuffer *b) {
    if (!b->transaction)
        return;
    b->transaction = false;
    CliSnapshot *s = b->pending;
    b->pending = NULL;
    if (s->len == b->len && !memcmp(s->data, b->data, b->len)) {
        clear(&s);
        return;
    }
    clear(&b->redo);
    s->next = b->undo;
    b->undo = s;
}
bool cli_buffer_replace(CliBuffer *b, size_t from, size_t to, const char *s, size_t n) {
    if (from > to || to > b->len || n > MDEDITOR_MAX_DOCUMENT_BYTES ||
        b->len - (to - from) > MDEDITOR_MAX_DOCUMENT_BYTES - n)
        return false;
    bool own = !b->transaction;
    if (own && !cli_buffer_begin(b, from))
        return false;
    size_t len = b->len - (to - from) + n;
    char *p = malloc(len + 1);
    if (!p) {
        if (own)
            cli_buffer_end(b);
        return false;
    }
    memcpy(p, b->data, from);
    if (n)
        memcpy(p + from, s, n);
    memcpy(p + from + n, b->data + to, b->len - to);
    p[len] = 0;
    free(b->data);
    b->data = p;
    b->len = len;
    if (own)
        cli_buffer_end(b);
    return true;
}
static bool restore(CliBuffer *b, CliSnapshot **from, CliSnapshot **to, size_t *cursor) {
    cli_buffer_end(b);
    if (!*from)
        return false;
    CliSnapshot *current = snapshot(b, *cursor);
    if (!current)
        return false;
    CliSnapshot *s = *from;
    *from = s->next;
    current->next = *to;
    *to = current;
    free(b->data);
    b->data = s->data;
    b->len = s->len;
    *cursor = s->cursor;
    free(s);
    return true;
}
bool cli_buffer_undo(CliBuffer *b, size_t *cursor) {
    return restore(b, &b->undo, &b->redo, cursor);
}
bool cli_buffer_redo(CliBuffer *b, size_t *cursor) {
    return restore(b, &b->redo, &b->undo, cursor);
}
