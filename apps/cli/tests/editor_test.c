#define _POSIX_C_SOURCE 200809L
#include "cli_vim.h"
#include "mdeditor.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
#define CHECK(condition)                                                                           \
    do {                                                                                           \
        if (!(condition)) {                                                                        \
            fprintf(stderr, "line %d: %s\n", __LINE__, #condition);                                \
            abort();                                                                               \
        }                                                                                          \
    } while (0)
static void keys(CliVim *v, const char *s) {
    for (; *s; s++)
        cli_vim_key(v, (unsigned char)*s);
}
static void text(CliBuffer *b, const char *s) {
    if (b->len != strlen(s) || memcmp(b->data, s, b->len)) {
        fprintf(stderr, "Expected [%s], got [%s]\n", s, b->data);
        abort();
    }
}
static void init(CliBuffer *b, CliVim *v, const char *s) {
    CHECK(cli_buffer_init(b, s, strlen(s)));
    CHECK(cli_vim_init(v, b));
}
static void done(CliBuffer *b, CliVim *v) {
    cli_vim_destroy(v);
    cli_buffer_destroy(b);
}
static void file_roundtrip(void) {
    char path[] = "/tmp/mdeditor-cli-test-XXXXXX", error[256];
    int fd = mkstemp(path);
    CHECK(fd >= 0);
    close(fd);
    const char *original = "\357\273\277one\r\ntwo\r\n";
    CHECK(mdeditor_write_file(path, original, strlen(original)) == 0);
    CliBuffer b = {0};
    CliVim v;
    CHECK(cli_buffer_load(&b, path, false, error, sizeof error));
    CHECK(cli_vim_init(&v, &b));
    CHECK(v.cursor == 3);
    keys(&v, "A!\033oThree\033");
    text(&b, "\357\273\277one!\r\nThree\r\ntwo\r\n");
    CHECK(cli_buffer_save(&b, NULL, false, error, sizeof error));
    CHECK(!cli_buffer_dirty(&b));
    mdeditor_buffer disk;
    CHECK(mdeditor_read_file(path, &disk) == 0);
    CHECK(disk.len == b.len && !memcmp(disk.data, b.data, b.len));
    mdeditor_free(disk.data);
    CHECK(mdeditor_write_file(path, "external", 8) == 0);
    CHECK(!cli_buffer_save(&b, NULL, false, error, sizeof error));
    CHECK(cli_buffer_save(&b, NULL, true, error, sizeof error));
    done(&b, &v);
    unlink(path);
}
static void transactions(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "one two three\nsecond\n");
    keys(&v, "ciwONE\033");
    text(&b, "ONE two three\nsecond\n");
    keys(&v, "u");
    text(&b, "one two three\nsecond\n");
    cli_vim_key(&v, 18);
    text(&b, "ONE two three\nsecond\n");
    keys(&v, "w.");
    text(&b, "ONE ONE three\nsecond\n");
    keys(&v, "u0d2w");
    text(&b, "three\nsecond\n");
    keys(&v, "u0yyjp");
    text(&b, "ONE two three\nsecond\nONE two three\n");
    done(&b, &v);
}
static void motions(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "alpha (beta) two\n  last line\n");
    keys(&v, "2w");
    CHECK(v.cursor == 7);
    keys(&v, "b");
    CHECK(v.cursor == 6);
    keys(&v, "f)");
    CHECK(v.cursor == 11);
    keys(&v, "%");
    CHECK(v.cursor == 6);
    keys(&v, "gg$gj");
    CHECK(v.screen_motion == 1);
    keys(&v, "G^");
    CHECK(v.cursor == 19);
    keys(&v, "gg0di(");
    text(&b, "alpha () two\n  last line\n");
    done(&b, &v);
}
static void visual_and_unicode(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "你好 world\nnext\n");
    keys(&v, "vlx");
    text(&b, " world\nnext\n");
    keys(&v, "uVjy");
    keys(&v, "Gp");
    text(&b, "你好 world\nnext\n你好 world\nnext\n");
    keys(&v, "gg0");
    cli_vim_key(&v, 'i');
    CHECK(cli_vim_paste(&v, "a\nb", 3));
    cli_vim_key(&v, 27);
    keys(&v, "u");
    text(&b, "你好 world\nnext\n你好 world\nnext\n");
    done(&b, &v);
}
static void search_substitute(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "one two one\none two\n");
    keys(&v, "/two\n");
    CHECK(v.cursor == 4);
    keys(&v, "n");
    CHECK(v.cursor == 16);
    keys(&v, "N");
    CHECK(v.cursor == 4);
    keys(&v, ":%s/(one)/[\\1]/g\n");
    text(&b, "[one] two [one]\n[one] two\n");
    keys(&v, "u");
    text(&b, "one two one\none two\n");
    keys(&v, ":%s/one/X/gc\n");
    CHECK(v.mode == CLI_CONFIRM);
    keys(&v, "ynq");
    text(&b, "X two one\none two\n");
    keys(&v, "u");
    text(&b, "one two one\none two\n");
    v.readonly = true;
    keys(&v, "ddixxx\033:%s/one/X/g\n");
    text(&b, "one two one\none two\n");
    done(&b, &v);
}
static void editing_edges(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "a bee cat\nlast");
    keys(&v, "cwX\033");
    text(&b, "X bee cat\nlast");
    done(&b, &v);
    init(&b, &v, "one two\nthree four\nfive\n");
    keys(&v, "2dd");
    text(&b, "five\n");
    keys(&v, "u2ccnew\033");
    text(&b, "new\nfive\n");
    keys(&v, "uGdd");
    text(&b, "one two\nthree four\n");
    keys(&v, "u");
    text(&b, "one two\nthree four\nfive\n");
    done(&b, &v);
    init(&b, &v, "hello world\nnext");
    keys(&v, "ww0llrX");
    text(&b, "hello world\nneXt");
    keys(&v, "ggJ");
    text(&b, "hello world neXt");
    keys(&v, "u");
    text(&b, "hello world\nneXt");
    done(&b, &v);
    init(&b, &v, "prefix \"hello world\" end\n");
    keys(&v, "f\"ci\"new\033");
    text(&b, "prefix \"new\" end\n");
    keys(&v, "u0da\"");
    text(&b, "prefix  end\n");
    done(&b, &v);
    init(&b, &v, "e\314\201界x\n");
    keys(&v, "x");
    text(&b, "界x\n");
    keys(&v, "u");
    keys(&v, "aZ\033");
    text(&b, "e\314\201Z界x\n");
    done(&b, &v);
    init(&b, &v, "");
    keys(&v, "iabc\033u");
    text(&b, "");
    CHECK(!cli_buffer_dirty(&b));
    keys(&v, "ihello\0330yyP");
    text(&b, "hello\nhello");
    done(&b, &v);
}
static void counts_and_repeat(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "one\ntwo\nthree\n");
    keys(&v, "jdG");
    text(&b, "one\n");
    keys(&v, "u");
    text(&b, "one\ntwo\nthree\n");
    done(&b, &v);
    init(&b, &v, "abc");
    keys(&v, "3iX\033");
    text(&b, "XXXabc");
    keys(&v, "u");
    text(&b, "abc");
    done(&b, &v);
    init(&b, &v, "a b b d");
    keys(&v, "tb;");
    CHECK(v.cursor == 3);
    done(&b, &v);
    init(&b, &v, "one\ntwo\n");
    keys(&v, "xjx2u");
    text(&b, "one\ntwo\n");
    done(&b, &v);
    init(&b, &v, "last");
    keys(&v, "yy2p");
    text(&b, "last\nlast\nlast");
    done(&b, &v);
}
static void substitution_keeps_previous_search_when_pattern_is_omitted(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "foo bar foo\n");
    keys(&v, "/foo\n");
    CHECK(v.cursor == 8);
    keys(&v, ":s//X/\n");
    text(&b, "X bar foo\n");
    keys(&v, "n");
    CHECK(v.cursor == 6);
    done(&b, &v);
}
static void substitution_edges(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "foo foo\nfoo\n");
    keys(&v, ":s/foo/bar\n");
    text(&b, "bar foo\nfoo\n");
    keys(&v, "u:%s/^/X/g\n");
    text(&b, "Xfoo foo\nXfoo\n");
    keys(&v, "u:%s/foo//g\n");
    text(&b, " \n\n");
    done(&b, &v);
    init(&b, &v, "first second third");
    keys(&v, "yiwwviwp");
    text(&b, "first first third");
    keys(&v, "u");
    text(&b, "first second third");
    keys(&v, "0viwrX");
    text(&b, "XXXXX second third");
    done(&b, &v);
}
static void counted_dot_and_controls(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "abc");
    keys(&v, "3iX\033.");
    text(&b, "XXXXXXabc");
    done(&b, &v);
    init(&b, &v, "one\ntwo\n");
    keys(&v, "3gj");
    CHECK(v.screen_motion == 3);
    done(&b, &v);
    init(&b, &v, "hello\n");
    keys(&v, ":q");
    cli_vim_key(&v, 3);
    CHECK(v.mode == CLI_NORMAL);
    CHECK(!v.command_ready);
    keys(&v, "/hel");
    cli_vim_key(&v, 3);
    CHECK(v.mode == CLI_NORMAL);
    done(&b, &v);
}
static void paste_repeat(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "x\r\n");
    keys(&v, "i");
    CHECK(cli_vim_paste(&v, "a\r\nb", 4));
    keys(&v, "\033.");
    text(&b, "a\r\na\r\nbbx\r\n");
    done(&b, &v);
    init(&b, &v, "x");
    keys(&v, "i");
    CHECK(cli_vim_paste(&v, "a\033b", 3));
    keys(&v, "\033.");
    text(&b, "a\033a\033bbx");
    done(&b, &v);
}
static void operator_search_and_objects(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "one two three four");
    keys(&v, "d/two\n");
    text(&b, "two three four");
    keys(&v, "u0d2iw");
    text(&b, " three four");
    done(&b, &v);
    init(&b, &v, "one two three");
    keys(&v, "v/two\n");
    CHECK(v.mode == CLI_VISUAL);
    keys(&v, "x");
    text(&b, "wo three");
    done(&b, &v);
}
static void screen_operator(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "one two three");
    keys(&v, "dgj");
    CHECK(v.screen_motion == 1);
    cli_vim_set_cursor(&v, 8);
    text(&b, "three");
    keys(&v, "u");
    text(&b, "one two three");
    done(&b, &v);
}
static void failed_operator_find_is_inert(void) {
    const char *commands[] = {"dfZ", "dFZ", "dtZ",   "dTZ",   "d;",
                              "d,",  "d%",  "fZ0d;", "fZ0d,", "d2fc"};
    for (size_t i = 0; i < sizeof commands / sizeof *commands; i++) {
        CliBuffer b;
        CliVim v;
        init(&b, &v, "abc");
        keys(&v, commands[i]);
        text(&b, "abc");
        CHECK(v.cursor == 0);
        CHECK(!cli_buffer_dirty(&b));
        done(&b, &v);
    }
    CliBuffer b;
    CliVim v;
    init(&b, &v, "abc");
    keys(&v, "dtb");
    text(&b, "bc");
    done(&b, &v);
    init(&b, &v, "abc");
    keys(&v, "$dTb");
    text(&b, "ab");
    done(&b, &v);
    init(&b, &v, "(abc");
    keys(&v, "d%");
    text(&b, "(abc");
    done(&b, &v);
}
static void repeated_search_operator_keeps_origin(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "one two three two");
    keys(&v, "/two\n0dn");
    text(&b, "two three two");
    keys(&v, "u");
    text(&b, "one two three two");
    CHECK(v.cursor == 0);
    keys(&v, "dN");
    text(&b, "two");
    done(&b, &v);
    init(&b, &v, "one two three two");
    keys(&v, "/two\n0cnX\033");
    text(&b, "Xtwo three two");
    keys(&v, "u");
    text(&b, "one two three two");
    done(&b, &v);
    init(&b, &v, "one two three two");
    keys(&v, "/two\n0yn$p");
    text(&b, "one two three twoone ");
    done(&b, &v);
}
static void visual_replace_preserves_newlines(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "abc\ndef\n");
    keys(&v, "Vjrx");
    text(&b, "xxx\nxxx\n");
    keys(&v, "u");
    text(&b, "abc\ndef\n");
    done(&b, &v);
    init(&b, &v, "abc\r\ndef\r\n");
    keys(&v, "vjrx");
    text(&b, "xxx\r\nxef\r\n");
    done(&b, &v);
}
static void substitution_repeat_keeps_command_context(void) {
    CliBuffer b;
    CliVim v;
    init(&b, &v, "foo foo\nuntouched\n");
    keys(&v, ":s#foo#X#\n.");
    text(&b, "X X\nuntouched\n");
    CHECK(v.mode == CLI_NORMAL);
    keys(&v, "u");
    text(&b, "X foo\nuntouched\n");
    done(&b, &v);
}
int main(void) {
    substitution_keeps_previous_search_when_pattern_is_omitted();
    substitution_repeat_keeps_command_context();
    visual_replace_preserves_newlines();
    repeated_search_operator_keeps_origin();
    failed_operator_find_is_inert();
    screen_operator();
    operator_search_and_objects();
    paste_repeat();
    counted_dot_and_controls();
    substitution_edges();
    counts_and_repeat();
    editing_edges();
    file_roundtrip();
    transactions();
    motions();
    visual_and_unicode();
    search_substitute();
    puts("editor tests passed");
    return 0;
}
