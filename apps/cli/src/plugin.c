#include "cli_plugin.h"

#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wchar.h>
#define STR(value) L##value
#define SEP L'\\'
#define ALT L'/'
typedef wchar_t path_char;
#define str_len wcslen
#define str_cmp wcscmp
#define str_chr wcsrchr
#define str_print swprintf
#define read_file _wfopen
#define own_env _wgetenv
#define PATH_CAP 32768
#else
#include <limits.h>
#include <unistd.h>
#ifdef __APPLE__
#include <mach-o/dyld.h>
#include <stdint.h>
#endif
#define STR(value) value
#define SEP '/'
#define ALT '/'
typedef char path_char;
#define str_len strlen
#define str_cmp strcmp
#define str_chr strrchr
#define str_print snprintf
#define read_file fopen
#define own_env getenv
#define PATH_CAP PATH_MAX
#endif

static path_char *last_sep(path_char *path)
{
    path_char *a = str_chr(path, SEP), *b = str_chr(path, ALT);
    return a && (!b || a > b) ? a : b;
}

static bool full_executable(path_char *path)
{
#ifdef _WIN32
    DWORD count = GetModuleFileNameW(NULL, path, PATH_CAP);
    return count > 0 && count < PATH_CAP;
#elif defined(__APPLE__)
    char location[PATH_CAP];
    uint32_t length = sizeof(location);
    return _NSGetExecutablePath(location, &length) == 0 && realpath(location, path) != NULL;
#else
    ssize_t count = readlink("/proc/self/exe", path, PATH_CAP - 1);
    if (count < 1 || count >= PATH_CAP - 1) return false;
    path[count] = 0;
    return true;
#endif
}

static bool join(path_char *output, const path_char *base, const path_char *leaf)
{
    size_t a = str_len(base), b = str_len(leaf);
    if (a + b + 2 > PATH_CAP) return false;
    memcpy(output, base, a * sizeof(*output));
    output[a] = SEP;
    memcpy(output + a + 1, leaf, (b + 1) * sizeof(*output));
    return true;
}

#ifdef _WIN32
static bool from_utf8(const char *text, wchar_t *buffer, int count)
{
    return MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, text, -1, buffer, count) > 0;
}

/* Quote one argument for the Windows CRT parser. In particular, literal backslashes before a
 * quote or at the end of a quoted argument must be doubled. No command shell is involved. */
static bool append_arg(wchar_t *line, size_t *used, const wchar_t *arg)
{
    size_t backslashes = 0;
#define PUSH(c) do { if (*used >= PATH_CAP - 1) return false; line[(*used)++] = (c); } while (0)
    if (*used) PUSH(L' ');
    PUSH(L'"');
    for (; *arg; ++arg) {
        if (*arg == L'\\') { ++backslashes; continue; }
        if (*arg == L'"') {
            for (size_t i = 0; i <= backslashes; ++i) PUSH(L'\\');
        }
        while (backslashes) { PUSH(L'\\'); --backslashes; }
        PUSH(*arg);
    }
    for (size_t i = 0; i < backslashes; ++i) { PUSH(L'\\'); PUSH(L'\\'); }
    PUSH(L'"');
    line[*used] = 0;
#undef PUSH
    return true;
}
#endif

static bool read_python(const path_char *directory, path_char *python)
{
    path_char file[PATH_CAP];
    const path_char *base = directory;
    if (!join(file, base, STR(".mdeditor-portable"))) return false;
    FILE *marker = read_file(file, STR("rb"));
    if (marker) fclose(marker);
    else {
#ifdef _WIN32
        base = own_env(L"USERPROFILE");
#else
        base = own_env("HOME");
#endif
    }
    if (!base || !join(file, base, STR(".mdeditor/plugins/.runtime/python-path"))) return false;
    FILE *input = read_file(file, STR("rb"));
    if (!input) {
        if (!join(file, base, STR(".mdeditor/plugins/python-path"))) return false;
        input = read_file(file, STR("rb"));
        if (!input) return false;
    }
    char utf8[PATH_CAP];
    size_t count = fread(utf8, 1, sizeof(utf8) - 1, input);
    bool ok = feof(input) && !ferror(input) && memchr(utf8, 0, count) == NULL;
    fclose(input);
    if (!ok) return false;
    while (count && (utf8[count - 1] == '\r' || utf8[count - 1] == '\n')) --count;
    utf8[count] = 0;
    const char *path = count >= 3 && memcmp(utf8, "\xef\xbb\xbf", 3) == 0 ? utf8 + 3 : utf8;
#ifdef _WIN32
    if (!from_utf8(path, python, PATH_CAP) || !(python[0] == L'\\' || (python[0] && python[1] == L':'))) return false;
#else
    if (path[0] != '/') return false;
    memcpy(python, path, strlen(path) + 1);
#endif
    /* A managed receipt can still name the old location after moving a portable
     * folder. Rebase its .runtime/python suffix before trying another runtime. */
    path_char normalized[PATH_CAP];
    memcpy(normalized, python, (str_len(python) + 1) * sizeof(*python));
    for (path_char *c = normalized; *c; ++c) if (*c == STR('\\')) *c = STR('/');
#ifdef _WIN32
    const path_char *managed = wcsstr(normalized, L"/.runtime/python/");
#else
    const path_char *managed = strstr(normalized, "/.runtime/python/");
#endif
    if (managed) {
        path_char runtime_dir[PATH_CAP];
        if (!join(runtime_dir, base, STR(".mdeditor/plugins/.runtime")) ||
            !join(python, runtime_dir, managed + str_len(STR("/.runtime/")))) return false;
    }
    FILE *executable = read_file(python, STR("rb"));
    if (!executable) return false;
    fclose(executable);
    return true;
}

int cli_plugin(int argc, char **argv)
{
    path_char exe[PATH_CAP], directory[PATH_CAP], host[PATH_CAP], python[PATH_CAP];
    if (argc < 1 || !full_executable(exe)) return 2;
    const path_char *separator = last_sep(exe);
    if (!separator) return 1;
    size_t length = (size_t)(separator - exe);
    memcpy(directory, exe, length * sizeof(*directory));
    directory[length] = 0;
    if (!join(host, directory, STR("mdeditor-plugin-host.py"))) return 1;
    const path_char *runtime = own_env(STR("MDEDITOR_PLUGIN_PYTHON"));
    if (argc == 2 && strcmp(argv[0], "configure") == 0) {
#ifdef _WIN32
        runtime = from_utf8(argv[1], python, PATH_CAP) ? python : NULL;
#else
        runtime = argv[1];
#endif
    }
    if ((!runtime || !*runtime) && read_python(directory, python)) runtime = python;
#ifdef _WIN32
    if (runtime && *runtime && (runtime[0] == L'\\' || runtime[1] == L':')) {
        wchar_t line[PATH_CAP], arg[PATH_CAP];
        size_t used = 0;
        const wchar_t *initial[] = {runtime, L"-I", L"-B", L"-X", L"utf8", host, L"--exe", exe};
        for (size_t i = 0; i < sizeof(initial) / sizeof(*initial); ++i)
            if (!append_arg(line, &used, initial[i])) goto invalid;
        for (int i = 0; i < argc; ++i)
            if (!from_utf8(argv[i], arg, PATH_CAP) || !append_arg(line, &used, arg)) goto invalid;
        STARTUPINFOW startup = {0};
        startup.cb = sizeof(startup);
        PROCESS_INFORMATION process;
        if (CreateProcessW(runtime, line, NULL, NULL, TRUE, 0, NULL, NULL, &startup, &process)) {
            DWORD code = 1;
            WaitForSingleObject(process.hProcess, INFINITE);
            GetExitCodeProcess(process.hProcess, &code);
            CloseHandle(process.hThread);
            CloseHandle(process.hProcess);
            return (int)code;
        }
    }
#else
    if (!runtime || !*runtime) runtime = "python3";
    else if (runtime[0] != '/') goto invalid;
    char **args = calloc((size_t)argc + 9, sizeof(*args));
    if (!args) return 1;
    const char *initial[] = {runtime, "-I", "-B", "-X", "utf8", host, "--exe", exe};
    for (size_t i = 0; i < sizeof(initial) / sizeof(*initial); ++i) args[i] = (char *)initial[i];
    for (int i = 0; i < argc; ++i) args[i + 8] = argv[i];
    execvp(runtime, args);
    free(args);
#endif
invalid:
    fputs("mdeditor: could not start the plugin host; run `mdeditor plugin configure <absolute-python-path>`\n", stderr);
    return 1;
}
