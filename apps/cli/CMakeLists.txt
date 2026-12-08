cmake_minimum_required(VERSION 3.24)

# The CLI can be configured directly without bootstrapping any desktop tools.
if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
    project(mdeditor_cli LANGUAGES C)
    include(CTest)
    set(MDEDITOR_BUILD_CLI OFF)
    add_subdirectory(../.. core)
    set(MDEDITOR_BUILD_CLI ON)
endif()

include(FetchContent)
include(GNUInstallDirs)
if(UNIX)
    set(cli_tui_default ON)
else()
    set(cli_tui_default OFF)
endif()
option(MDEDITOR_CLI_TUI "Build the POSIX terminal editor and renderer" ${cli_tui_default})

add_executable(mdeditor src/main.c src/plugin.c)
target_include_directories(mdeditor PRIVATE include)
set(plugin_host "${CMAKE_CURRENT_SOURCE_DIR}/../../support/plugins/host.py")
set_property(SOURCE src/plugin.c APPEND PROPERTY OBJECT_DEPENDS "${plugin_host}")
add_custom_command(TARGET mdeditor POST_BUILD COMMAND ${CMAKE_COMMAND} -E copy_if_different
    "${plugin_host}" "$<TARGET_FILE_DIR:mdeditor>/mdeditor-plugin-host.py" VERBATIM)
install(FILES "${plugin_host}" DESTINATION ${CMAKE_INSTALL_BINDIR} RENAME mdeditor-plugin-host.py)
target_link_libraries(mdeditor PRIVATE mdeditor_core)
target_compile_features(mdeditor PRIVATE c_std_17)
set_target_properties(mdeditor PROPERTIES C_STANDARD 17 C_STANDARD_REQUIRED ON
    C_EXTENSIONS ON RUNTIME_OUTPUT_DIRECTORY "${CMAKE_BINARY_DIR}")
if(MSVC)
    target_compile_options(mdeditor PRIVATE /W4)
else()
    target_compile_options(mdeditor PRIVATE -Wall -Wextra -Wpedantic)
endif()
if(MINGW)
    target_link_options(mdeditor PRIVATE -municode)
endif()
install(TARGETS mdeditor RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})

if(MDEDITOR_CLI_TUI)
    if(NOT UNIX)
        message(FATAL_ERROR "MDEDITOR_CLI_TUI requires a POSIX terminal; use -DMDEDITOR_CLI_TUI=OFF on Windows")
    endif()
    # Apple's ncurses already supports wide characters under unsuffixed SDK names.
    # FindCurses' wide-name search otherwise skips its curses.h header.
    if(APPLE)
        set(CURSES_NEED_WIDE FALSE)
    else()
        set(CURSES_NEED_WIDE TRUE)
    endif()
    set(CURSES_NEED_NCURSES TRUE)
    find_package(Curses REQUIRED)

    # Build checked-in C sources directly: no grammar generator, Node or Rust.
    FetchContent_Declare(utf8proc
        URL https://codeload.github.com/JuliaStrings/utf8proc/tar.gz/refs/tags/v2.10.0
        URL_HASH SHA256=6f4f1b639daa6dca9f80bc5db1233e9cbaa31a67790887106160b33ef743f136
        SOURCE_SUBDIR unused)
    FetchContent_Declare(tree_sitter
        URL https://codeload.github.com/tree-sitter/tree-sitter/tar.gz/refs/tags/v0.25.10
        URL_HASH SHA256=ad5040537537012b16ef6e1210a572b927c7cdc2b99d1ee88d44a7dcdc3ff44c
        SOURCE_SUBDIR unused)
    FetchContent_Declare(tree_sitter_markdown
        URL https://codeload.github.com/tree-sitter-grammars/tree-sitter-markdown/tar.gz/refs/tags/v0.5.3
        URL_HASH SHA256=df845b1ab7c7c163ec57d7fa17170c92b04be199bddab02523636efec5224ab6
        SOURCE_SUBDIR unused)
    FetchContent_MakeAvailable(utf8proc tree_sitter tree_sitter_markdown)

    add_library(mdeditor_cli_utf8proc STATIC "${utf8proc_SOURCE_DIR}/utf8proc.c")
    target_include_directories(mdeditor_cli_utf8proc PUBLIC "${utf8proc_SOURCE_DIR}")
    target_compile_definitions(mdeditor_cli_utf8proc PUBLIC UTF8PROC_STATIC)

    add_library(mdeditor_cli_tree_sitter STATIC "${tree_sitter_SOURCE_DIR}/lib/src/lib.c")
    target_include_directories(mdeditor_cli_tree_sitter PUBLIC "${tree_sitter_SOURCE_DIR}/lib/include"
        PRIVATE "${tree_sitter_SOURCE_DIR}/lib/src")
    target_compile_definitions(mdeditor_cli_tree_sitter PRIVATE _POSIX_C_SOURCE=200112L _DEFAULT_SOURCE _DARWIN_C_SOURCE)

    add_library(mdeditor_cli_markdown STATIC
        "${tree_sitter_markdown_SOURCE_DIR}/tree-sitter-markdown/src/parser.c"
        "${tree_sitter_markdown_SOURCE_DIR}/tree-sitter-markdown/src/scanner.c"
        "${tree_sitter_markdown_SOURCE_DIR}/tree-sitter-markdown-inline/src/parser.c"
        "${tree_sitter_markdown_SOURCE_DIR}/tree-sitter-markdown-inline/src/scanner.c")
    target_include_directories(mdeditor_cli_markdown PRIVATE
        "${tree_sitter_markdown_SOURCE_DIR}/tree-sitter-markdown/src"
        "${tree_sitter_markdown_SOURCE_DIR}/tree-sitter-markdown-inline/src")

    add_library(mdeditor_cli_engine STATIC src/buffer.c src/vim.c src/layout.c)
    target_include_directories(mdeditor_cli_engine PUBLIC include)
    target_compile_features(mdeditor_cli_engine PUBLIC c_std_17)
    set_target_properties(mdeditor_cli_engine PROPERTIES C_STANDARD 17 C_STANDARD_REQUIRED ON C_EXTENSIONS ON)
    target_compile_options(mdeditor_cli_engine PRIVATE -Wall -Wextra -Wpedantic)
    target_link_libraries(mdeditor_cli_engine PUBLIC mdeditor_core mdeditor_cli_tree_sitter
        mdeditor_cli_markdown mdeditor_cli_utf8proc)

    target_sources(mdeditor PRIVATE src/app.c)
    target_compile_definitions(mdeditor PRIVATE MDEDITOR_CLI_TUI=1 _XOPEN_SOURCE_EXTENDED=1)
    target_include_directories(mdeditor PRIVATE ${CURSES_INCLUDE_DIRS})
    target_link_libraries(mdeditor PRIVATE mdeditor_cli_engine ${CURSES_LIBRARIES})

    foreach(license IN ITEMS "utf8proc;${utf8proc_SOURCE_DIR}/LICENSE.md"
            "Tree-sitter;${tree_sitter_SOURCE_DIR}/LICENSE"
            "Tree-sitter-Unicode;${tree_sitter_SOURCE_DIR}/lib/src/unicode/LICENSE"
            "Tree-sitter-Markdown;${tree_sitter_markdown_SOURCE_DIR}/LICENSE")
        list(GET license 0 name)
        list(GET license 1 path)
        install(FILES "${path}" RENAME "${name}-LICENSE.txt"
            DESTINATION ${CMAKE_INSTALL_DATADIR}/mdeditor/licenses)
    endforeach()

    if(BUILD_TESTING)
        foreach(suite IN ITEMS editor layout)
            add_executable(mdeditor_cli_${suite}_test tests/${suite}_test.c)
            target_link_libraries(mdeditor_cli_${suite}_test PRIVATE mdeditor_cli_engine)
            target_compile_options(mdeditor_cli_${suite}_test PRIVATE -Wall -Wextra -Wpedantic)
            add_test(NAME cli_${suite} COMMAND mdeditor_cli_${suite}_test)
        endforeach()
        find_package(Python3 COMPONENTS Interpreter QUIET)
        if(Python3_Interpreter_FOUND)
            add_test(NAME cli_pty COMMAND ${Python3_EXECUTABLE}
                ${CMAKE_CURRENT_SOURCE_DIR}/tests/pty_test.py $<TARGET_FILE:mdeditor>)
            set_tests_properties(cli_pty PROPERTIES TIMEOUT 60)
        endif()
    endif()
endif()

if(BUILD_TESTING)
    add_test(NAME cli_commands COMMAND ${CMAKE_COMMAND} -DCLI=$<TARGET_FILE:mdeditor>
        -DTUI=${MDEDITOR_CLI_TUI} -P ${CMAKE_CURRENT_SOURCE_DIR}/tests/commands.cmake)
    if(CMAKE_SOURCE_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR)
        add_test(NAME cli COMMAND ${CMAKE_COMMAND} -DCLI=$<TARGET_FILE:mdeditor>
            -P ${CMAKE_CURRENT_SOURCE_DIR}/../../tests/cli.cmake)
    endif()
endif()
