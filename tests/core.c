#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include "mdeditor.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef _WIN32
#include <sys/stat.h>
#include <unistd.h>
#endif

#define CHECK(condition) do { \
    if (!(condition)) { fprintf(stderr, "line %d: %s\n", __LINE__, #condition); exit(1); } \
} while (0)

int main(void)
{
    const char *path = "mdeditor-\xe4\xb8\xad\xe6\x96\x87.md";
    const char text[] = "\xef\xbb\xbf# title\r\n\xe4\xb8\xad\xe6\x96\x87\r\n";
    const char invalid[] = "\xed\xa0\x80";
    mdeditor_buffer output;
    CHECK(mdeditor_write_file(path, "", 0) == MDEDITOR_OK);
    CHECK(mdeditor_read_file(path, &output) == MDEDITOR_OK);
    CHECK(output.len == 0);
    mdeditor_free(output.data);
    CHECK(mdeditor_write_file(path, text, sizeof text - 1) == MDEDITOR_OK);
    CHECK(mdeditor_write_file(path, invalid, sizeof invalid - 1) == MDEDITOR_UTF8);
    CHECK(mdeditor_read_file(path, &output) == MDEDITOR_OK);
    CHECK(output.len == sizeof text - 1 && memcmp(output.data, text, output.len) == 0);
    mdeditor_free(output.data);
    CHECK(mdeditor_write_file("missing-mdeditor-dir/doc.md", text, sizeof text - 1) == MDEDITOR_IO);
    CHECK(mdeditor_write_file(".", text, sizeof text - 1) == MDEDITOR_IO);

    FILE *invalid_file = fopen("invalid.md", "wb");
    CHECK(invalid_file != NULL);
    CHECK(fwrite(invalid, 1, sizeof invalid - 1, invalid_file) == sizeof invalid - 1);
    CHECK(fclose(invalid_file) == 0);
    CHECK(mdeditor_read_file("invalid.md", &output) == MDEDITOR_UTF8);
    CHECK(remove("invalid.md") == 0);

    const char markdown[] = "\xef\xbb\xbf# Title\n\n| A |\n| - |\n| B |\n\n"
        "- [x] done\n\n~~gone~~ $x$ with <kbd>Ctrl</kbd>\n\n$$\nx^2\n$$\n\n"
        "<details><summary>More</summary><p>Content</p></details>\n\n<script>x</script>\n\n"
        "```mermaid\nflowchart TD\n```\n";
    CHECK(mdeditor_render(markdown, sizeof markdown - 1, 1, &output) == MDEDITOR_OK);
    CHECK(strstr(output.data, "<h1>Title</h1>") && strstr(output.data, "<table>"));
    CHECK(strstr(output.data, "checkbox") && strstr(output.data, "<del>gone</del>"));
    CHECK(strstr(output.data, "<x-equation>x</x-equation>"));
    CHECK(strstr(output.data, "<x-equation type=\"display\">"));
    CHECK(strstr(output.data, "<kbd>Ctrl</kbd>"));
    CHECK(strstr(output.data, "<details><summary>More</summary><p>Content</p></details>"));
    CHECK(strstr(output.data, "<script>x</script>") && strstr(output.data, "language-mermaid"));
    mdeditor_free(output.data);
    CHECK(mdeditor_render(markdown, sizeof markdown - 1, 0, &output) == MDEDITOR_OK);
    CHECK(strstr(output.data, "$x$") && !strstr(output.data, "<x-equation"));
    CHECK(!strstr(output.data, "<script>") && !strstr(output.data, "<details>") && !strstr(output.data, "<kbd>"));
    mdeditor_free(output.data);
    CHECK(mdeditor_render("", 0, 0, &output) == MDEDITOR_OK && output.len == 0);
    mdeditor_free(output.data);
    CHECK(mdeditor_read_file(".", &output) == MDEDITOR_IO);
    CHECK(output.data == NULL && output.len == 0);

    const size_t limit = MDEDITOR_MAX_DOCUMENT_BYTES;
    char *large = malloc(limit + 1);
    CHECK(large != NULL);
    memset(large, ' ', limit + 1);
    CHECK(mdeditor_write_file(path, large, limit) == MDEDITOR_OK);
    CHECK(mdeditor_read_file(path, &output) == MDEDITOR_OK && output.len == limit);
    mdeditor_free(output.data);
    FILE *oversized = fopen("oversized.md", "wb");
    CHECK(oversized != NULL);
    CHECK(fwrite(large, 1, limit + 1, oversized) == limit + 1);
    CHECK(fclose(oversized) == 0);
    CHECK(mdeditor_read_file("oversized.md", &output) == MDEDITOR_LIMIT);
    CHECK(output.data == NULL && output.len == 0);
    CHECK(mdeditor_write_file(path, large, limit + 1) == MDEDITOR_LIMIT);
    CHECK(mdeditor_read_file(path, &output) == MDEDITOR_OK && output.len == limit);
    mdeditor_free(output.data);
    CHECK(mdeditor_render(large, limit + 1, 0, &output) == MDEDITOR_LIMIT);
    CHECK(output.data == NULL && output.len == 0);
    memset(large, '&', limit);
    CHECK(mdeditor_render(large, limit, 0, &output) == MDEDITOR_LIMIT);
    CHECK(output.data == NULL && output.len == 0);
    free(large);
    CHECK(remove("oversized.md") == 0);

    CHECK(mdeditor_write_file("argument.md", text, sizeof text - 1) == MDEDITOR_OK);
    const char *arguments[] = { "mdeditor", "--debug", ".", "missing.doc", "argument.md" };
    char opened[64];
    CHECK(mdeditor_open_argument(5, arguments, opened, sizeof opened) == 1);
    CHECK(strcmp(opened, "argument.md") == 0);
    const char *no_file[] = { "mdeditor", "--debug", "." };
    CHECK(mdeditor_open_argument(3, no_file, opened, sizeof opened) == 0);
    const char *too_long[] = { "mdeditor", "argument.md" };
    CHECK(mdeditor_open_argument(2, too_long, opened, 4) == 0);
    const char *no_argv[] = { "mdeditor" };
    CHECK(mdeditor_open_argument(1, no_argv, opened, sizeof opened) == 0);
    CHECK(remove("argument.md") == 0);

    // Session state: a bounded JSON document beside the settings, never inside them.
    const char session[] = "{\"version\":1,\"folder\":null}";
    mdeditor_buffer state;
    CHECK(mdeditor_session_read("missing-session.json", &state) == MDEDITOR_IO);
    CHECK(state.data == NULL && state.len == 0);
    CHECK(mdeditor_session_write("session-state.json", session, sizeof session - 1) == MDEDITOR_OK);
    CHECK(mdeditor_session_read("session-state.json", &state) == MDEDITOR_OK);
    CHECK(state.len == sizeof session - 1 && memcmp(state.data, session, state.len) == 0);
    mdeditor_free(state.data);
    CHECK(mdeditor_session_write("session-state.json", invalid, sizeof invalid - 1) == MDEDITOR_UTF8);
    CHECK(mdeditor_session_write("session-state.json", session, MDEDITOR_MAX_SESSION_BYTES + 1) == MDEDITOR_LIMIT);
    CHECK(mdeditor_session_write("", session, sizeof session - 1) == MDEDITOR_ARGUMENT);
    CHECK(mdeditor_session_read(".", &state) == MDEDITOR_IO);
    CHECK(state.data == NULL && state.len == 0);
    CHECK(remove("session-state.json") == 0);

#ifndef _WIN32
    // A document the editor creates should get the mode the umask asks for, not mkstemp's 0600.
    mode_t previous = umask(022);
    CHECK(mdeditor_write_file("mode.md", "x\n", 2) == MDEDITOR_OK);
    struct stat created;
    CHECK(stat("mode.md", &created) == 0);
    CHECK((created.st_mode & 0777) == 0644);
    umask(previous);
    CHECK(remove("mode.md") == 0);
#endif

    // Workspace operations. Every one refuses an existing destination instead of replacing it.
    CHECK(mdeditor_remove("workspace-ops") != MDEDITOR_OK);
    CHECK(mdeditor_create_directory("workspace-ops") == MDEDITOR_OK);
    CHECK(mdeditor_create_directory("workspace-ops") != MDEDITOR_OK);
    CHECK(mdeditor_create_directory("workspace-ops/nested") == MDEDITOR_OK);
    CHECK(mdeditor_create_file("workspace-ops/nested/note.md") == MDEDITOR_OK);
    CHECK(mdeditor_create_file("workspace-ops/nested/note.md") != MDEDITOR_OK);
    CHECK(mdeditor_read_file("workspace-ops/nested/note.md", &output) == MDEDITOR_OK && output.len == 0);
    mdeditor_free(output.data);
    CHECK(mdeditor_write_file("workspace-ops/nested/note.md", "a\n", 2) == MDEDITOR_OK);
    CHECK(mdeditor_copy_file("workspace-ops/nested/note.md", "workspace-ops/copy.md") == MDEDITOR_OK);
    CHECK(mdeditor_copy_file("workspace-ops/nested/note.md", "workspace-ops/copy.md") != MDEDITOR_OK);
    CHECK(mdeditor_rename("workspace-ops/copy.md", "workspace-ops/moved.md") == MDEDITOR_OK);
    CHECK(mdeditor_rename("workspace-ops/moved.md", "workspace-ops/nested/note.md") != MDEDITOR_OK);
    CHECK(mdeditor_read_file("workspace-ops/moved.md", &output) == MDEDITOR_OK && output.len == 2);
    mdeditor_free(output.data);
    CHECK(mdeditor_remove("workspace-ops") == MDEDITOR_OK);
    CHECK(mdeditor_remove("workspace-ops") != MDEDITOR_OK);

#ifndef _WIN32
    // Removing a link deletes the link itself, never the directory it points at.
    CHECK(mdeditor_create_directory("keep") == MDEDITOR_OK);
    CHECK(mdeditor_write_file("keep/inside.md", "x\n", 2) == MDEDITOR_OK);
    CHECK(mdeditor_create_directory("linkdir") == MDEDITOR_OK);
    CHECK(symlink("../keep", "linkdir/keep-link") == 0);
    CHECK(mdeditor_remove("linkdir") == MDEDITOR_OK);
    CHECK(access("keep/inside.md", F_OK) == 0);
    CHECK(mdeditor_remove("keep") == MDEDITOR_OK);
#endif
    return 0;
}
