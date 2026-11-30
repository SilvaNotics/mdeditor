cmake_minimum_required(VERSION 3.24)
project(mdeditor VERSION 0.1.0 LANGUAGES C)

include(FetchContent)
include(GNUInstallDirs)
include(CTest)
option(MDEDITOR_BUILD_CLI "Build the mdeditor command-line executable" ON)

# A source-only dependency keeps the CLI and Tauri bridge on a single static library.
FetchContent_Declare(md4c
    URL https://codeload.github.com/mity/md4c/tar.gz/refs/tags/release-0.5.3
    URL_HASH SHA256=353c346f376b87c954a13f3415ede2d51264cc61dc5abcd38ff1d2aa0d059b9e
    SOURCE_SUBDIR unused)
FetchContent_MakeAvailable(md4c)

add_library(mdeditor_core STATIC
    src/core.c src/files.c
    "${md4c_SOURCE_DIR}/src/md4c.c"
    "${md4c_SOURCE_DIR}/src/md4c-html.c"
    "${md4c_SOURCE_DIR}/src/entity.c")
target_compile_features(mdeditor_core PUBLIC c_std_17)
set_target_properties(mdeditor_core PROPERTIES C_EXTENSIONS OFF POSITION_INDEPENDENT_CODE ON)
target_include_directories(mdeditor_core PUBLIC
    "$<BUILD_INTERFACE:${PROJECT_SOURCE_DIR}/include>"
    "$<INSTALL_INTERFACE:${CMAKE_INSTALL_INCLUDEDIR}>"
    PRIVATE "${md4c_SOURCE_DIR}/src")
install(TARGETS mdeditor_core ARCHIVE DESTINATION ${CMAKE_INSTALL_LIBDIR})
install(FILES include/mdeditor.h DESTINATION ${CMAKE_INSTALL_INCLUDEDIR})
install(FILES LICENSE RENAME MDEditor-LICENSE.txt
    DESTINATION ${CMAKE_INSTALL_DATADIR}/mdeditor/licenses)
install(FILES "${md4c_SOURCE_DIR}/LICENSE.md" RENAME MD4C-LICENSE.txt
    DESTINATION ${CMAKE_INSTALL_DATADIR}/mdeditor/licenses)

if(MDEDITOR_BUILD_CLI)
    add_executable(mdeditor apps/cli/main.c)
    target_link_libraries(mdeditor PRIVATE mdeditor_core)
    if(MINGW)
        target_link_options(mdeditor PRIVATE -municode)
    endif()
    install(TARGETS mdeditor RUNTIME DESTINATION ${CMAKE_INSTALL_BINDIR})
endif()

if(BUILD_TESTING)
    add_executable(mdeditor_core_test tests/core.c)
    target_link_libraries(mdeditor_core_test PRIVATE mdeditor_core)
    add_test(NAME core COMMAND mdeditor_core_test)
    if(MDEDITOR_BUILD_CLI)
        add_test(NAME cli COMMAND ${CMAKE_COMMAND} -DCLI=$<TARGET_FILE:mdeditor>
            -P ${PROJECT_SOURCE_DIR}/tests/cli.cmake)
    endif()
endif()

add_executable(mdeditor_bench EXCLUDE_FROM_ALL tests/benchmark.c)
target_link_libraries(mdeditor_bench PRIVATE mdeditor_core)
