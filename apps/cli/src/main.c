#include "mdeditor.h"
#include "cli_plugin.h"
#ifdef MDEDITOR_CLI_TUI
#include "cli_app.h"
#include "cli_layout.h"
#include <sys/ioctl.h>
#endif

#include <errno.h>
#include <limits.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <wchar.h>
#else
#include <unistd.h>
#endif

static const char usage[] =
    "Usage: mdeditor [file]\n"
    "       mdeditor edit [file] | open <file> | view <file>\n"
    "       mdeditor cat <file>\n"
    "       mdeditor render [--format html|terminal] [--width N]\n"
    "                       [--color auto|always|never] <file>\n"
    "       mdeditor plugin <command> [arguments]\n"
    "       mdeditor --help\n";
static const char html_head[] =
    "<!doctype html>\n<html><head><meta charset=\"utf-8\">\n"
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri 'none'; form-action 'none'\">\n"
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
    "<title>Markdown document</title></head><body>\n";

#ifdef MDEDITOR_CLI_TUI
static bool output_is_terminal(void)
{
#ifdef _WIN32
    return _isatty(_fileno(stdout)) != 0;
#else
    return isatty(STDOUT_FILENO) != 0;
#endif
}
#endif

static int output_file(const char *path, bool render, bool terminal, size_t width, int color)
{
#ifdef _WIN32
    if (_setmode(_fileno(stdout), _O_BINARY) == -1) {
        fputs("mdeditor: could not set binary output mode\n", stderr);
        return 1;
    }
#endif
    mdeditor_buffer input = {0}, output = {0};
    int status = mdeditor_read_file(path, &input);
    if (status == MDEDITOR_OK && terminal) {
#ifdef MDEDITOR_CLI_TUI
        CliLayout layout = {0};
        if (!width) {
            struct winsize size = {0};
            width = output_is_terminal() && ioctl(STDOUT_FILENO, TIOCGWINSZ, &size) == 0 && size.ws_col
                ? size.ws_col : 80;
        }
        if (!cli_layout_build(&layout, input.data, input.len, width, CLI_VIEW_READ, 0, 0, 0) ||
            !cli_layout_write(&layout, stdout, color > 0 || (color == 0 && output_is_terminal())) ||
            fflush(stdout) == EOF)
            status = MDEDITOR_IO;
        cli_layout_destroy(&layout);
#else
        (void)width;
        (void)color;
        mdeditor_free(input.data);
        fputs("mdeditor: built without terminal rendering support\n", stderr);
        return 1;
#endif
    } else if (status == MDEDITOR_OK && render)
        status = mdeditor_render(input.data, input.len, 0, &output);
    if (status == MDEDITOR_OK && !terminal) {
        const mdeditor_buffer *body = render ? &output : &input;
        if ((render && fputs(html_head, stdout) == EOF) ||
            fwrite(body->data, 1, body->len, stdout) != body->len ||
            (render && fputs("</body></html>\n", stdout) == EOF) || fflush(stdout) == EOF)
            status = MDEDITOR_IO;
    }
    mdeditor_free(input.data);
    mdeditor_free(output.data);
    if (status != MDEDITOR_OK) {
        fprintf(stderr, "mdeditor: %s\n", mdeditor_error(status));
        return 1;
    }
    return 0;
}

static int usage_error(void)
{
    fputs(usage, stderr);
    return 2;
}

static int run(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "--help") == 0) {
        fputs(usage, stdout);
        return 0;
    }
    if (argc > 1 && strcmp(argv[1], "plugin") == 0)
        return argc > 2 ? cli_plugin(argc - 2, argv + 2) : usage_error();
    if (argc > 1 && strcmp(argv[1], "cat") == 0)
        return argc == 3 ? output_file(argv[2], false, false, 0, 0) : usage_error();
    if (argc > 1 && strcmp(argv[1], "render") == 0) {
        bool terminal = false, literal = false;
        size_t width = 0;
        int color = 0;
        const char *path = NULL;
        for (int i = 2; i < argc; ++i) {
            if (!literal && strcmp(argv[i], "--") == 0) {
                literal = true;
            } else if (!literal && strcmp(argv[i], "--width") == 0) {
                if (++i == argc || !argv[i][0] || argv[i][0] == '-') return usage_error();
                char *end = NULL;
                errno = 0;
                unsigned long value = strtoul(argv[i], &end, 10);
                if (errno || *end || !value || value > INT_MAX) return usage_error();
                width = (size_t)value;
            } else if (!literal && strcmp(argv[i], "--format") == 0) {
                if (++i == argc) return usage_error();
                if (strcmp(argv[i], "terminal") == 0) terminal = true;
                else if (strcmp(argv[i], "html") == 0) terminal = false;
                else return usage_error();
            } else if (!literal && strcmp(argv[i], "--color") == 0) {
                if (++i == argc) return usage_error();
                if (strcmp(argv[i], "auto") == 0) color = 0;
                else if (strcmp(argv[i], "always") == 0) color = 1;
                else if (strcmp(argv[i], "never") == 0) color = -1;
                else return usage_error();
            } else if ((!literal && argv[i][0] == '-') || path) {
                return usage_error();
            } else path = argv[i];
        }
        return path ? output_file(path, true, terminal, width, color) : usage_error();
    }
    const char *path = NULL;
    bool create = true, readonly = false;
    int first = 1;
    if (argc > 1 && (strcmp(argv[1], "edit") == 0 || strcmp(argv[1], "open") == 0 || strcmp(argv[1], "view") == 0)) {
        create = strcmp(argv[1], "edit") == 0;
        readonly = strcmp(argv[1], "view") == 0;
        first = 2;
    }
    if (first < argc && strcmp(argv[first], "--") == 0) ++first;
    else if (first < argc && argv[first][0] == '-') return usage_error();
    if (argc > first + 1 || (!create && argc == first)) return usage_error();
    if (argc > first) path = argv[first];
#ifdef MDEDITOR_CLI_TUI
    if (!isatty(STDIN_FILENO) || !output_is_terminal()) {
        fputs("mdeditor: editing requires a terminal on stdin and stdout\n", stderr);
        return 1;
    }
    return cli_app_run(path, create, readonly);
#else
    (void)path;
    (void)create;
    (void)readonly;
    fputs("mdeditor: built without terminal editor support\n", stderr);
    return 1;
#endif
}

#ifdef _WIN32
int wmain(int argc, wchar_t **argv)
{
    char **utf8 = calloc((size_t)argc, sizeof(*utf8));
    int result = 1;
    if (!utf8) return 1;
    for (int i = 0; i < argc; ++i) {
        int len = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, argv[i], -1, NULL, 0, NULL, NULL);
        utf8[i] = len > 0 ? malloc((size_t)len) : NULL;
        if (!utf8[i] || !WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, argv[i], -1, utf8[i], len, NULL, NULL)) {
            fputs("mdeditor: could not convert arguments to UTF-8\n", stderr);
            goto done;
        }
    }
    result = run(argc, utf8);
done:
    for (int i = 0; i < argc; ++i) free(utf8[i]);
    free(utf8);
    return result;
}
#else
int main(int argc, char **argv)
{
    return run(argc, argv);
}
#endif
