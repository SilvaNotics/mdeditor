#include "cli_vim.h"
#include <ctype.h>
#include <regex.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <utf8proc.h>

typedef struct {
    size_t from, to;
    char *replacement;
    size_t len;
} SubMatch;
typedef struct {
    SubMatch *matches;
    size_t count, index;
    ptrdiff_t delta;
} Substitution;
static void operate(CliVim *, size_t, size_t, bool);
static size_t floor_offset(const CliVim *v) {
    return v->buffer->len >= 3 && !memcmp(v->buffer->data, "\357\273\277", 3) ? 3 : 0;
}
static uint32_t rune(const CliVim *v, size_t p, size_t *n) {
    utf8proc_int32_t cp;
    utf8proc_ssize_t k = utf8proc_iterate((const unsigned char *)v->buffer->data + p,
                                          (utf8proc_ssize_t)(v->buffer->len - p), &cp);
    *n = k > 0 ? (size_t)k : 1;
    return k > 0 ? (uint32_t)cp : (unsigned char)v->buffer->data[p];
}
static size_t next(const CliVim *v, size_t p) {
    if (p >= v->buffer->len)
        return v->buffer->len;
    size_t n;
    uint32_t prev = rune(v, p, &n);
    p += n;
    utf8proc_int32_t state = 0;
    while (p < v->buffer->len) {
        uint32_t cp = rune(v, p, &n);
        if (utf8proc_grapheme_break_stateful((int32_t)prev, (int32_t)cp, &state))
            break;
        prev = cp;
        p += n;
    }
    return p;
}
static size_t prev(const CliVim *v, size_t p) {
    size_t f = floor_offset(v);
    if (p <= f)
        return f;
    size_t q = p - 1;
    while (q > f && v->buffer->data[q - 1] != '\n')
        q--;
    size_t before = q;
    while (q < p) {
        before = q;
        q = next(v, q);
    }
    return before;
}
static size_t line_start(const CliVim *v, size_t p) {
    size_t f = floor_offset(v);
    if (p > v->buffer->len)
        p = v->buffer->len;
    while (p > f && v->buffer->data[p - 1] != '\n')
        p--;
    return p;
}
static size_t line_end(const CliVim *v, size_t p) {
    while (p < v->buffer->len && v->buffer->data[p] != '\n')
        p++;
    if (p > floor_offset(v) && v->buffer->data[p - 1] == '\r')
        p--;
    return p;
}
static size_t line_after(const CliVim *v, size_t p) {
    size_t e = line_end(v, p);
    if (e < v->buffer->len && v->buffer->data[e] == '\r')
        e++;
    if (e < v->buffer->len && v->buffer->data[e] == '\n')
        e++;
    return e;
}
static size_t last_line(const CliVim *v) {
    size_t p = v->buffer->len;
    if (p > floor_offset(v) && v->buffer->data[p - 1] == '\n')
        p--;
    return line_start(v, p);
}
static size_t first_nonblank(const CliVim *v, size_t p) {
    p = line_start(v, p);
    while (p < line_end(v, p) && (v->buffer->data[p] == ' ' || v->buffer->data[p] == '\t'))
        p++;
    return p;
}
static void clamp(CliVim *v) {
    if (v->cursor > v->buffer->len)
        v->cursor = v->buffer->len;
    size_t f = floor_offset(v);
    if (v->cursor < f)
        v->cursor = f;
    if (v->mode != CLI_INSERT && v->mode != CLI_COMMAND && v->mode != CLI_SEARCH) {
        size_t s = line_start(v, v->cursor), e = line_end(v, v->cursor);
        if (v->cursor >= e && e > s)
            v->cursor = prev(v, e);
        else if (v->cursor == v->buffer->len && v->cursor > f &&
                 v->buffer->data[v->cursor - 1] == '\n')
            v->cursor = last_line(v);
    }
}
void cli_vim_set_cursor(CliVim *v, size_t p) {
    size_t origin = v->cursor;
    bool screen_operator = v->screen_motion && v->operator_key;
    v->cursor = p;
    while (v->cursor > floor_offset(v) && v->cursor < v->buffer->len &&
           ((unsigned char)v->buffer->data[v->cursor] & 0xc0) == 0x80)
        v->cursor--;
    v->column_valid = false;
    clamp(v);
    if (screen_operator) {
        size_t target = v->cursor;
        v->cursor = origin;
        operate(v, origin, target, false);
    }
}
static size_t vertical(CliVim *v, size_t p, int direction, size_t count) {
    size_t s = line_start(v, p), col = 0;
    if (v->column_valid)
        col = v->desired_column;
    else {
        for (size_t q = s; q < p; q = next(v, q))
            col++;
        v->desired_column = col;
        v->column_valid = true;
    }
    while (count--) {
        if (direction > 0) {
            size_t q = line_after(v, s);
            if (q >= v->buffer->len)
                break;
            s = q;
        } else {
            if (s <= floor_offset(v))
                break;
            s = line_start(v, s - 1);
        }
    }
    size_t e = line_end(v, s);
    while (col-- && s < e)
        s = next(v, s);
    return s;
}
static int word_class(const CliVim *v, size_t p) {
    if (p >= v->buffer->len)
        return 0;
    size_t n;
    uint32_t c = rune(v, p, &n);
    if (c < 128 && isspace((unsigned char)c))
        return 0;
    utf8proc_category_t cat = utf8proc_category((int32_t)c);
    return c == '_' || (cat >= UTF8PROC_CATEGORY_LU && cat <= UTF8PROC_CATEGORY_NO) ? 1 : 2;
}
static size_t word_forward(CliVim *v, size_t p, size_t count) {
    while (count--) {
        int cls = word_class(v, p);
        while (p < v->buffer->len && word_class(v, p) == cls)
            p = next(v, p);
        while (p < v->buffer->len && !word_class(v, p))
            p = next(v, p);
    }
    return p;
}
static size_t word_backward(CliVim *v, size_t p, size_t count) {
    while (count--) {
        p = prev(v, p);
        while (p > floor_offset(v) && !word_class(v, p))
            p = prev(v, p);
        int cls = word_class(v, p);
        while (p > floor_offset(v)) {
            size_t q = prev(v, p);
            if (word_class(v, q) != cls)
                break;
            p = q;
        }
    }
    return p;
}
static size_t word_end(CliVim *v, size_t p, size_t count) {
    while (count--) {
        p = next(v, p);
        while (p < v->buffer->len && !word_class(v, p))
            p = next(v, p);
        int cls = word_class(v, p);
        while (p < v->buffer->len) {
            size_t q = next(v, p);
            if (q == v->buffer->len || word_class(v, q) != cls)
                break;
            p = q;
        }
    }
    return p;
}
static bool blocked(CliVim *v) {
    if (!v->readonly)
        return false;
    snprintf(v->message, sizeof v->message, "Read-only buffer");
    return true;
}
static bool begin(CliVim *v) {
    if (blocked(v))
        return false;
    if (!cli_buffer_begin(v->buffer, v->cursor)) {
        snprintf(v->message, sizeof v->message, "Out of memory");
        return false;
    }
    v->recording = true;
    return true;
}
static bool replace(CliVim *v, size_t a, size_t b, const char *s, size_t n) {
    bool ok = cli_buffer_replace(v->buffer, a, b, s, n);
    if (!ok)
        snprintf(v->message, sizeof v->message, "Edit exceeds memory or document limit");
    return ok;
}
static void record_key(CliVim *v, uint32_t k) {
    if (v->record_len == v->record_cap) {
        size_t cap = v->record_cap ? v->record_cap * 2 : 32;
        uint32_t *p = realloc(v->record, cap * sizeof *p);
        if (!p)
            return;
        v->record = p;
        v->record_cap = cap;
    }
    v->record[v->record_len++] = k;
}
static void finish(CliVim *v) {
    cli_buffer_end(v->buffer);
    if (v->recording && !v->replaying) {
        uint32_t *p = malloc(v->record_len * sizeof *p);
        if (p) {
            memcpy(p, v->record, v->record_len * sizeof *p);
            free(v->repeat);
            v->repeat = p;
            v->repeat_len = v->record_len;
        }
    }
    v->recording = false;
    v->record_len = 0;
    v->insert_count = 0;
    v->count = v->operator_count = v->pending = v->operator_key = v->object_prefix = 0;
    clamp(v);
}
static void reset(CliVim *v) {
    v->pending = v->operator_key = v->object_prefix = 0;
    v->count = v->operator_count = 0;
    if (!v->recording)
        v->record_len = 0;
}
static bool yank(CliVim *v, size_t a, size_t b, bool line) {
    char *p = malloc(b - a + 1);
    if (!p)
        return false;
    memcpy(p, v->buffer->data + a, b - a);
    p[b - a] = 0;
    free(v->reg);
    v->reg = p;
    v->reg_len = b - a;
    v->reg_line = line;
    return true;
}
bool cli_vim_selection(const CliVim *v, size_t *a, size_t *b) {
    if (v->mode != CLI_VISUAL && v->mode != CLI_VLINE)
        return false;
    *a = v->cursor < v->anchor ? v->cursor : v->anchor;
    *b = v->cursor > v->anchor ? v->cursor : v->anchor;
    if (v->mode == CLI_VLINE) {
        *a = line_start(v, *a);
        *b = line_after(v, *b);
    } else
        *b = next(v, *b);
    return true;
}
static void operate(CliVim *v, size_t a, size_t b, bool line) {
    uint32_t op = v->operator_key;
    if (a > b) {
        size_t t = a;
        a = b;
        b = t;
    }
    if (a < floor_offset(v))
        a = floor_offset(v);
    if (b > v->buffer->len)
        b = v->buffer->len;
    if (!yank(v, a, b, line)) {
        finish(v);
        return;
    }
    if (op == 'y') {
        v->cursor = a;
        v->mode = CLI_NORMAL;
        finish(v);
        return;
    }
    if (!begin(v)) {
        v->mode = CLI_NORMAL;
        finish(v);
        return;
    }
    if (line && op == 'c') {
        size_t content_end = b;
        if (content_end > a && v->buffer->data[content_end - 1] == '\n') {
            content_end--;
            if (content_end > a && v->buffer->data[content_end - 1] == '\r')
                content_end--;
        }
        b = content_end;
    }
    replace(v, a, b, "", 0);
    v->cursor = a;
    v->mode = op == 'c' ? CLI_INSERT : CLI_NORMAL;
    if (op != 'c')
        finish(v);
    else
        reset(v);
}
static size_t matching(CliVim *v, size_t p) {
    size_t end = line_end(v, p);
    const char *opens = "([{", *closes = ")]}", *x = NULL;
    while (p < end) {
        x = strchr(opens, v->buffer->data[p]);
        if (x)
            break;
        x = strchr(closes, v->buffer->data[p]);
        if (x)
            break;
        p = next(v, p);
    }
    if (p >= end)
        return SIZE_MAX;
    char c = v->buffer->data[p], mate;
    int dir;
    if ((x = strchr(opens, c))) {
        mate = closes[x - opens];
        dir = 1;
    } else {
        x = strchr(closes, c);
        mate = opens[x - closes];
        dir = -1;
    }
    size_t depth = 1, q = p;
    while (dir > 0 ? q < v->buffer->len : q > floor_offset(v)) {
        q = dir > 0 ? next(v, q) : prev(v, q);
        if (q >= v->buffer->len)
            break;
        char d = v->buffer->data[q];
        if (d == c)
            depth++;
        if (d == mate && !--depth)
            return q;
        if (d != mate && d != c)
            continue;
        if (d == c)
            continue;
    }
    return SIZE_MAX;
}
static bool text_object(CliVim *v, uint32_t key, bool around, size_t *a, size_t *b) {
    size_t p = v->cursor;
    if (key == 'w' || key == 'W') {
        if (!word_class(v, p) && p < v->buffer->len) {
            *a = p;
            while (p < v->buffer->len && !word_class(v, p))
                p = next(v, p);
            *b = p;
            return *a < *b;
        }
        int cls = word_class(v, p);
        *a = p;
        while (*a > floor_offset(v)) {
            size_t q = prev(v, *a);
            if (word_class(v, q) != cls)
                break;
            *a = q;
        }
        *b = p;
        while (*b < v->buffer->len && word_class(v, *b) == cls)
            *b = next(v, *b);
        if (around) {
            size_t old = *b;
            while (*b < v->buffer->len && !word_class(v, *b) && v->buffer->data[*b] != '\n')
                *b = next(v, *b);
            if (old == *b)
                while (*a > floor_offset(v)) {
                    size_t q = prev(v, *a);
                    if (word_class(v, q) || v->buffer->data[q] == '\n')
                        break;
                    *a = q;
                }
        }
        return *a < *b;
    }
    char open = 0, close = 0;
    switch (key) {
    case '(':
    case ')':
    case 'b':
        open = '(';
        close = ')';
        break;
    case '[':
    case ']':
        open = '[';
        close = ']';
        break;
    case '{':
    case '}':
    case 'B':
        open = '{';
        close = '}';
        break;
    case '<':
    case '>':
        open = '<';
        close = '>';
        break;
    case '\'':
    case '"':
    case '`':
        open = close = (char)key;
        break;
    default:
        return false;
    }
    if (open == close) {
        size_t s = line_start(v, p), e = line_end(v, p), left = s;
        bool found = false;
        for (size_t q = s; q < e; q = next(v, q))
            if (v->buffer->data[q] == open && (q == s || v->buffer->data[q - 1] != '\\')) {
                if (found) {
                    if (q >= p) {
                        *a = around ? left : next(v, left);
                        *b = around ? next(v, q) : q;
                        return true;
                    }
                    found = false;
                } else {
                    left = q;
                    found = true;
                }
            }
        return false;
    }
    size_t left = p;
    int depth = 0;
    bool found = false;
    for (;;) {
        char c = v->buffer->data[left];
        if (c == open) {
            if (!depth) {
                found = true;
                break;
            }
            depth--;
        } else if (c == close && left != p)
            depth++;
        if (left <= floor_offset(v))
            break;
        left = prev(v, left);
    }
    if (!found) {
        size_t e = line_end(v, p);
        for (left = p; left < e; left = next(v, left))
            if (v->buffer->data[left] == open) {
                found = true;
                break;
            }
        if (!found)
            return false;
    }
    depth = 1;
    for (size_t q = next(v, left); q < v->buffer->len; q = next(v, q)) {
        char c = v->buffer->data[q];
        if (c == open)
            depth++;
        else if (c == close && !--depth) {
            *a = around ? left : next(v, left);
            *b = around ? next(v, q) : q;
            return true;
        }
    }
    return false;
}
static size_t find_char(CliVim *v, size_t p, uint32_t type, uint32_t cp, size_t count) {
    bool back = type == 'F' || type == 'T';
    size_t start = line_start(v, p), end = line_end(v, p);
    size_t q = p;
    while (count--) {
        bool found = false;
        while (back ? q > start : q < end) {
            q = back ? prev(v, q) : next(v, q);
            if (q >= end)
                break;
            size_t n;
            if (rune(v, q, &n) == cp) {
                found = true;
                break;
            }
        }
        if (!found)
            return SIZE_MAX;
    }
    if (type == 't')
        q = prev(v, q);
    if (type == 'T')
        q = next(v, q);
    return q;
}
static bool search(CliVim *v, bool backward, size_t count) {
    if (!v->search[0]) {
        snprintf(v->message, sizeof v->message, "No previous search");
        return false;
    }
    regex_t re;
    int rc = regcomp(&re, v->search, REG_EXTENDED | REG_NEWLINE);
    if (rc) {
        regerror(rc, &re, v->message, sizeof v->message);
        return false;
    }
    size_t p = v->cursor;
    while (count--) {
        size_t pos = floor_offset(v), first = SIZE_MAX, last = SIZE_MAX, before = SIZE_MAX,
               after = SIZE_MAX;
        while (pos <= v->buffer->len) {
            regmatch_t m;
            rc = regexec(&re, v->buffer->data + pos, 1, &m, pos > floor_offset(v) ? REG_NOTBOL : 0);
            if (rc)
                break;
            size_t a = pos + (size_t)m.rm_so, b = pos + (size_t)m.rm_eo;
            if (first == SIZE_MAX)
                first = a;
            last = a;
            if (a < p)
                before = a;
            if (a > p && after == SIZE_MAX)
                after = a;
            if (b >= v->buffer->len)
                break;
            pos = b > a ? b : next(v, a);
        }
        size_t target =
            backward ? (before != SIZE_MAX ? before : last) : (after != SIZE_MAX ? after : first);
        if (target == SIZE_MAX) {
            snprintf(v->message, sizeof v->message, "Pattern not found: %.200s", v->search);
            regfree(&re);
            return false;
        }
        p = target;
    }
    regfree(&re);
    v->cursor = p;
    clamp(v);
    return true;
}
static void free_substitution(CliVim *v) {
    Substitution *s = v->substitution;
    if (s) {
        for (size_t i = 0; i < s->count; i++)
            free(s->matches[i].replacement);
        free(s->matches);
        free(s);
        v->substitution = NULL;
    }
}
static void confirm_prompt(CliVim *v) {
    Substitution *s = v->substitution;
    if (s && s->index < s->count) {
        v->cursor = (size_t)((ptrdiff_t)s->matches[s->index].from + s->delta);
        snprintf(v->message, sizeof v->message, "Replace match? (y/n/a/q/l)");
    } else {
        free_substitution(v);
        v->mode = CLI_NORMAL;
        finish(v);
        snprintf(v->message, sizeof v->message, "Substitution complete");
    }
}
static void confirm_key(CliVim *v, uint32_t k) {
    Substitution *s = v->substitution;
    if (!s)
        return;
    if (k == 27 || k == 'q') {
        free_substitution(v);
        v->mode = CLI_NORMAL;
        finish(v);
        return;
    }
    if (k != 'y' && k != 'n' && k != 'a' && k != 'l')
        return;
    do {
        SubMatch *m = &s->matches[s->index];
        if (k != 'n') {
            size_t a = (size_t)((ptrdiff_t)m->from + s->delta),
                   b = (size_t)((ptrdiff_t)m->to + s->delta);
            if (!replace(v, a, b, m->replacement, m->len)) {
                free_substitution(v);
                v->mode = CLI_NORMAL;
                finish(v);
                return;
            }
            s->delta += (ptrdiff_t)m->len - (ptrdiff_t)(m->to - m->from);
        }
        s->index++;
        if (k == 'l')
            s->index = s->count;
    } while (k == 'a' && s->index < s->count);
    confirm_prompt(v);
}
static bool append(char **s, size_t *len, const char *p, size_t n) {
    char *q = realloc(*s, *len + n + 1);
    if (!q)
        return false;
    memcpy(q + *len, p, n);
    *len += n;
    q[*len] = 0;
    *s = q;
    return true;
}
static const char *delimited(const char *p, char delim, char *out, size_t cap) {
    size_t n = 0;
    while (*p && *p != delim) {
        if (*p == '\\' && p[1] == delim)
            p++;
        else if (*p == '\\' && p[1] && n + 2 < cap) {
            out[n++] = *p++;
        }
        if (n + 1 >= cap)
            return NULL;
        out[n++] = *p++;
    }
    out[n] = 0;
    return *p == delim ? p + 1 : p;
}
static bool substitute(CliVim *v, const char *command) {
    bool all = command[0] == '%';
    const char *p = command + all;
    if (*p != 's' || !p[1] || isalnum((unsigned char)p[1]))
        return false;
    if (blocked(v))
        return true;
    char delim = p[1], pattern[1024], replacement[1024];
    p = delimited(p + 2, delim, pattern, sizeof pattern);
    if (!p || p[-1] != delim) {
        snprintf(v->message, sizeof v->message, "Invalid substitution");
        return true;
    }
    p = delimited(p, delim, replacement, sizeof replacement);
    if (!p) {
        snprintf(v->message, sizeof v->message, "Invalid substitution");
        return true;
    }
    bool global = strchr(p, 'g') != NULL, confirm = strchr(p, 'c') != NULL;
    regex_t re;
    int rc = regcomp(&re, *pattern ? pattern : v->search,
                     REG_EXTENDED | REG_NEWLINE | (strchr(p, 'i') ? REG_ICASE : 0));
    if (rc) {
        regerror(rc, &re, v->message, sizeof v->message);
        return true;
    }
    // An empty pattern reuses the previous search. Writing it back would erase the very
    // pattern this substitution just matched with.
    if (*pattern)
        snprintf(v->search, sizeof v->search, "%s", pattern);
    Substitution *sub = calloc(1, sizeof *sub);
    if (!sub) {
        regfree(&re);
        return true;
    }
    size_t start = all ? floor_offset(v) : line_start(v, v->cursor),
           limit = all ? v->buffer->len : line_after(v, v->cursor);
    bool ok = true;
    for (size_t s = start; s < limit;) {
        size_t e = line_end(v, s);
        char *line = malloc(e - s + 1);
        if (!line) {
            ok = false;
            break;
        }
        memcpy(line, v->buffer->data + s, e - s);
        line[e - s] = 0;
        size_t offset = 0;
        while (offset <= e - s) {
            regmatch_t m[10];
            if (regexec(&re, line + offset, 10, m, offset ? REG_NOTBOL : 0))
                break;
            SubMatch match = {s + offset + (size_t)m[0].rm_so, s + offset + (size_t)m[0].rm_eo,
                              NULL, 0};
            for (size_t i = 0; replacement[i]; i++) {
                if (replacement[i] == '&') {
                    ok = append(&match.replacement, &match.len, line + offset + m[0].rm_so,
                                (size_t)(m[0].rm_eo - m[0].rm_so));
                } else if (replacement[i] == '\\' && replacement[i + 1]) {
                    char c = replacement[++i];
                    if (c >= '0' && c <= '9') {
                        int group = c - '0';
                        if (m[group].rm_so >= 0)
                            ok = append(&match.replacement, &match.len,
                                        line + offset + m[group].rm_so,
                                        (size_t)(m[group].rm_eo - m[group].rm_so));
                    } else if (c == 'n' || c == 'r')
                        ok = append(&match.replacement, &match.len, v->buffer->crlf ? "\r\n" : "\n",
                                    v->buffer->crlf ? 2 : 1);
                    else
                        ok = append(&match.replacement, &match.len, &c, 1);
                } else
                    ok = append(&match.replacement, &match.len, replacement + i, 1);
                if (!ok)
                    break;
            }
            if (!ok) {
                free(match.replacement);
                break;
            }
            SubMatch *array = realloc(sub->matches, (sub->count + 1) * sizeof *array);
            if (!array) {
                free(match.replacement);
                ok = false;
                break;
            }
            sub->matches = array;
            sub->matches[sub->count++] = match;
            if (!global)
                break;
            size_t old = offset;
            offset += (size_t)m[0].rm_eo;
            if (m[0].rm_eo == m[0].rm_so) {
                size_t q = next(v, s + offset);
                if (q <= s + offset || q > e)
                    break;
                offset = q - s;
            }
            if (offset == old)
                break;
        }
        free(line);
        if (!ok)
            break;
        size_t a = line_after(v, s);
        if (a <= s)
            break;
        s = a;
    }
    regfree(&re);
    v->substitution = sub;
    if (!ok || !sub->count) {
        free_substitution(v);
        snprintf(v->message, sizeof v->message, ok ? "Pattern not found" : "Out of memory");
        return true;
    }
    if (!begin(v)) {
        free_substitution(v);
        return true;
    }
    v->mode = CLI_CONFIRM;
    if (confirm)
        confirm_prompt(v);
    else
        confirm_key(v, 'a');
    return true;
}
static void insert_newline(CliVim *v) {
    const char *s = v->buffer->crlf ? "\r\n" : "\n";
    size_t n = v->buffer->crlf ? 2 : 1;
    if (replace(v, v->cursor, v->cursor, s, n))
        v->cursor += n;
}
static void command_key(CliVim *v, uint32_t k) {
    if (k == 27) {
        v->mode = v->mode == CLI_SEARCH ? v->search_mode : CLI_NORMAL;
        v->command_len = 0;
        v->command[0] = 0;
        reset(v);
        return;
    }
    if (k == CLI_KEY_BACKSPACE || k == 127 || k == 8) {
        if (v->command_len) {
            do {
                v->command_len--;
            } while (v->command_len && ((unsigned char)v->command[v->command_len] & 0xc0) == 0x80);
            v->command[v->command_len] = 0;
        } else
            v->mode = CLI_NORMAL;
        return;
    }
    if (k == '\n' || k == '\r') {
        bool searching = v->mode == CLI_SEARCH;
        v->mode = searching ? v->search_mode : CLI_NORMAL;
        if (searching) {
            if (v->command_len)
                snprintf(v->search, sizeof v->search, "%s", v->command);
            size_t origin = v->cursor;
            size_t count = (v->count ? v->count : 1) * (v->operator_count ? v->operator_count : 1);
            if (search(v, v->search_backward, count) && v->operator_key) {
                size_t target = v->cursor;
                v->cursor = origin;
                operate(v, origin, target, false);
            } else
                reset(v);
        } else if (!substitute(v, v->command)) {
            v->command_ready = true;
            reset(v);
        }
        return;
    }
    if (k < 32 || k > 0x10ffff)
        return;
    unsigned char utf[4];
    utf8proc_ssize_t n = utf8proc_encode_char((int32_t)k, utf);
    if (n > 0 && v->command_len + (size_t)n < sizeof v->command) {
        memcpy(v->command + v->command_len, utf, (size_t)n);
        v->command_len += (size_t)n;
        v->command[v->command_len] = 0;
    }
}
bool cli_vim_init(CliVim *v, CliBuffer *b) {
    memset(v, 0, sizeof *v);
    v->buffer = b;
    v->cursor = floor_offset(v);
    v->page_lines = 20;
    return true;
}
void cli_vim_destroy(CliVim *v) {
    cli_buffer_end(v->buffer);
    free(v->reg);
    free(v->record);
    free(v->repeat);
    free_substitution(v);
    memset(v, 0, sizeof *v);
}
const char *cli_vim_mode_name(const CliVim *v) {
    switch (v->mode) {
    case CLI_INSERT:
        return "INSERT";
    case CLI_VISUAL:
        return "VISUAL";
    case CLI_VLINE:
        return "V-LINE";
    case CLI_COMMAND:
        return "COMMAND";
    case CLI_SEARCH:
        return "SEARCH";
    case CLI_CONFIRM:
        return "CONFIRM";
    default:
        return "NORMAL";
    }
}
bool cli_vim_paste(CliVim *v, const char *s, size_t n) {
    if (v->mode == CLI_COMMAND || v->mode == CLI_SEARCH) {
        if (n >= sizeof v->command - v->command_len)
            return false;
        memcpy(v->command + v->command_len, s, n);
        v->command_len += n;
        v->command[v->command_len] = 0;
        return true;
    }
    if (blocked(v))
        return false;
    bool own = v->mode != CLI_INSERT;
    if (own) {
        record_key(v, 'i');
        if (!begin(v))
            return false;
        v->mode = CLI_INSERT;
    }
    char *normalized = NULL;
    size_t len = 0;
    bool ok = true;
    for (size_t i = 0; i < n; i++) {
        if (v->buffer->crlf && s[i] == '\n' && (i == 0 || s[i - 1] != '\r'))
            ok = append(&normalized, &len, "\r\n", 2);
        else
            ok = append(&normalized, &len, s + i, 1);
        if (!ok)
            break;
    }
    if (ok) {
        ok = replace(v, v->cursor, v->cursor, normalized, len);
        if (ok)
            v->cursor += len;
        /* Literal byte tokens keep bracketed-paste controls and CRLF literal on dot replay. */
        for (size_t i = 0; i < len; i++)
            record_key(v, 0x120000u + (unsigned char)normalized[i]);
    }
    free(normalized);
    if (own) {
        record_key(v, 27);
        v->mode = CLI_NORMAL;
        if (v->cursor > floor_offset(v))
            v->cursor = prev(v, v->cursor);
        finish(v);
    }
    return ok;
}
static void paste_register(CliVim *v, bool before, size_t count) {
    if (!v->reg_len || !begin(v)) {
        reset(v);
        return;
    }
    size_t at = v->cursor;
    if (v->reg_line)
        at = before ? line_start(v, at) : line_after(v, at);
    else if (!before && at < line_end(v, at))
        at = next(v, at);
    size_t first = at;
    if (v->reg_line && at == v->buffer->len && at > floor_offset(v) &&
        v->buffer->data[at - 1] != '\n') {
        const char *nl = v->buffer->crlf ? "\r\n" : "\n";
        size_t n = v->buffer->crlf ? 2 : 1;
        replace(v, at, at, nl, n);
        at += n;
        first = at;
    }
    while (count--) {
        if (!replace(v, at, at, v->reg, v->reg_len))
            break;
        at += v->reg_len;
        if (v->reg_line && v->reg[v->reg_len - 1] != '\n' && (at < v->buffer->len || count)) {
            const char *nl = v->buffer->crlf ? "\r\n" : "\n";
            size_t n = v->buffer->crlf ? 2 : 1;
            replace(v, at, at, nl, n);
            at += n;
        }
    }
    v->cursor = v->reg_line ? first : (at > first ? prev(v, at) : first);
    finish(v);
}
void cli_vim_key(CliVim *v, uint32_t k) {
    v->screen_motion = 0;
    if (k == 3)
        k = 27;
    if (v->mode == CLI_CONFIRM) {
        confirm_key(v, k);
        return;
    }
    if (v->mode == CLI_COMMAND || v->mode == CLI_SEARCH) {
        if (v->mode == CLI_COMMAND || v->operator_key)
            record_key(v, k);
        command_key(v, k);
        return;
    }
    if (v->mode == CLI_INSERT) {
        record_key(v, k);
        if (k == 27) {
            if (v->insert_count > 1 && v->record_len > v->insert_record_start) {
                size_t n = v->record_len - v->insert_record_start - 1;
                uint32_t *input = malloc((n ? n : 1) * sizeof *input);
                if (input) {
                    memcpy(input, v->record + v->insert_record_start, n * sizeof *input);
                    bool replay = v->replaying;
                    v->replaying = true;
                    size_t saved_record_len = v->record_len;
                    size_t times = v->insert_count - 1;
                    v->insert_count = 0;
                    while (times--) {
                        if (v->insert_open)
                            insert_newline(v);
                        for (size_t i = 0; i < n; i++)
                            cli_vim_key(v, input[i]);
                    }
                    v->record_len = saved_record_len;
                    v->replaying = replay;
                    free(input);
                }
            }
            v->mode = CLI_NORMAL;
            if (v->cursor > line_start(v, v->cursor))
                v->cursor = prev(v, v->cursor);
            finish(v);
            return;
        }
        if (k == CLI_KEY_LEFT) {
            v->cursor = prev(v, v->cursor);
            return;
        }
        if (k == CLI_KEY_RIGHT) {
            v->cursor = next(v, v->cursor);
            return;
        }
        if (k == CLI_KEY_UP || k == CLI_KEY_DOWN) {
            v->cursor = vertical(v, v->cursor, k == CLI_KEY_UP ? -1 : 1, 1);
            return;
        }
        if (k == CLI_KEY_HOME) {
            v->cursor = line_start(v, v->cursor);
            return;
        }
        if (k == CLI_KEY_END) {
            v->cursor = line_end(v, v->cursor);
            return;
        }
        v->column_valid = false;
        if (k == CLI_KEY_BACKSPACE || k == 127 || k == 8) {
            if (v->cursor > floor_offset(v)) {
                size_t a = prev(v, v->cursor);
                if (replace(v, a, v->cursor, "", 0))
                    v->cursor = a;
            }
            return;
        }
        if (k == CLI_KEY_DELETE) {
            replace(v, v->cursor, next(v, v->cursor), "", 0);
            return;
        }
        if (k == '\r' || k == '\n') {
            insert_newline(v);
            return;
        }
        if (k >= 0x120000u && k <= 0x1200ffu) {
            char byte = (char)(k - 0x120000u);
            if (replace(v, v->cursor, v->cursor, &byte, 1))
                v->cursor++;
            return;
        }
        if (k == '\t' || (k >= 32 && k <= 0x10ffff)) {
            unsigned char utf[4];
            utf8proc_ssize_t n = utf8proc_encode_char((int32_t)k, utf);
            if (n > 0 && replace(v, v->cursor, v->cursor, (char *)utf, (size_t)n))
                v->cursor += (size_t)n;
        }
        return;
    }
    if (k == 27) {
        v->mode = CLI_NORMAL;
        reset(v);
        return;
    }
    record_key(v, k);
    if (k >= '0' && k <= '9' && (v->count || k != '0') && !v->pending && !v->object_prefix) {
        if (v->count < 100000)
            v->count = v->count * 10 + (k - '0');
        return;
    }
    size_t count = v->count ? v->count : 1;
    if (v->operator_key)
        count *= v->operator_count ? v->operator_count : 1;
    if (count > 1000000)
        count = 1000000;
    bool visual = v->mode == CLI_VISUAL || v->mode == CLI_VLINE;
    if (v->object_prefix) {
        size_t a, b;
        bool around = v->object_prefix == 'a';
        bool ok = text_object(v, k, around, &a, &b);
        if (ok && (k == 'w' || k == 'W')) {
            for (size_t i = 1; i < count; i++) {
                while (b < v->buffer->len && !word_class(v, b))
                    b = next(v, b);
                int cls = word_class(v, b);
                while (b < v->buffer->len && word_class(v, b) == cls)
                    b = next(v, b);
            }
            if (around)
                while (b < line_end(v, b) && !word_class(v, b))
                    b = next(v, b);
        }
        v->object_prefix = 0;
        if (ok) {
            if (visual) {
                v->anchor = a;
                v->cursor = b > a ? prev(v, b) : b;
                reset(v);
            } else
                operate(v, a, b, false);
        } else
            reset(v);
        return;
    }
    if (v->pending == 'r') {
        v->pending = 0;
        if (k >= 32 && k <= 0x10ffff && begin(v)) {
            size_t start = v->cursor, end = start;
            if (visual) {
                cli_vim_selection(v, &start, &end);
                v->cursor = start;
                v->mode = CLI_NORMAL;
            } else
                for (size_t i = 0; i < count && end < line_end(v, end); i++)
                    end = next(v, end);
            unsigned char utf[4];
            utf8proc_ssize_t n = utf8proc_encode_char((int32_t)k, utf);
            char *s = NULL;
            size_t len = 0;
            size_t q = v->cursor;
            while (q < end) {
                size_t after = next(v, q);
                bool newline = v->buffer->data[q] == '\n' ||
                               (v->buffer->data[q] == '\r' && q + 1 < end &&
                                v->buffer->data[q + 1] == '\n');
                append(&s, &len, newline ? v->buffer->data + q : (char *)utf,
                       newline ? after - q : (size_t)n);
                q = after;
            }
            replace(v, v->cursor, end, s, len);
            free(s);
            finish(v);
        } else
            reset(v);
        return;
    }
    if (v->pending == 'f' || v->pending == 'F' || v->pending == 't' || v->pending == 'T') {
        uint32_t type = v->pending;
        v->pending = 0;
        v->last_find = type;
        v->find_character = k;
        size_t to = find_char(v, v->cursor, type, k, count);
        if (to == SIZE_MAX) {
            reset(v);
            return;
        }
        if (v->operator_key) {
            size_t a = v->cursor, b = to;
            if (b >= a)
                b = next(v, b);
            else
                a = next(v, a);
            operate(v, a, b, false);
        } else {
            v->cursor = to;
            reset(v);
        }
        return;
    }
    if (v->pending == 'g') {
        v->pending = 0;
        if (k == 'j' || k == 'k') {
            v->screen_motion = k == 'j' ? (int)count : -(int)count;
            if (!v->operator_key)
                reset(v);
            return;
        }
        if (k == 'g') {
            size_t to = floor_offset(v);
            for (size_t i = 1; i < count; i++) {
                size_t a = line_after(v, to);
                if (a >= v->buffer->len)
                    break;
                to = a;
            }
            if (v->operator_key) {
                size_t a = line_start(v, v->cursor), b = line_after(v, to);
                if (to < a) {
                    b = line_after(v, v->cursor);
                    a = to;
                }
                operate(v, a, b, true);
            } else {
                v->cursor = to;
                reset(v);
            }
            return;
        }
        reset(v);
        return;
    }
    if ((k == 'i' || k == 'a') && (v->operator_key || visual)) {
        v->object_prefix = k;
        return;
    }
    if (k == 'g') {
        v->pending = 'g';
        return;
    }
    if (k == 'f' || k == 'F' || k == 't' || k == 'T') {
        v->pending = k;
        return;
    }
    if (k == 'd' || k == 'c' || k == 'y') {
        if (visual) {
            size_t a, b;
            cli_vim_selection(v, &a, &b);
            bool line = v->mode == CLI_VLINE;
            v->operator_key = k;
            operate(v, a, b, line);
            return;
        }
        if (v->operator_key == k) {
            size_t a = line_start(v, v->cursor), b = a;
            for (size_t i = 0; i < count; i++) {
                size_t q = line_after(v, b);
                if (q == b)
                    break;
                b = q;
            }
            operate(v, a, b, true);
            return;
        }
        if (!v->operator_key) {
            v->operator_key = k;
            v->operator_count = v->count;
            v->count = 0;
            return;
        }
        reset(v);
        return;
    }
    if (k == 'v' || k == 'V') {
        if (v->operator_key) {
            reset(v);
            return;
        }
        CliMode mode = k == 'V' ? CLI_VLINE : CLI_VISUAL;
        if (v->mode == mode)
            v->mode = CLI_NORMAL;
        else {
            if (!visual)
                v->anchor = v->cursor;
            v->mode = mode;
        }
        reset(v);
        return;
    }
    if (k == ':' || k == '/' || k == '?') {
        v->search_mode = v->mode;
        v->mode = k == ':' ? CLI_COMMAND : CLI_SEARCH;
        v->command[0] = 0;
        v->command_len = 0;
        v->search_backward = k == '?';
        v->command_ready = false;
        if (k == ':') {
            reset(v);
            record_key(v, k);
        }
        return;
    }
    if (k == 'u' || k == 18) {
        if (!blocked(v)) {
            while (count--) {
                if (k == 'u')
                    cli_buffer_undo(v->buffer, &v->cursor);
                else
                    cli_buffer_redo(v->buffer, &v->cursor);
            }
        }
        clamp(v);
        reset(v);
        return;
    }
    if (k == '.') {
        if (!blocked(v) && v->repeat_len) {
            size_t n = v->repeat_len;
            uint32_t *copy = malloc(n * sizeof *copy);
            if (copy) {
                memcpy(copy, v->repeat, n * sizeof *copy);
                v->replaying = true;
                reset(v);
                while (count--)
                    for (size_t i = 0; i < n; i++)
                        cli_vim_key(v, copy[i]);
                v->replaying = false;
                free(copy);
            }
        }
        reset(v);
        return;
    }
    if (k == 'p' || k == 'P') {
        if (visual) {
            size_t a, b;
            cli_vim_selection(v, &a, &b);
            if (v->reg_len && begin(v)) {
                replace(v, a, b, v->reg, v->reg_len);
                v->cursor = a;
                v->mode = CLI_NORMAL;
                finish(v);
            } else
                reset(v);
        } else
            paste_register(v, k == 'P', count);
        return;
    }
    if (k == 'x' || k == CLI_KEY_DELETE || k == 'X') {
        size_t a = v->cursor, b = a;
        if (visual) {
            cli_vim_selection(v, &a, &b);
        } else if (k == 'X') {
            for (size_t i = 0; i < count && a > line_start(v, a); i++)
                a = prev(v, a);
        } else
            for (size_t i = 0; i < count && b < line_end(v, b); i++)
                b = next(v, b);
        v->operator_key = 'd';
        operate(v, a, b, visual && v->mode == CLI_VLINE);
        return;
    }
    if (k == 'D' || k == 'C' || k == 'Y') {
        v->operator_key = k == 'D' ? 'd' : k == 'C' ? 'c' : 'y';
        size_t a = k == 'Y' ? line_start(v, v->cursor) : v->cursor, b = a;
        for (size_t i = 0; i < count; i++) {
            b = line_end(v, b);
            if (i + 1 < count)
                b = line_after(v, b);
        }
        if (k == 'Y')
            b = line_after(v, b);
        operate(v, a, b, k == 'Y');
        return;
    }
    if (k == 'r') {
        v->pending = 'r';
        return;
    }
    if (k == 'J') {
        if (begin(v)) {
            size_t joins = count > 1 ? count - 1 : 1;
            while (joins--) {
                size_t a = line_end(v, v->cursor), b = line_after(v, v->cursor);
                if (b >= v->buffer->len)
                    break;
                while (b < line_end(v, b) &&
                       (v->buffer->data[b] == ' ' || v->buffer->data[b] == '\t'))
                    b++;
                bool space = a > line_start(v, a) && v->buffer->data[a - 1] != ' ';
                replace(v, a, b, space ? " " : "", space ? 1 : 0);
                v->cursor = a;
            }
            finish(v);
        } else
            reset(v);
        return;
    }
    if (k == 'i' || k == 'a' || k == 'I' || k == 'A' || k == 'o' || k == 'O') {
        if (!begin(v)) {
            reset(v);
            return;
        }
        if (k == 'a' && v->cursor < line_end(v, v->cursor))
            v->cursor = next(v, v->cursor);
        if (k == 'I')
            v->cursor = first_nonblank(v, v->cursor);
        if (k == 'A')
            v->cursor = line_end(v, v->cursor);
        v->mode = CLI_INSERT;
        v->insert_count = count;
        v->insert_record_start = v->record_len;
        v->insert_open = k == 'o' || k == 'O';
        if (k == 'o') {
            size_t e = line_end(v, v->cursor), after = line_after(v, v->cursor);
            if (after > e) {
                v->cursor = after;
                insert_newline(v);
                v->cursor = after;
            } else {
                v->cursor = e;
                insert_newline(v);
            }
        } else if (k == 'O') {
            v->cursor = line_start(v, v->cursor);
            size_t at = v->cursor;
            insert_newline(v);
            v->cursor = at;
        }
        reset(v);
        return;
    }
    size_t to = v->cursor;
    bool motion = true, inclusive = false, line = false;
    bool vertical_motion = k == 'j' || k == 'k' || k == CLI_KEY_UP || k == CLI_KEY_DOWN || k == 6 ||
                           k == 2 || k == CLI_KEY_PAGEUP || k == CLI_KEY_PAGEDOWN;
    if (!vertical_motion)
        v->column_valid = false;
    switch (k) {
    case 'h':
    case CLI_KEY_LEFT:
    case CLI_KEY_BACKSPACE:
        for (size_t i = 0; i < count && to > line_start(v, to); i++)
            to = prev(v, to);
        break;
    case 'l':
    case CLI_KEY_RIGHT:
        for (size_t i = 0; i < count && to < line_end(v, to); i++)
            to = next(v, to);
        break;
    case 'j':
    case CLI_KEY_DOWN:
        to = vertical(v, to, 1, count);
        line = true;
        break;
    case 'k':
    case CLI_KEY_UP:
        to = vertical(v, to, -1, count);
        line = true;
        break;
    case 6:
    case CLI_KEY_PAGEDOWN:
        to = vertical(v, to, 1, count * (v->page_lines ? v->page_lines : 20));
        line = true;
        break;
    case 2:
    case CLI_KEY_PAGEUP:
        to = vertical(v, to, -1, count * (v->page_lines ? v->page_lines : 20));
        line = true;
        break;
    case '0':
    case CLI_KEY_HOME:
        to = line_start(v, to);
        break;
    case '^':
        to = first_nonblank(v, to);
        break;
    case '$':
    case CLI_KEY_END:
        for (size_t i = 1; i < count; i++) {
            size_t q = line_after(v, to);
            if (q >= v->buffer->len)
                break;
            to = q;
        }
        to = line_end(v, to);
        if (to > line_start(v, to))
            to = prev(v, to);
        inclusive = true;
        break;
    case 'w':
    case 'W':
        if (v->operator_key == 'c' && word_class(v, to)) {
            int cls = word_class(v, to);
            size_t q = to;
            while (q < v->buffer->len && word_class(v, q) == cls) {
                to = q;
                q = next(v, q);
            }
            if (count > 1)
                to = word_end(v, to, count - 1);
            inclusive = true;
        } else
            to = word_forward(v, to, count);
        break;
    case 'b':
    case 'B':
        to = word_backward(v, to, count);
        break;
    case 'e':
    case 'E':
        to = word_end(v, to, count);
        inclusive = true;
        break;
    case 'G':
        if (v->count || v->operator_count) {
            to = floor_offset(v);
            for (size_t i = 1; i < count; i++) {
                size_t q = line_after(v, to);
                if (q >= v->buffer->len)
                    break;
                to = q;
            }
        } else
            to = last_line(v);
        line = true;
        break;
    case '%': {
        size_t found = matching(v, to);
        if (found == SIZE_MAX)
            motion = false;
        else
            to = found;
    }
        inclusive = true;
        break;
    case ';':
    case ',': {
        uint32_t type = v->last_find;
        if (k == ',') {
            if (type == 'f')
                type = 'F';
            else if (type == 'F')
                type = 'f';
            else if (type == 't')
                type = 'T';
            else if (type == 'T')
                type = 't';
        }
        if (type) {
            size_t start = to;
            if (type == 't' && next(v, start) < line_end(v, start)) {
                size_t n;
                if (rune(v, next(v, start), &n) == v->find_character)
                    start = next(v, start);
            } else if (type == 'T' && start > line_start(v, start)) {
                size_t n;
                if (rune(v, prev(v, start), &n) == v->find_character)
                    start = prev(v, start);
            }
            size_t found = find_char(v, start, type, v->find_character, count);
            if (found == SIZE_MAX)
                motion = false;
            else
                to = found;
        } else
            motion = false;
        inclusive = true;
        break;
    }
    case 'n':
    case 'N': {
        size_t origin = v->cursor;
        motion = search(v, k == 'n' ? v->search_backward : !v->search_backward, count);
        to = v->cursor;
        v->cursor = origin;
        break;
    }
    default:
        motion = false;
        break;
    }
    if (motion && v->operator_key) {
        size_t a = v->cursor, b = to;
        if (line) {
            if (a > b) {
                size_t t = a;
                a = b;
                b = t;
            }
            a = line_start(v, a);
            b = line_after(v, b);
        } else if (inclusive) {
            if (b >= a)
                b = next(v, b);
            else
                a = next(v, a);
        }
        operate(v, a, b, line);
    } else {
        if (motion)
            v->cursor = to;
        clamp(v);
        reset(v);
    }
}
