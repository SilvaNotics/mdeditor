#ifndef CLI_LAYOUT_H
#define CLI_LAYOUT_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>

typedef enum { CLI_VIEW_LIVE, CLI_VIEW_SOURCE, CLI_VIEW_READ } CliView;
enum {
    CLI_BOLD = 1,
    CLI_ITALIC = 2,
    CLI_UNDERLINE = 4,
    CLI_STRIKE = 8,
    CLI_DIM = 16,
    CLI_REVERSE = 32
};
enum {
    CLI_ROLE_TEXT,
    CLI_ROLE_HEADING,
    CLI_ROLE_CODE,
    CLI_ROLE_QUOTE,
    CLI_ROLE_LINK,
    CLI_ROLE_RULE,
    CLI_ROLE_TABLE,
    CLI_ROLE_HIGHLIGHT,
    CLI_ROLE_TASK
};
typedef struct {
    uint32_t codepoint;
    size_t from, to;
    unsigned short flags;
    unsigned char role, width;
} CliCell;
typedef struct {
    CliCell *cells;
    size_t count, from, to;
    bool nowrap;
    size_t block_id;
    size_t capacity, columns;
} CliRow;
typedef struct {
    CliRow *rows;
    size_t count, capacity, source_len;
} CliLayout;

/* Byte offsets always refer to the original UTF-8 source. Initialize with {0}. */
bool cli_layout_build(CliLayout *, const char *data, size_t len, size_t width, CliView,
                      size_t cursor, size_t selection_from, size_t selection_to);
bool cli_layout_cursor(const CliLayout *, size_t offset, size_t *row, size_t *column);
size_t cli_layout_hit(const CliLayout *, size_t row, size_t column);
bool cli_layout_write(const CliLayout *, FILE *, bool color);
void cli_layout_destroy(CliLayout *);
#endif
