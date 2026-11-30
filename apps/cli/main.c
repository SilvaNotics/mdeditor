#include "mdeditor.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#include <wchar.h>
#endif

static const char usage[] = "Usage: mdeditor cat <file> | mdeditor render <file>\n";
static const char html_head[] =
    "<!doctype html>\n<html><head><meta charset=\"utf-8\">\n"
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; base-uri 'none'; form-action 'none'\">\n"
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
    "<title>Markdown document</title></head><body>\n";

static int run(const char *command, const char *path)
{
    int render = strcmp(command, "render") == 0;
    if (!render && strcmp(command, "cat") != 0) {
        fputs(usage, stderr);
        return 2;
    }
#ifdef _WIN32
    if (_setmode(_fileno(stdout), _O_BINARY) == -1) {
        fputs("mdeditor: could not set binary output mode\n", stderr);
        return 1;
    }
#endif
    mdeditor_buffer input = {0}, output = {0};
    int status = mdeditor_read_file(path, &input);
    if (status == MDEDITOR_OK && render)
        status = mdeditor_render(input.data, input.len, 0, &output);
    if (status == MDEDITOR_OK) {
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

#ifdef _WIN32
int wmain(int argc, wchar_t **argv)
{
    if (argc == 2 && wcscmp(argv[1], L"--help") == 0) {
        fputs(usage, stdout);
        return 0;
    }
    if (argc != 3 || (wcscmp(argv[1], L"render") != 0 && wcscmp(argv[1], L"cat") != 0)) {
        fputs(usage, stderr);
        return 2;
    }
    int len = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, argv[2], -1, NULL, 0, NULL, NULL);
    char *path = len > 0 ? malloc((size_t)len) : NULL;
    if (!path || !WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, argv[2], -1, path, len, NULL, NULL)) {
        free(path);
        fputs("mdeditor: could not convert the file path to UTF-8\n", stderr);
        return 1;
    }
    int result = run(wcscmp(argv[1], L"render") == 0 ? "render" : "cat", path);
    free(path);
    return result;
}
#else
int main(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "--help") == 0) {
        fputs(usage, stdout);
        return 0;
    }
    if (argc != 3) {
        fputs(usage, stderr);
        return 2;
    }
    return run(argv[1], argv[2]);
}
#endif
