#include "cli_layout.h"
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#include <tree_sitter/api.h>
#include <utf8proc.h>

extern const TSLanguage *tree_sitter_markdown(void);
extern const TSLanguage *tree_sitter_markdown_inline(void);

typedef struct {
    size_t owner, replacement_end;
    uint32_t replacement;
    unsigned short flags;
    unsigned char role;
    bool hidden, nowrap;
    size_t table_row;
} Annotation;
typedef struct {
    size_t from, to;
} Block;
typedef struct {
    size_t from, to, width;
    unsigned align;
} TableCell;
typedef struct {
    size_t from, to, count;
    TableCell *cells;
    bool delimiter;
} TableRow;
typedef struct {
    const char *data;
    size_t len, width;
    Annotation *a;
    Block *blocks;
    size_t count, capacity;
    TSParser *inline_parser;
    TableRow *table_rows;
    size_t table_count, table_capacity;
    bool ok;
} Syntax;

static bool grow(void **p, size_t *capacity, size_t need, size_t size) {
    if (need <= *capacity)
        return true;
    size_t n = *capacity ? *capacity * 2 : 16;
    if (n < need)
        n = need;
    if (n > SIZE_MAX / size)
        return false;
    void *q = realloc(*p, n * size);
    if (!q)
        return false;
    *p = q;
    *capacity = n;
    return true;
}
static bool type_is(TSNode n, const char *s) { return strcmp(ts_node_type(n), s) == 0; }
static void annotate(Syntax *s, size_t from, size_t to, unsigned flags, unsigned role,
                     bool nowrap) {
    if (to > s->len)
        to = s->len;
    for (size_t i = from; i < to; i++) {
        s->a[i].flags |= (unsigned short)flags;
        if (role)
            s->a[i].role = (unsigned char)role;
        s->a[i].nowrap |= nowrap;
    }
}
static void hide(Syntax *s, size_t from, size_t to) {
    if (to > s->len)
        to = s->len;
    for (size_t i = from; i < to; i++)
        s->a[i].hidden = true;
}
static void replace(Syntax *s, size_t from, size_t to, uint32_t cp, unsigned role) {
    if (from >= to || to > s->len)
        return;
    hide(s, from, to);
    s->a[from].replacement = cp;
    s->a[from].replacement_end = to;
    s->a[from].role = (unsigned char)role;
}
static size_t add_block(Syntax *s, size_t from, size_t to) {
    if (!grow((void **)&s->blocks, &s->capacity, s->count + 1, sizeof(Block))) {
        s->ok = false;
        return 0;
    }
    size_t id = s->count++;
    s->blocks[id] = (Block){from, to};
    for (size_t i = from; i < to && i < s->len; i++)
        s->a[i].owner = id;
    return id;
}
static void inline_walk(Syntax *s, TSNode n, size_t base) {
    size_t from = base + ts_node_start_byte(n), to = base + ts_node_end_byte(n);
    const char *t = ts_node_type(n);
    if (!strcmp(t, "strong_emphasis"))
        annotate(s, from, to, CLI_BOLD, 0, false);
    else if (!strcmp(t, "emphasis"))
        annotate(s, from, to, CLI_ITALIC, 0, false);
    else if (!strcmp(t, "strikethrough")) {
        annotate(s, from, to, CLI_STRIKE, 0, false);
    } else if (!strcmp(t, "emphasis_delimiter") || !strcmp(t, "code_span_delimiter"))
        hide(s, from, to);
    else if (!strcmp(t, "code_span"))
        annotate(s, from, to, 0, CLI_ROLE_CODE, false);
    else if (!strcmp(t, "image")) {
        /* Terminal fallback keeps both description and resource path as readable source. */
        annotate(s, from, to, CLI_DIM, CLI_ROLE_LINK, false);
        return;
    } else if (!strcmp(t, "inline_link") || !strcmp(t, "full_reference_link") ||
               !strcmp(t, "collapsed_reference_link")) {
        TSNode content = {0};
        uint32_t count = ts_node_named_child_count(n);
        for (uint32_t i = 0; i < count; i++) {
            TSNode child = ts_node_named_child(n, i);
            if (type_is(child, "link_text") || type_is(child, "image_description")) {
                content = child;
                break;
            }
        }
        if (!ts_node_is_null(content)) {
            size_t a = base + ts_node_start_byte(content), b = base + ts_node_end_byte(content);
            hide(s, from, a);
            hide(s, b, to);
            annotate(s, a, b, CLI_UNDERLINE, CLI_ROLE_LINK, false);
        }
    } else if (!strcmp(t, "uri_autolink") || !strcmp(t, "email_autolink")) {
        annotate(s, from, to, CLI_UNDERLINE, CLI_ROLE_LINK, false);
        if (to > from + 1) {
            hide(s, from, from + 1);
            hide(s, to - 1, to);
        }
    } else if (!strcmp(t, "backslash_escape"))
        hide(s, from, from + 1);
    for (uint32_t i = 0; i < ts_node_child_count(n); i++)
        inline_walk(s, ts_node_child(n, i), base);
}
static void parse_inline(Syntax *s, size_t from, size_t to) {
    if (to <= from || to > s->len)
        return;
    TSTree *tree =
        ts_parser_parse_string(s->inline_parser, NULL, s->data + from, (uint32_t)(to - from));
    if (!tree) {
        s->ok = false;
        return;
    }
    inline_walk(s, ts_tree_root_node(tree), from);
    ts_tree_delete(tree);
}
static void quote_marker(Syntax *s, size_t from, size_t to) {
    for (size_t i = from; i < to; i++)
        if (s->data[i] == '>')
            replace(s, i, i + 1, 0x2502, CLI_ROLE_QUOTE);
}
static size_t text_width(Syntax *s, size_t from, size_t to) {
    size_t width = 0;
    for (size_t i = from; i < to;) {
        Annotation a = s->a[i];
        if (a.replacement) {
            int n = utf8proc_charwidth((int32_t)a.replacement);
            width += (size_t)(n > 0 ? n : 0);
            i = a.replacement_end;
            continue;
        }
        if (a.hidden) {
            i++;
            continue;
        }
        utf8proc_int32_t cp;
        utf8proc_ssize_t n = utf8proc_iterate((const utf8proc_uint8_t *)s->data + i,
                                              (utf8proc_ssize_t)(to - i), &cp);
        if (n < 1) {
            cp = 0xfffd;
            n = 1;
        }
        int w = utf8proc_charwidth(cp);
        width += (size_t)(w > 0 ? w : 0);
        i += (size_t)n;
    }
    return width;
}
static void table_rows(Syntax *s, TSNode table) {
    size_t first = s->table_count, max_columns = 0;
    for (uint32_t i = 0; i < ts_node_named_child_count(table); i++) {
        TSNode node = ts_node_named_child(table, i);
        if (!type_is(node, "pipe_table_header") && !type_is(node, "pipe_table_row") &&
            !type_is(node, "pipe_table_delimiter_row"))
            continue;
        if (!grow((void **)&s->table_rows, &s->table_capacity, s->table_count + 1,
                  sizeof(TableRow))) {
            s->ok = false;
            return;
        }
        TableRow *r = &s->table_rows[s->table_count++];
        memset(r, 0, sizeof(*r));
        r->from = ts_node_start_byte(node);
        r->to = ts_node_end_byte(node);
        r->delimiter = type_is(node, "pipe_table_delimiter_row");
        size_t capacity = 0;
        for (uint32_t j = 0; j < ts_node_named_child_count(node); j++) {
            TSNode c = ts_node_named_child(node, j);
            if (!type_is(c, "pipe_table_cell") && !type_is(c, "pipe_table_delimiter_cell"))
                continue;
            if (!grow((void **)&r->cells, &capacity, r->count + 1, sizeof(TableCell))) {
                s->ok = false;
                return;
            }
            size_t from = ts_node_start_byte(c), to = ts_node_end_byte(c);
            while (from < to && (s->data[from] == ' ' || s->data[from] == '\t'))
                from++;
            while (to > from && (s->data[to - 1] == ' ' || s->data[to - 1] == '\t'))
                to--;
            unsigned align = 0;
            if (r->delimiter) {
                bool left = false, right = false;
                for (uint32_t k = 0; k < ts_node_named_child_count(c); k++) {
                    TSNode a = ts_node_named_child(c, k);
                    left |= type_is(a, "pipe_table_align_left");
                    right |= type_is(a, "pipe_table_align_right");
                }
                align = right ? (left ? 3 : 2) : 0;
            }
            r->cells[r->count++] =
                (TableCell){from, to, r->delimiter ? 3 : text_width(s, from, to), align};
        }
        if (r->count > max_columns)
            max_columns = r->count;
        s->a[r->from].table_row = s->table_count;
    }
    for (size_t c = 0; c < max_columns; c++) {
        size_t width = 3;
        unsigned align = 0;
        for (size_t i = first; i < s->table_count; i++)
            if (c < s->table_rows[i].count) {
                TableCell cell = s->table_rows[i].cells[c];
                if (cell.width > width)
                    width = cell.width;
                if (s->table_rows[i].delimiter)
                    align = cell.align;
            }
        for (size_t i = first; i < s->table_count; i++)
            if (c < s->table_rows[i].count) {
                s->table_rows[i].cells[c].width = width;
                s->table_rows[i].cells[c].align = align;
            }
    }
}
static void block_walk(Syntax *s, TSNode n, bool in_list, bool opaque) {
    size_t from = ts_node_start_byte(n), to = ts_node_end_byte(n);
    const char *t = ts_node_type(n);
    bool list_item = !strcmp(t, "list_item");
    bool code = !strcmp(t, "fenced_code_block") || !strcmp(t, "indented_code_block");
    bool table = !strcmp(t, "pipe_table");
    bool heading = !strcmp(t, "atx_heading") || !strcmp(t, "setext_heading");
    if (!opaque &&
        (list_item || code || table || heading || (!in_list && !strcmp(t, "paragraph")) ||
         !strcmp(t, "html_block") || !strcmp(t, "thematic_break")))
        add_block(s, from, to);
    if (code)
        annotate(s, from, to, 0, CLI_ROLE_CODE, true);
    if (table)
        annotate(s, from, to, 0, CLI_ROLE_TABLE, true);
    if (heading)
        annotate(s, from, to, CLI_BOLD, CLI_ROLE_HEADING, false);
    if (!strcmp(t, "atx_h1_marker") || !strcmp(t, "atx_h2_marker") || !strcmp(t, "atx_h3_marker") ||
        !strcmp(t, "atx_h4_marker") || !strcmp(t, "atx_h5_marker") || !strcmp(t, "atx_h6_marker")) {
        while (to < s->len && (s->data[to] == ' ' || s->data[to] == '\t'))
            to++;
        hide(s, from, to);
    } else if (!strcmp(t, "setext_h1_underline") || !strcmp(t, "setext_h2_underline"))
        hide(s, from, to);
    else if (!strcmp(t, "list_marker_minus") || !strcmp(t, "list_marker_plus") ||
             !strcmp(t, "list_marker_star")) {
        replace(s, from, from + 1, 0x2022, CLI_ROLE_TEXT);
    } else if (!strcmp(t, "task_list_marker_checked") || !strcmp(t, "task_list_marker_unchecked")) {
        replace(s, from, to, !strcmp(t, "task_list_marker_checked") ? 0x2611 : 0x2610,
                CLI_ROLE_TASK);
    } else if (!strcmp(t, "block_quote_marker") || !strcmp(t, "block_continuation"))
        quote_marker(s, from, to);
    else if (!strcmp(t, "fenced_code_block_delimiter")) {
        replace(s, from, to, 0x2500, CLI_ROLE_CODE);
        annotate(s, from, to, CLI_DIM, CLI_ROLE_CODE, true);
    } else if (!strcmp(t, "thematic_break")) {
        annotate(s, from, to, CLI_DIM, CLI_ROLE_RULE, false);
        for (size_t i = from; i < to; i++)
            if (s->data[i] != '\n' && s->data[i] != '\r')
                replace(s, i, i + 1, 0x2500, CLI_ROLE_RULE);
    } else if (!strcmp(t, "inline") && !opaque)
        parse_inline(s, from, to);
    else if (!strcmp(t, "pipe_table_cell"))
        parse_inline(s, from, to);
    else if (!strcmp(t, "pipe_table_header"))
        annotate(s, from, to, CLI_BOLD, CLI_ROLE_TABLE, true);
    else if (!strcmp(t, "pipe_table_delimiter_row")) {
        annotate(s, from, to, CLI_DIM, CLI_ROLE_TABLE, true);
        for (size_t i = from; i < to; i++)
            if (s->data[i] == '-' || s->data[i] == ':')
                replace(s, i, i + 1, 0x2500, CLI_ROLE_TABLE);
    }
    if (code) {
        /* Code content is opaque to Markdown, including fake tasks and headings. */
        for (uint32_t i = 0; i < ts_node_child_count(n); i++) {
            TSNode c = ts_node_child(n, i);
            if (type_is(c, "fenced_code_block_delimiter"))
                block_walk(s, c, in_list, true);
        }
        return;
    }
    for (uint32_t i = 0; i < ts_node_child_count(n); i++)
        block_walk(s, ts_node_child(n, i), in_list || list_item, opaque || table);
    if (table)
        table_rows(s, n);
}
static CliRow *new_row(CliLayout *l, size_t from, bool nowrap, size_t block) {
    if (!grow((void **)&l->rows, &l->capacity, l->count + 1, sizeof(CliRow)))
        return NULL;
    CliRow *r = &l->rows[l->count++];
    memset(r, 0, sizeof(*r));
    r->from = r->to = from;
    r->nowrap = nowrap;
    r->block_id = block;
    return r;
}
static bool cell(CliLayout *l, size_t width, CliCell x) {
    CliRow *r = &l->rows[l->count - 1];
    size_t col = r->columns;
    if (!r->nowrap && x.width && col + x.width > width && col > 0) {
        r->to = x.from;
        r = new_row(l, x.from, false, r->block_id);
        if (!r)
            return false;
    }
    if (!grow((void **)&r->cells, &r->capacity, r->count + 1, sizeof(CliCell)))
        return false;
    r->cells[r->count++] = x;
    r->columns += x.width;
    if (x.to > r->to)
        r->to = x.to;
    return true;
}
static bool emit(CliLayout *l, size_t width, uint32_t cp, size_t from, size_t to, unsigned flags,
                 unsigned role) {
    int w = utf8proc_charwidth((utf8proc_int32_t)cp);
    if (w < 0)
        w = 1;
    return cell(
        l, width,
        (CliCell){cp, from, to, (unsigned short)flags, (unsigned char)role, (unsigned char)w});
}
static bool character(CliLayout *l, size_t width, const char *data, size_t len, size_t *at,
                      unsigned flags, unsigned role) {
    size_t i = *at;
    utf8proc_int32_t cp;
    utf8proc_ssize_t n =
        utf8proc_iterate((const utf8proc_uint8_t *)data + i, (utf8proc_ssize_t)(len - i), &cp);
    if (n < 1) {
        cp = 0xfffd;
        n = 1;
    }
    size_t end = i + (size_t)n;
    if (cp == '\t') {
        size_t col = l->rows[l->count - 1].columns;
        size_t spaces = 4 - col % 4;
        for (size_t j = 0; j < spaces; j++)
            if (!emit(l, width, ' ', i, end, flags, role))
                return false;
    } else if (cp < 32 || cp == 127) {
        if (!emit(l, width, '^', i, end, flags, role) ||
            !emit(l, width, cp == 127 ? '?' : (uint32_t)cp + 64, i, end, flags, role))
            return false;
    } else if (cp >= 0x80 && cp <= 0x9f) {
        char escaped[12];
        snprintf(escaped, sizeof(escaped), "\\u%04X", (unsigned)cp);
        for (size_t j = 0; escaped[j]; j++)
            if (!emit(l, width, (unsigned char)escaped[j], i, end, flags, role))
                return false;
    } else if (!emit(l, width, (uint32_t)cp, i, end, flags, role))
        return false;
    *at = end;
    return true;
}
static bool render_table(Syntax *s, CliLayout *l, TableRow *r, size_t a, size_t b) {
    unsigned flags = s->a[r->from].flags;
    if (a != b && r->from < b && r->to > a)
        flags |= CLI_REVERSE;
    if (!emit(l, s->width, 0x2502, r->from, r->from + 1, flags, CLI_ROLE_TABLE))
        return false;
    for (size_t c = 0; c < r->count; c++) {
        TableCell x = r->cells[c];
        size_t content = r->delimiter ? x.width : text_width(s, x.from, x.to);
        size_t padding = x.width > content ? x.width - content : 0;
        size_t before =
            r->delimiter ? 0 : (x.align == 2 ? padding : (x.align == 3 ? padding / 2 : 0));
        for (size_t k = 0; k < before + 1; k++)
            if (!emit(l, s->width, ' ', x.from, x.from, flags, CLI_ROLE_TABLE))
                return false;
        size_t column = 0;
        if (r->delimiter) {
            for (size_t k = 0; k < x.width; k++)
                if (!emit(l, s->width, 0x2500, x.from, x.to, flags, CLI_ROLE_TABLE))
                    return false;
            column = x.width;
        } else {
            for (size_t i = x.from; i < x.to;) {
                Annotation z = s->a[i];
                unsigned f = z.flags;
                if (a != b && i < b && i >= a)
                    f |= CLI_REVERSE;
                if (z.replacement) {
                    if (!emit(l, s->width, z.replacement, i, z.replacement_end, f, z.role))
                        return false;
                    i = z.replacement_end;
                } else if (z.hidden)
                    i++;
                else if (!character(l, s->width, s->data, x.to, &i, f, z.role))
                    return false;
            }
            column = text_width(s, x.from, x.to);
        }
        for (size_t k = column + before; k < x.width + 1; k++)
            if (!emit(l, s->width, ' ', x.to, x.to, flags, CLI_ROLE_TABLE))
                return false;
        if (!emit(l, s->width, 0x2502, x.to, x.to, flags, CLI_ROLE_TABLE))
            return false;
    }
    l->rows[l->count - 1].to = r->to;
    return true;
}
static void syntax_destroy(Syntax *s) {
    for (size_t i = 0; i < s->table_count; i++)
        free(s->table_rows[i].cells);
    free(s->table_rows);
    free(s->a);
    free(s->blocks);
}
void cli_layout_destroy(CliLayout *l) {
    if (!l)
        return;
    for (size_t i = 0; i < l->count; i++)
        free(l->rows[i].cells);
    free(l->rows);
    memset(l, 0, sizeof(*l));
}
bool cli_layout_build(CliLayout *l, const char *data, size_t len, size_t width, CliView view,
                      size_t cursor, size_t a, size_t b) {
    if (!l || (!data && len) || len > UINT32_MAX)
        return false;
    if (!data)
        data = "";
    if (!width)
        width = 1;
    CliLayout next = {0};
    next.source_len = len;
    Syntax s = {.data = data, .len = len, .width = width, .ok = true};
    s.a = calloc(len + 1, sizeof(Annotation));
    TSParser *parser = ts_parser_new();
    s.inline_parser = ts_parser_new();
    TSTree *tree = NULL;
    bool *expanded = NULL;
    if (!s.a || !parser || !s.inline_parser)
        goto failed;
    if (!ts_parser_set_language(parser, tree_sitter_markdown()) ||
        !ts_parser_set_language(s.inline_parser, tree_sitter_markdown_inline()))
        goto failed;
    tree = ts_parser_parse_string(parser, NULL, data, (uint32_t)len);
    if (!tree)
        goto failed;
    add_block(&s, 0, len);
    block_walk(&s, ts_tree_root_node(tree), false, false);
    if (!s.ok)
        goto failed;
    expanded = calloc(s.count, sizeof(bool));
    if (!expanded)
        goto failed;
    if (a > b) {
        size_t t = a;
        a = b;
        b = t;
    }
    if (cursor > len)
        cursor = len;
    if (view == CLI_VIEW_LIVE) {
        size_t at = cursor < len ? cursor : (cursor ? cursor - 1 : 0);
        size_t id = s.a[at].owner;
        expanded[id] = true;
        if (a != b)
            for (size_t i = a; i < b && i < len; i++)
                expanded[s.a[i].owner] = true;
    }
    size_t start = (len >= 3 && !memcmp(data, "\xef\xbb\xbf", 3)) ? 3 : 0;
    if (!new_row(&next, start, start < len ? s.a[start].nowrap : false,
                 start < len ? s.a[start].owner : 0))
        goto failed;
    for (size_t i = start; i < len;) {
        Annotation z = s.a[i];
        bool source = view == CLI_VIEW_SOURCE || (view == CLI_VIEW_LIVE && expanded[z.owner]);
        CliRow *r = &next.rows[next.count - 1];
        r->nowrap |= z.nowrap;
        if (!source && z.table_row) {
            TableRow *table = &s.table_rows[z.table_row - 1];
            if (!render_table(&s, &next, table, a, b))
                goto failed;
            i = table->to;
            continue;
        }
        if (data[i] == '\n' || (data[i] == '\r' && i + 1 < len && data[i + 1] == '\n')) {
            size_t end = i + (data[i] == '\r' ? 2 : 1);
            r->to = i;
            if (!new_row(&next, end, end < len ? s.a[end].nowrap : false,
                         end < len ? s.a[end].owner : 0))
                goto failed;
            i = end;
            continue;
        }
        if (!source && z.replacement) {
            unsigned flags = z.flags;
            if (a != b && i < b && z.replacement_end > a)
                flags |= CLI_REVERSE;
            if (!emit(&next, width, z.replacement, i, z.replacement_end, flags, z.role))
                goto failed;
            i = z.replacement_end;
            continue;
        }
        if (!source && z.hidden) {
            i++;
            continue;
        }
        unsigned flags = z.flags;
        if (a != b && i < b && i >= a)
            flags |= CLI_REVERSE;
        if (!character(&next, width, data, len, &i, flags, z.role))
            goto failed;
    }
    next.rows[next.count - 1].to = len;
    ts_tree_delete(tree);
    ts_parser_delete(parser);
    ts_parser_delete(s.inline_parser);
    syntax_destroy(&s);
    free(expanded);
    cli_layout_destroy(l);
    *l = next;
    return true;
failed:
    if (tree)
        ts_tree_delete(tree);
    if (parser)
        ts_parser_delete(parser);
    if (s.inline_parser)
        ts_parser_delete(s.inline_parser);
    syntax_destroy(&s);
    free(expanded);
    cli_layout_destroy(&next);
    return false;
}
bool cli_layout_cursor(const CliLayout *l, size_t offset, size_t *row, size_t *column) {
    if (!l || !l->count || !row || !column)
        return false;
    if (offset > l->source_len)
        offset = l->source_len;
    size_t best = 0;
    for (size_t i = 0; i < l->count; i++) {
        const CliRow *r = &l->rows[i];
        if (offset >= r->from)
            best = i;
        if (offset < r->from)
            break;
        if (offset < r->to ||
            (offset == r->to && (i + 1 == l->count || l->rows[i + 1].from > offset))) {
            best = i;
            break;
        }
    }
    const CliRow *r = &l->rows[best];
    size_t col = 0;
    for (size_t i = 0; i < r->count; i++) {
        if (offset < r->cells[i].to)
            break;
        col += r->cells[i].width;
    }
    *row = best;
    *column = col;
    return true;
}
size_t cli_layout_hit(const CliLayout *l, size_t row, size_t column) {
    if (!l || !l->count)
        return 0;
    if (row >= l->count)
        return l->source_len;
    const CliRow *r = &l->rows[row];
    size_t col = 0;
    for (size_t i = 0; i < r->count; i++) {
        if (r->cells[i].width && column < col + r->cells[i].width)
            return r->cells[i].from;
        col += r->cells[i].width;
    }
    return r->to;
}
static bool style(FILE *f, unsigned flags, unsigned role) {
    if (fputs("\033[0", f) == EOF)
        return false;
    if (flags & CLI_BOLD)
        fputs(";1", f);
    if (flags & CLI_DIM)
        fputs(";2", f);
    if (flags & CLI_ITALIC)
        fputs(";3", f);
    if (flags & CLI_UNDERLINE)
        fputs(";4", f);
    if (flags & CLI_REVERSE)
        fputs(";7", f);
    if (flags & CLI_STRIKE)
        fputs(";9", f);
    switch (role) {
    case CLI_ROLE_HEADING:
        fputs(";36", f);
        break;
    case CLI_ROLE_CODE:
        fputs(";33", f);
        break;
    case CLI_ROLE_QUOTE:
    case CLI_ROLE_RULE:
        fputs(";90", f);
        break;
    case CLI_ROLE_LINK:
        fputs(";34", f);
        break;
    case CLI_ROLE_TASK:
        fputs(";32", f);
        break;
    case CLI_ROLE_TABLE:
        fputs(";36", f);
        break;
    default:
        break;
    }
    return fputc('m', f) != EOF;
}
bool cli_layout_write(const CliLayout *l, FILE *f, bool color) {
    if (!l || !f)
        return false;
    for (size_t i = 0; i < l->count; i++) {
        unsigned flags = UINT_MAX, role = UINT_MAX;
        for (size_t j = 0; j < l->rows[i].count; j++) {
            CliCell c = l->rows[i].cells[j];
            if (color && (c.flags != flags || c.role != role)) {
                if (!style(f, c.flags, c.role))
                    return false;
                flags = c.flags;
                role = c.role;
            }
            utf8proc_uint8_t bytes[4];
            utf8proc_ssize_t n = utf8proc_encode_char((utf8proc_int32_t)c.codepoint, bytes);
            if (n < 1 || fwrite(bytes, 1, (size_t)n, f) != (size_t)n)
                return false;
        }
        if (color && fputs("\033[0m", f) == EOF)
            return false;
        if (i + 1 < l->count && fputc('\n', f) == EOF)
            return false;
    }
    return !ferror(f);
}
