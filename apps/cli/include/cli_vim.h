#ifndef CLI_VIM_H
#define CLI_VIM_H
#include "cli_buffer.h"
#include <stdint.h>
typedef enum {
    CLI_NORMAL,
    CLI_INSERT,
    CLI_VISUAL,
    CLI_VLINE,
    CLI_COMMAND,
    CLI_SEARCH,
    CLI_CONFIRM
} CliMode;
enum {
    CLI_KEY_LEFT = 0x110001,
    CLI_KEY_RIGHT,
    CLI_KEY_UP,
    CLI_KEY_DOWN,
    CLI_KEY_HOME,
    CLI_KEY_END,
    CLI_KEY_DELETE,
    CLI_KEY_BACKSPACE,
    CLI_KEY_PAGEUP,
    CLI_KEY_PAGEDOWN
};
typedef struct {
    CliBuffer *buffer;
    size_t cursor, anchor;
    CliMode mode, search_mode;
    char command[1024];
    size_t command_len;
    char message[256];
    bool command_ready, readonly;
    int screen_motion;
    size_t page_lines;
    size_t count, operator_count, desired_column;
    size_t insert_count, insert_record_start;
    bool insert_open;
    uint32_t pending, operator_key, object_prefix, last_find;
    uint32_t find_character;
    char *reg;
    size_t reg_len;
    bool reg_line, replaying, recording, search_backward, column_valid;
    uint32_t *repeat, *record;
    size_t repeat_len, record_len, record_cap;
    char search[1024];
    void *substitution;
} CliVim;
bool cli_vim_init(CliVim *, CliBuffer *);
void cli_vim_destroy(CliVim *);
void cli_vim_key(CliVim *, uint32_t);
bool cli_vim_paste(CliVim *, const char *, size_t);
void cli_vim_set_cursor(CliVim *, size_t);
const char *cli_vim_mode_name(const CliVim *);
/* Inclusive Visual selection converted to a half-open source range. */
bool cli_vim_selection(const CliVim *, size_t *from, size_t *to);
#endif
