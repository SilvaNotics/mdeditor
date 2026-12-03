#define _XOPEN_SOURCE 700
#define _XOPEN_SOURCE_EXTENDED 1
#ifdef __APPLE__
#define _DARWIN_C_SOURCE 1
#endif
#include "cli_app.h"
#include "cli_buffer.h"
#include "cli_layout.h"
#include "cli_vim.h"
#include "mdeditor.h"
#include <curses.h>
#include <errno.h>
#include <limits.h>
#include <locale.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <termios.h>
#include <unistd.h>
#include <utf8proc.h>

enum { PASTE_BEGIN = KEY_MAX + 1, PASTE_END };
static volatile sig_atomic_t interrupted, suspended, resized;

static void signal_event(int value) {
    if (value == SIGTSTP)
        suspended = 1;
    else if (value == SIGCONT || value == SIGWINCH)
        resized = 1;
    else
        interrupted = value;
}

typedef struct {
    CliBuffer buffer;
    CliVim vim;
    CliLayout layout;
    CliView view;
    size_t top, pan, pan_block, help_top;
    bool numbers, wrap, help, quit, follow;
    int rows, columns, gutter;
} App;

static size_t line_number(const CliBuffer *buffer, size_t offset) {
    size_t line = 1;
    for (size_t i = 0; i < offset && i < buffer->len; ++i)
        if (buffer->data[i] == '\n')
            ++line;
    return line;
}

static const char *view_name(CliView view) {
    return view == CLI_VIEW_LIVE ? "LIVE" : view == CLI_VIEW_SOURCE ? "SOURCE" : "READING";
}

static void message(App *app, const char *text) {
    snprintf(app->vim.message, sizeof app->vim.message, "%s", text);
}

/* UI strings are untrusted too: a file name must not move the terminal cursor. */
static void text_at(int y, int x, const char *text, int room, attr_t style) {
    if (room <= 0 || y < 0 || x < 0)
        return;
    move(y, x);
    attrset(style);
    size_t left = strlen(text);
    const utf8proc_uint8_t *at = (const utf8proc_uint8_t *)text;
    while (left && room > 0) {
        utf8proc_int32_t cp;
        utf8proc_ssize_t length = utf8proc_iterate(at, (utf8proc_ssize_t)left, &cp);
        if (length < 1) {
            cp = 0xfffd;
            length = 1;
        }
        at += length;
        left -= (size_t)length;
        if (cp < 32 || cp == 127 || (cp >= 128 && cp < 160))
            cp = '?';
        int width = utf8proc_charwidth(cp);
        if (width < 0)
            width = 1;
        if (width > room)
            break;
        wchar_t wide[2] = {(wchar_t)cp, 0};
        addnwstr(wide, 1);
        room -= width;
    }
}

static attr_t cell_style(const CliCell *cell) {
    attr_t style = COLOR_PAIR(cell->role + 1);
    if (cell->flags & CLI_BOLD)
        style |= A_BOLD;
    if (cell->flags & CLI_ITALIC) {
#ifdef A_ITALIC
        style |= A_ITALIC;
#else
        style |= A_UNDERLINE;
#endif
    }
    if (cell->flags & (CLI_UNDERLINE | CLI_STRIKE))
        style |= A_UNDERLINE;
    if (cell->flags & CLI_DIM)
        style |= A_DIM;
    if (cell->flags & CLI_REVERSE)
        style |= A_REVERSE;
    return style;
}

static void draw_row(const App *app, const CliRow *row, int y, size_t selection_from,
                     size_t selection_to) {
    size_t column = 0, pan = 0;
    if (row->nowrap || !app->wrap)
        pan = row->block_id == app->pan_block ? app->pan : 0;
    int room = app->columns - app->gutter;
    for (size_t i = 0; i < row->count; ++i) {
        const CliCell *cell = &row->cells[i];
        size_t next = column + cell->width;
        if (column < pan || column - pan + cell->width > (size_t)room) {
            column = next;
            continue;
        }
        if (!cell->width)
            continue; /* Attached to the preceding base below. */
        wchar_t chars[CCHARW_MAX] = {(wchar_t)cell->codepoint, 0};
        size_t count = 1;
        while (i + 1 < row->count && !row->cells[i + 1].width) {
            ++i;
            if (count + 1 < CCHARW_MAX)
                chars[count++] = (wchar_t)row->cells[i].codepoint;
        }
        attr_t style = cell_style(cell);
        if (selection_to > selection_from && cell->to > selection_from && cell->from < selection_to)
            style |= A_REVERSE;
        cchar_t glyph;
        setcchar(&glyph, chars, style & ~A_COLOR, (short)PAIR_NUMBER(style), NULL);
        mvadd_wch(y, app->gutter + (int)(column - pan), &glyph);
        column = next;
    }
}

static const char *help_lines[] = {
    "MDEditor  /  Vim Markdown editor",
    "",
    "F2                 Live / Source / Reading",
    "h j k l, arrows    Move in source; gj / gk move on screen",
    "w b e  0 ^ $       Words and line; gg / G jump to start / end",
    "f F t T ; ,  %     Find a character; repeat; matching brackets",
    "i a I A o O        Insert; Esc returns to Normal",
    "d c y + motion     Delete / change / yank; dd cc yy whole line",
    "iw aw, i( a( i\"    Word / quote / bracket text objects",
    "v / V              Character / line selection; p P paste",
    "u  Ctrl-R  .       Undo / redo / repeat last edit",
    "/pattern ?pattern  Search (POSIX ERE); n / N repeat",
    ":s/old/new/g        Substitute line; :%s/old/new/gc whole file",
    ":w [path]  :w!     Save; explicit overwrite of external changes",
    ":q  :q!  :wq  :x   Quit; discard; save and quit",
    ":e[!] path         Open file (refuses unsaved edits without !)",
    ":set [no]number    Source line numbers",
    ":set [no]wrap      Soft wrapping",
    "Alt-Left / Right   Pan the current wide code block / table",
    "Mouse / wheel      Place the caret / scroll",
    "",
    "Images show descriptions and paths; math / diagrams remain text.",
    "Internal unnamed register; manual saving. No plugins or macros.",
    "",
    "Press Esc, q or F1 to close help."};

static void scroll_help(App *app, int delta) {
    size_t count = sizeof help_lines / sizeof *help_lines;
    size_t height = app->rows > 2 ? (size_t)(app->rows - 2) : 1;
    size_t last = count > height ? count - height : 0;
    if (delta < 0)
        app->help_top = app->help_top > (size_t)-delta ? app->help_top + delta : 0;
    else
        app->help_top += (size_t)delta;
    if (app->help_top > last)
        app->help_top = last;
}

static bool render(App *app) {
    getmaxyx(stdscr, app->rows, app->columns);
    if (app->rows < 3 || app->columns < 4) {
        erase();
        text_at(0, 0, "Resize terminal", app->columns, A_BOLD);
        refresh();
        return true;
    }
    size_t source_top = app->top < app->layout.count ? app->layout.rows[app->top].from : 0;
    app->gutter = 0;
    if (app->numbers && app->view == CLI_VIEW_SOURCE) {
        size_t last = line_number(&app->buffer, app->buffer.len);
        do {
            ++app->gutter;
            last /= 10;
        } while (last);
        app->gutter += 2;
        if (app->gutter > app->columns / 3)
            app->gutter = 0;
    }
    size_t selection_from = app->vim.cursor, selection_to = app->vim.cursor;
    cli_vim_selection(&app->vim, &selection_from, &selection_to);
    size_t width = app->wrap ? (size_t)(app->columns - app->gutter) : MDEDITOR_MAX_DOCUMENT_BYTES;
    if (!cli_layout_build(&app->layout, app->buffer.data, app->buffer.len, width, app->view,
                          app->vim.cursor, selection_from, selection_to))
        return false;
    size_t cursor_row = 0, cursor_column = 0, mapped_column = 0;
    cli_layout_cursor(&app->layout, app->vim.cursor, &cursor_row, &cursor_column);
    cli_layout_cursor(&app->layout, source_top, &app->top, &mapped_column);
    size_t height = (size_t)(app->rows - 2);
    if (app->follow) {
        if (cursor_row < app->top)
            app->top = cursor_row;
        if (cursor_row >= app->top + height)
            app->top = cursor_row - height + 1;
        if (cursor_row < app->layout.count) {
            const CliRow *row = &app->layout.rows[cursor_row];
            if (app->pan_block != row->block_id) {
                app->pan = 0;
                app->pan_block = row->block_id;
            }
            if (row->nowrap || !app->wrap) {
                size_t room = (size_t)(app->columns - app->gutter);
                if (cursor_column < app->pan)
                    app->pan = cursor_column;
                if (cursor_column >= app->pan + room)
                    app->pan = cursor_column - room + 1;
            } else
                app->pan = 0;
        }
    }
    if (app->top >= app->layout.count)
        app->top = app->layout.count ? app->layout.count - 1 : 0;
    erase();
    size_t previous_line = 0;
    for (size_t index = app->top; index < app->layout.count && index < app->top + height; ++index) {
        int y = (int)(index - app->top);
        if (app->gutter) {
            size_t line = line_number(&app->buffer, app->layout.rows[index].from);
            if (line != previous_line) {
                char number[32];
                snprintf(number, sizeof number, "%*zu", app->gutter - 2, line);
                text_at(y, 0, number, app->gutter - 1, A_DIM);
            }
            previous_line = line;
        }
        draw_row(app, &app->layout.rows[index], y, selection_from, selection_to);
    }
    if (app->help) {
        scroll_help(app, 0);
        erase();
        for (size_t i = 0; i + app->help_top < sizeof help_lines / sizeof *help_lines && i < height;
             ++i)
            text_at((int)i, 1, help_lines[i + app->help_top], app->columns - 2,
                    i + app->help_top ? A_NORMAL : A_BOLD);
    }
    attrset(A_REVERSE);
    mvhline(app->rows - 2, 0, ' ', app->columns);
    char status[2048];
    snprintf(status, sizeof status, " %s  %s%s  %s%s  %zu:%zu", cli_vim_mode_name(&app->vim),
             view_name(app->view), app->vim.readonly ? " [RO]" : "",
             app->buffer.path ? app->buffer.path : "[New document]",
             cli_buffer_dirty(&app->buffer) ? " [+]" : "",
             line_number(&app->buffer, app->vim.cursor), cursor_column + 1);
    text_at(app->rows - 2, 0, status, app->columns, A_REVERSE);
    bool command = app->vim.mode == CLI_COMMAND || app->vim.mode == CLI_SEARCH;
    if (command) {
        char prompt[sizeof app->vim.command + 2];
        snprintf(prompt, sizeof prompt, "%c%s",
                 app->vim.mode == CLI_COMMAND ? ':' : (app->vim.search_backward ? '?' : '/'),
                 app->vim.command);
        text_at(app->rows - 1, 0, prompt, app->columns, A_NORMAL);
        curs_set(1);
    } else {
        text_at(app->rows - 1, 0,
                app->help             ? "Esc/q close help | j/k scroll"
                : app->vim.message[0] ? app->vim.message
                                      : "F2 view   :help   :w save   :q quit",
                app->columns, A_NORMAL);
        bool visible = !app->help && app->view != CLI_VIEW_READ && cursor_row >= app->top &&
                       cursor_row < app->top + height;
        size_t pan = cursor_row < app->layout.count &&
                             app->layout.rows[cursor_row].block_id == app->pan_block
                         ? app->pan
                         : 0;
        if (visible && cursor_column >= pan &&
            cursor_column - pan < (size_t)(app->columns - app->gutter)) {
            move((int)(cursor_row - app->top), app->gutter + (int)(cursor_column - pan));
            curs_set(app->vim.mode == CLI_INSERT ? 1 : 2);
        } else
            curs_set(0);
    }
    app->vim.page_lines = height;
    refresh();
    return true;
}

static bool save(App *app, const char *path, bool force) {
    if (app->vim.readonly) {
        message(app, "Read-only view");
        return false;
    }
    char error[256];
    if (!cli_buffer_save(&app->buffer, path, force, error, sizeof error)) {
        message(app, error);
        return false;
    }
    snprintf(app->vim.message, sizeof app->vim.message, "Written %zu bytes", app->buffer.len);
    return true;
}

static void ex_command(App *app) {
    char command[sizeof app->vim.command];
    memcpy(command, app->vim.command, sizeof command);
    app->vim.command_ready = false;
    app->vim.command[0] = 0;
    app->vim.command_len = 0;
    char *argument = command;
    while (*argument && *argument != ' ' && *argument != '\t')
        ++argument;
    if (*argument)
        *argument++ = 0;
    while (*argument == ' ' || *argument == '\t')
        ++argument;
    if (!strcmp(command, "q!") || !strcmp(command, "quit!"))
        app->quit = true;
    else if (!strcmp(command, "q") || !strcmp(command, "quit")) {
        if (cli_buffer_dirty(&app->buffer))
            message(app, "Unsaved changes; use :w or :q!");
        else
            app->quit = true;
    } else if (!strcmp(command, "w") || !strcmp(command, "w!")) {
        save(app, *argument ? argument : NULL, command[1] == '!');
    } else if (!strcmp(command, "wq") || !strcmp(command, "wq!") || !strcmp(command, "x")) {
        if (!strcmp(command, "x") && !cli_buffer_dirty(&app->buffer))
            app->quit = true;
        else if (save(app, *argument ? argument : NULL, strchr(command, '!') != NULL))
            app->quit = true;
    } else if (!strcmp(command, "e") || !strcmp(command, "e!")) {
        if (cli_buffer_dirty(&app->buffer) && command[1] != '!') {
            message(app, "Unsaved changes; use :w or :e! path");
        } else {
            CliBuffer next = {0};
            char error[256];
            const char *path = *argument ? argument : app->buffer.path;
            if (!path)
                message(app, "No file name");
            else if (!cli_buffer_load(&next, path, !app->vim.readonly, error, sizeof error)) {
                message(app, error);
                cli_buffer_destroy(&next);
            } else {
                bool readonly = app->vim.readonly;
                cli_vim_destroy(&app->vim);
                cli_buffer_destroy(&app->buffer);
                app->buffer = next;
                cli_vim_init(&app->vim, &app->buffer);
                app->vim.readonly = readonly;
                app->top = app->pan = 0;
            }
        }
    } else if (!strcmp(command, "help") || !strcmp(command, "h")) {
        app->help = true;
        app->help_top = 0;
    } else if (!strcmp(command, "set")) {
        if (!strcmp(argument, "number") || !strcmp(argument, "nu"))
            app->numbers = true;
        else if (!strcmp(argument, "nonumber") || !strcmp(argument, "nonu"))
            app->numbers = false;
        else if (!strcmp(argument, "wrap"))
            app->wrap = true;
        else if (!strcmp(argument, "nowrap"))
            app->wrap = false;
        else
            message(app, "Options: number, nonumber, wrap, nowrap");
    } else if (!strcmp(command, "view")) {
        if (!strcmp(argument, "live"))
            app->view = CLI_VIEW_LIVE;
        else if (!strcmp(argument, "source"))
            app->view = CLI_VIEW_SOURCE;
        else if (!strcmp(argument, "read"))
            app->view = CLI_VIEW_READ;
        else
            message(app, "Views: live, source, read");
    } else {
        char *end = NULL;
        errno = 0;
        unsigned long line = strtoul(command, &end, 10);
        if (*command && !errno && end && !*end && line > 0) {
            size_t at = 0;
            while (line > 1 && at < app->buffer.len)
                if (app->buffer.data[at++] == '\n')
                    --line;
            cli_vim_set_cursor(&app->vim, at);
        } else
            message(app, "Unknown command; :help lists supported commands");
    }
}

static void mouse_event(App *app) {
    MEVENT event;
    if (getmouse(&event) != OK)
        return;
    if (event.bstate & BUTTON4_PRESSED) {
        if (app->help) {
            scroll_help(app, -3);
            return;
        }
        app->top = app->top > 3 ? app->top - 3 : 0;
        app->follow = false;
    }
#ifdef BUTTON5_PRESSED
    else if (event.bstate & BUTTON5_PRESSED) {
        size_t height = app->rows > 2 ? (size_t)(app->rows - 2) : 1;
        if (app->help) {
            scroll_help(app, 3);
            return;
        }
        if (app->top + height < app->layout.count)
            app->top += 3;
        app->follow = false;
    }
#endif
    else if ((event.bstate & (BUTTON1_PRESSED | BUTTON1_CLICKED)) && event.y >= 0 &&
             event.y < app->rows - 2 && event.x >= app->gutter) {
        size_t row = app->top + (size_t)event.y;
        if (row < app->layout.count) {
            size_t pan = app->layout.rows[row].block_id == app->pan_block ? app->pan : 0;
            cli_vim_set_cursor(&app->vim, cli_layout_hit(&app->layout, row,
                                                         (size_t)(event.x - app->gutter) + pan));
            app->follow = true;
        }
    }
}

static void screen_motion(App *app) {
    if (!app->vim.screen_motion)
        return;
    size_t row, column;
    if (cli_layout_cursor(&app->layout, app->vim.cursor, &row, &column)) {
        long target = (long)row + app->vim.screen_motion;
        if (target < 0)
            target = 0;
        if ((size_t)target >= app->layout.count)
            target = (long)app->layout.count - 1;
        if (target >= 0)
            cli_vim_set_cursor(&app->vim, cli_layout_hit(&app->layout, (size_t)target, column));
    }
    app->vim.screen_motion = 0;
}

static void paste(App *app) {
    char *data = NULL;
    size_t len = 0, capacity = 0;
    const char end[] = "\033[201~";
    char tail[sizeof end - 1] = {0};
    size_t seen = 0;
    bool overflow = false, complete = false, cancelled = false;
    bool discard = app->help || app->vim.readonly || app->view == CLI_VIEW_READ;
    keypad(stdscr, FALSE);
    while (!interrupted || interrupted == SIGINT) {
        if (interrupted == SIGINT)
            cancelled = true;
        wint_t key;
        int status = get_wch(&key);
        if (status == ERR)
            continue;
        if (status != OK)
            continue;
        unsigned char bytes[4];
        int count = utf8proc_encode_char((utf8proc_int32_t)key, bytes);
        if (count < 1)
            continue;
        for (int i = 0; i < count; ++i) {
            memmove(tail, tail + 1, sizeof tail - 1);
            tail[sizeof tail - 1] = (char)bytes[i];
            ++seen;
        }
        bool collect = !discard && !cancelled && !overflow;
        if (collect && len + (size_t)count + 1 > capacity) {
            size_t next = capacity ? capacity * 2 : 4096;
            char *grown = realloc(data, next);
            if (!grown)
                overflow = true;
            else {
                data = grown;
                capacity = next;
            }
        }
        if (collect && !overflow) {
            memcpy(data + len, bytes, (size_t)count);
            len += (size_t)count;
            data[len] = 0;
        }
        if (seen >= sizeof tail && !memcmp(tail, end, sizeof tail)) {
            if (collect && !overflow)
                len -= sizeof tail;
            complete = true;
            break;
        }
        /* Drain canceled/oversized batches too: their remainder must never become commands. */
        if (len > MDEDITOR_MAX_DOCUMENT_BYTES + sizeof tail)
            overflow = true;
    }
    keypad(stdscr, TRUE);
    if (cancelled || interrupted == SIGINT)
        message(app, "Paste canceled");
    else if (overflow)
        message(app, "Paste exceeds memory or document limit");
    else if (complete && !interrupted && !discard &&
             !cli_vim_paste(&app->vim, data ? data : "", len))
        message(app, "Paste failed");
    free(data);
}

static void handle_key(App *app, int status, wint_t key) {
    if (status == KEY_CODE_YES) {
        if (key == KEY_RESIZE) {
            resized = 1;
            return;
        }
        if (key == PASTE_BEGIN) {
            paste(app);
            return;
        }
        if (key == KEY_MOUSE) {
            mouse_event(app);
            return;
        }
        if (key == KEY_F(1)) {
            app->help = !app->help;
            app->help_top = 0;
            return;
        }
        if (key == KEY_F(2)) {
            cli_vim_key(&app->vim, 27);
            app->view = (CliView)((app->view + 1) % 3);
            app->follow = true;
            return;
        }
        if (key == KEY_SLEFT || key == KEY_SRIGHT) {
            if (key == KEY_SLEFT)
                app->pan = app->pan > 8 ? app->pan - 8 : 0;
            else
                app->pan += 8;
            app->follow = false;
            return;
        }
        switch (key) {
        case KEY_LEFT:
            key = CLI_KEY_LEFT;
            break;
        case KEY_RIGHT:
            key = CLI_KEY_RIGHT;
            break;
        case KEY_UP:
            key = CLI_KEY_UP;
            break;
        case KEY_DOWN:
            key = CLI_KEY_DOWN;
            break;
        case KEY_HOME:
            key = CLI_KEY_HOME;
            break;
        case KEY_END:
            key = CLI_KEY_END;
            break;
        case KEY_DC:
            key = CLI_KEY_DELETE;
            break;
        case KEY_BACKSPACE:
            key = CLI_KEY_BACKSPACE;
            break;
        case KEY_PPAGE:
            key = CLI_KEY_PAGEUP;
            break;
        case KEY_NPAGE:
            key = CLI_KEY_PAGEDOWN;
            break;
        case KEY_ENTER:
            key = '\r';
            break;
        default:
            return;
        }
    }
    if (app->help) {
        if (key == 27 || key == 'q')
            app->help = false;
        else if (key == 'j' || key == CLI_KEY_DOWN)
            scroll_help(app, 1);
        else if (key == 'k' || key == CLI_KEY_UP)
            scroll_help(app, -1);
        else if (key == CLI_KEY_PAGEDOWN || key == 6)
            scroll_help(app, app->rows - 2);
        else if (key == CLI_KEY_PAGEUP || key == 2)
            scroll_help(app, 2 - app->rows);
        return;
    }
    if (key == 3)
        key = 27;
    if (key == 26) {
        suspended = 1;
        return;
    }
    bool readonly = app->vim.readonly;
    if (app->view == CLI_VIEW_READ)
        app->vim.readonly = true;
    cli_vim_key(&app->vim, (uint32_t)key);
    app->vim.readonly = readonly;
    screen_motion(app);
    if (app->vim.command_ready)
        ex_command(app);
    app->follow = true;
}

int cli_app_run(const char *path, bool create, bool readonly) {
    if (!isatty(STDIN_FILENO) || !isatty(STDOUT_FILENO)) {
        fputs("mdeditor: interactive editing requires a terminal; use cat or render for pipes\n",
              stderr);
        return 1;
    }
    struct termios terminal_mode;
    if (tcgetattr(STDIN_FILENO, &terminal_mode) != 0) {
        perror("mdeditor: could not read terminal settings");
        return 1;
    }
    if (!setlocale(LC_ALL, "") || MB_CUR_MAX < 4) {
        fputs("mdeditor: a UTF-8 locale is required (for example LC_CTYPE=en_US.UTF-8)\n", stderr);
        return 1;
    }
    App app = {.view = readonly ? CLI_VIEW_READ : CLI_VIEW_LIVE,
               .numbers = true,
               .wrap = true,
               .follow = true};
    char error[256];
    bool loaded = path ? cli_buffer_load(&app.buffer, path, create, error, sizeof error)
                       : cli_buffer_init(&app.buffer, "", 0);
    if (!loaded) {
        fprintf(stderr, "mdeditor: %s\n", path ? error : "Out of memory");
        cli_buffer_destroy(&app.buffer);
        return 1;
    }
    if (!cli_vim_init(&app.vim, &app.buffer)) {
        cli_buffer_destroy(&app.buffer);
        return 1;
    }
    app.vim.readonly = readonly;
    /* Leave an explicitly configured terminal escape timeout intact. */
    if (!getenv("ESCDELAY"))
        setenv("ESCDELAY", "25", 0);
    SCREEN *screen = newterm(NULL, stdout, stdin);
    if (!screen) {
        tcsetattr(STDIN_FILENO, TCSANOW, &terminal_mode);
        fputs("mdeditor: terminal initialization failed; check TERM\n", stderr);
        cli_vim_destroy(&app.vim);
        cli_buffer_destroy(&app.buffer);
        return 1;
    }
    raw();
    noecho();
    nonl();
    keypad(stdscr, TRUE);
    wtimeout(stdscr, 80);
    mouseinterval(0);
    mousemask(ALL_MOUSE_EVENTS, NULL);
    define_key("\033[200~", PASTE_BEGIN);
    define_key("\033[201~", PASTE_END);
    define_key("\033[1;3D", KEY_SLEFT);
    define_key("\033[1;3C", KEY_SRIGHT);
    if (has_colors()) {
        start_color();
        use_default_colors();
        short palette[] = {-1,         COLOR_CYAN, COLOR_YELLOW, COLOR_GREEN, COLOR_BLUE,
                           COLOR_CYAN, COLOR_CYAN, COLOR_YELLOW, COLOR_GREEN};
        for (size_t i = 0; i < sizeof palette / sizeof *palette; ++i)
            init_pair((short)(i + 1), palette[i], -1);
    }
    interrupted = suspended = resized = 0;
    const int signals[] = {SIGINT, SIGTERM, SIGHUP, SIGTSTP, SIGCONT, SIGWINCH};
    struct sigaction previous[sizeof signals / sizeof *signals];
    struct sigaction action = {0};
    action.sa_handler = signal_event;
    sigemptyset(&action.sa_mask);
    for (size_t i = 0; i < sizeof signals / sizeof *signals; ++i)
        sigaction(signals[i], &action, &previous[i]);
    fputs("\033[?2004h", stdout);
    fflush(stdout);
    int result = 0;
    bool redraw = true;
    while (!app.quit) {
        if (interrupted == SIGINT) {
            interrupted = 0;
            cli_vim_key(&app.vim, 27);
            redraw = true;
        } else if (interrupted)
            break;
        if (suspended) {
            suspended = 0;
            fputs("\033[?2004l", stdout);
            def_prog_mode();
            endwin();
            tcsetattr(STDIN_FILENO, TCSANOW, &terminal_mode);
            fflush(stdout);
            struct sigaction stop = {0};
            stop.sa_handler = SIG_DFL;
            sigemptyset(&stop.sa_mask);
            sigaction(SIGTSTP, &stop, NULL);
            raise(SIGTSTP);
            sigaction(SIGTSTP, &action, NULL);
            reset_prog_mode();
            fputs("\033[?2004h", stdout);
            resized = 1;
        }
        if (resized) {
            resized = 0;
            struct winsize size;
            if (ioctl(STDOUT_FILENO, TIOCGWINSZ, &size) == 0 && size.ws_row && size.ws_col &&
                is_term_resized(size.ws_row, size.ws_col))
                resizeterm(size.ws_row, size.ws_col);
            clearok(stdscr, TRUE);
            redraw = true;
        }
        if (redraw && !render(&app)) {
            result = 1;
            break;
        }
        redraw = false;
        wint_t key;
        int status = get_wch(&key);
        if (status != ERR) {
            handle_key(&app, status, key);
            redraw = true;
        }
    }
    fputs("\033[?2004l\033[0 q", stdout);
    endwin();
    fflush(stdout);
    for (size_t i = 0; i < sizeof signals / sizeof *signals; ++i)
        sigaction(signals[i], &previous[i], NULL);
    delscreen(screen);
    cli_layout_destroy(&app.layout);
    cli_vim_destroy(&app.vim);
    cli_buffer_destroy(&app.buffer);
    if (result)
        fputs("mdeditor: could not lay out document\n", stderr);
    if (tcsetattr(STDIN_FILENO, TCSANOW, &terminal_mode) != 0) {
        perror("mdeditor: could not restore terminal settings");
        result = 1;
    }
    return result;
}
