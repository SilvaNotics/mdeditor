#include "cli_layout.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#define CHECK(condition)                                                                           \
    do {                                                                                           \
        if (!(condition)) {                                                                        \
            fprintf(stderr, "line %d: %s\n", __LINE__, #condition);                                \
            abort();                                                                               \
        }                                                                                          \
    } while (0)

static char *output(CliLayout *l, bool color) {
    FILE *f = tmpfile();
    CHECK(f);
    CHECK(cli_layout_write(l, f, color));
    long n = ftell(f);
    CHECK(n >= 0);
    rewind(f);
    char *s = calloc((size_t)n + 1, 1);
    CHECK(s);
    CHECK(fread(s, 1, (size_t)n, f) == (size_t)n);
    fclose(f);
    return s;
}
static void build(CliLayout *l, const char *s, size_t width, CliView v, size_t cursor, size_t a,
                  size_t b) {
    CHECK(cli_layout_build(l, s, strlen(s), width, v, cursor, a, b));
}
/* These tests catch syntax stripping without corresponding source mapping,
 * active-container over-expansion, terminal escapes and Unicode byte/cell confusion. */
static void formatting(void) {
    CliLayout l = {0};
    build(&l, "# Heading\n\nA **bold** and *soft* [link](https://example.com).", 80, CLI_VIEW_READ,
          0, 0, 0);
    char *s = output(&l, false);
    CHECK(strstr(s, "Heading\n\nA bold and soft link."));
    CHECK(!strstr(s, "**") && !strstr(s, "https:"));
    free(s);
    bool bold = false, italic = false, heading = false, link = false;
    for (size_t r = 0; r < l.count; r++)
        for (size_t c = 0; c < l.rows[r].count; c++) {
            CliCell x = l.rows[r].cells[c];
            if (x.codepoint == 'b')
                bold = (x.flags & CLI_BOLD) != 0;
            if (x.codepoint == 's')
                italic |= (x.flags & CLI_ITALIC) != 0;
            heading |= x.role == CLI_ROLE_HEADING;
            link |= x.role == CLI_ROLE_LINK;
        }
    CHECK(bold && italic && heading && link);
    cli_layout_destroy(&l);
}
static void live_and_selection(void) {
    const char *s = "# One\n\nFirst **bold**.\n\nLast *word*.";
    CliLayout l = {0};
    build(&l, s, 80, CLI_VIEW_LIVE, 12, 0, 0);
    char *out = output(&l, false);
    CHECK(strstr(out, "One\n\nFirst **bold**.\n\nLast word."));
    free(out);
    build(&l, s, 80, CLI_VIEW_LIVE, 0, 7, strlen(s));
    out = output(&l, false);
    CHECK(strstr(out, "First **bold**.") && strstr(out, "Last *word*."));
    free(out);
    bool selected = false;
    for (size_t r = 0; r < l.count; r++)
        for (size_t c = 0; c < l.rows[r].count; c++)
            selected |= (l.rows[r].cells[c].flags & CLI_REVERSE) != 0;
    CHECK(selected);
    cli_layout_destroy(&l);
}
static void unicode_mapping(void) {
    CliLayout l = {0};
    const char *s = "甲乙丙丁e\xcc\x81x";
    build(&l, s, 5, CLI_VIEW_SOURCE, 0, 0, 0);
    CHECK(l.count == 3);
    CHECK(l.rows[0].count == 2);
    size_t r, c;
    CHECK(cli_layout_cursor(&l, 6, &r, &c));
    CHECK(r == 1 && c == 0);
    CHECK(cli_layout_hit(&l, 0, 3) == 3);
    CHECK(cli_layout_cursor(&l, 14, &r, &c));
    CHECK(r == 1 && c == 5);
    CHECK(cli_layout_hit(&l, 2, 0) == 15);
    cli_layout_destroy(&l);
}
static void safe_output(void) {
    CliLayout l = {0};
    const char s[] = "\xef\xbb\xbfhi\r\n\n\x1b[31m\t\x01\x7f\xc2\x9b";
    build(&l, s, 80, CLI_VIEW_SOURCE, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(!strchr(out, 27));
    CHECK(!strchr(out, '\r'));
    CHECK(strstr(out, "hi\n\n^[[31m") && strstr(out, "^A^?"));
    CHECK(!strstr(out, "\xc2\x9b") && !strstr(out, "\xef\xbb\xbf"));
    free(out);
    CHECK(l.count == 3);
    cli_layout_destroy(&l);
}
static void structural(void) {
    const char *s = "> - [x] **done**\n>   - child\n\n```md\n- [ ] **literal**\n```\n\n| Name | 值 "
                    "|\n| --- | ---: |\n| alpha | 123 |\n";
    CliLayout l = {0};
    build(&l, s, 20, CLI_VIEW_READ, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(strstr(out, "done") && !strstr(out, "**done**"));
    CHECK(strstr(out, "- [ ] **literal**"));
    CHECK(strstr(out, "Name") && strstr(out, "alpha"));
    bool code = false, table = false, task = false, quote = false;
    for (size_t r = 0; r < l.count; r++)
        for (size_t c = 0; c < l.rows[r].count; c++) {
            CliCell x = l.rows[r].cells[c];
            if (x.role == CLI_ROLE_CODE) {
                code = true;
                CHECK(l.rows[r].nowrap);
            }
            if (x.role == CLI_ROLE_TABLE) {
                table = true;
                CHECK(l.rows[r].nowrap);
            }
            task |= x.role == CLI_ROLE_TASK;
            quote |= x.role == CLI_ROLE_QUOTE;
        }
    CHECK(code && table && task && quote);
    free(out);
    cli_layout_destroy(&l);
}
static void aligned_tables_and_active_blocks(void) {
    const char *s = "| Name | 值 |\n| --- | ---: |\n| alpha | 123 |\n";
    CliLayout l = {0};
    build(&l, s, 20, CLI_VIEW_READ, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(strstr(out, "│ Name  │  值 │\n│ ───── │ ─── │\n│ alpha │ 123 │"));
    free(out);
    build(&l, s, 20, CLI_VIEW_LIVE, 35, 0, 0);
    out = output(&l, false);
    CHECK(!strcmp(out, s));
    free(out);
    const char *code = "```md\n**raw**\n```\n\nEnd *text*.";
    build(&l, code, 80, CLI_VIEW_LIVE, 8, 0, 0);
    out = output(&l, false);
    CHECK(strstr(out, "```md\n**raw**\n```\n\nEnd text."));
    free(out);
    cli_layout_destroy(&l);
}
static void table_inline_content(void) {
    const char *s = "A | B\n--- | ---\n**bold** | a\\|b\n";
    CliLayout l = {0};
    build(&l, s, 80, CLI_VIEW_READ, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(strstr(out, "│ bold │ a|b │"));
    free(out);
    size_t r, c;
    CHECK(cli_layout_cursor(&l, 24, &r, &c));
    CHECK(r == 2);
    CHECK(cli_layout_hit(&l, 2, 2) == 18);
    cli_layout_destroy(&l);
}
static void table_alignment(void) {
    const char *s = "| Left | Right | Mid |\n| :--- | ---: | :---: |\n| x | y | z |\n";
    CliLayout l = {0};
    build(&l, s, 80, CLI_VIEW_READ, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(strstr(out, "│ x    │     y │  z  │"));
    free(out);
    cli_layout_destroy(&l);
}
static void strikethrough(void) {
    CliLayout l = {0};
    build(&l, "*emphasis*, ~~strikethrough~~, and `inline code`.", 80, CLI_VIEW_READ, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(!strcmp(out, "emphasis, strikethrough, and inline code."));
    free(out);
    cli_layout_destroy(&l);
}
static void image_fallback(void) {
    const char *source = "![Icon](./mdeditor.png \"Title\")\n\n![中文](图片.png)\n";
    CliLayout l = {0};
    build(&l, source, 80, CLI_VIEW_READ, 0, 0, 0);
    char *out = output(&l, false);
    CHECK(!strcmp(out, source));
    free(out);
    size_t row, column;
    CHECK(cli_layout_cursor(&l, 10, &row, &column));
    CHECK(row == 0 && column == 10);
    CHECK(cli_layout_hit(&l, row, column) == 10);
    cli_layout_destroy(&l);
}
static void nested_active_item(void) {
    const char *s = "- parent **bold**\n  - first *child*\n  - second *child*\n- other **bold**";
    CliLayout l = {0};
    build(&l, s, 80, CLI_VIEW_LIVE, 25, 0, 0);
    char *out = output(&l, false);
    CHECK(strstr(out, "parent bold"));
    CHECK(strstr(out, "- first *child*"));
    CHECK(strstr(out, "second child") && strstr(out, "other bold"));
    free(out);
    cli_layout_destroy(&l);
}
static void widths_and_empty(void) {
    CliLayout l = {0};
    build(&l, "", 20, CLI_VIEW_LIVE, 0, 0, 0);
    CHECK(l.count == 1);
    size_t r, c;
    CHECK(cli_layout_cursor(&l, 0, &r, &c) && r == 0 && c == 0);
    for (size_t width = 20; width <= 120; width += 20) {
        build(&l,
              "# This is a long heading with some **bold** and more text across multiple words\n\n",
              width, CLI_VIEW_READ, 0, 0, 0);
        for (size_t i = 0; i < l.count; i++) {
            size_t n = 0;
            for (size_t j = 0; j < l.rows[i].count; j++)
                n += l.rows[i].cells[j].width;
            CHECK(n <= width);
        }
    }
    cli_layout_destroy(&l);
}
int main(void) {
    formatting();
    live_and_selection();
    unicode_mapping();
    safe_output();
    structural();
    aligned_tables_and_active_blocks();
    table_inline_content();
    table_alignment();
    strikethrough();
    image_fallback();
    nested_active_item();
    widths_and_empty();
    puts("CLI layout tests passed");
    return 0;
}
