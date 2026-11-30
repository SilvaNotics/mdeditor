# MDEditor

MDEditor is a single-document Markdown editor for Linux, macOS, and Windows. The C17 core and command-line tool build with CMake. The Tauri 2 desktop app uses React, TypeScript, and CodeMirror 6. Its Rust layer connects native dialogs, the preview, and the C library.

The desktop app supports new, open, save, and save as, with undo, redo, and confirmation before leaving an unsaved document. The split preview shows CommonMark-style Markdown, tables, task lists, strikethrough, KaTeX equations, and Mermaid diagrams rendered by Obsidian's Pele. Preview works offline. Try [the example document](examples/preview.md).

## Build the command-line tool

Install a C17 compiler and CMake 3.24 or later. The first configure downloads the pinned MD4C source archive. For an offline build, extract that archive locally and configure with `-DFETCHCONTENT_SOURCE_DIR_MD4C=/absolute/path/to/md4c`.

```sh
cmake -S . -B build/release -DCMAKE_BUILD_TYPE=Release
cmake --build build/release --config Release
ctest --test-dir build/release -C Release --output-on-failure
cmake --install build/release --config Release --prefix build/install
```

The executable is in `build/install/bin` after installation. The optional `default` and `release` CMake presets use Ninja. Run them from a Developer Command Prompt when using MSVC on Windows.

```sh
mdeditor cat notes.md
mdeditor render notes.md > notes.html
```

The core accepts UTF-8 documents up to 16 MiB and limits rendered HTML to 64 MiB. It reads regular files only. `cat` writes the original UTF-8 bytes, including any BOM and line endings. `render` writes an HTML document to standard output. Equations and Mermaid diagram definitions remain source text in CLI output. The HTML export blocks embedded resources. On Windows, use `cmd.exe` or PowerShell 7.4 or later for byte-preserving redirection.

## Run or package the desktop app

Install Node.js 22.12 or later in the 22.x series, or Node.js 24 or later, plus stable Rust, CMake 3.24 or later, and the [Tauri operating-system prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian-based Linux distributions, install the WebKitGTK 4.1 and GTK 3 development libraries using the Tauri instructions. For an offline build with a local MD4C source tree, set `MDEDITOR_MD4C_SOURCE_DIR` to its absolute path before invoking Tauri.

```sh
cd apps/desktop
npm ci
npm test
npm run tauri dev
```

Build the portable release on the target platform with Python 3 available. From `apps/desktop`, run `npm run tauri build -- --no-bundle --ci -- --locked` on Linux and Windows, or `npm run tauri build -- --bundles app --ci -- --locked` on macOS. Then run `python scripts/package.py` from the repository root (`python3` where appropriate). The script writes a `.tar.xz` on Linux and a `.zip` on Windows and macOS to `build/packages/`, with a maximum of 20,000,000 bytes per archive. CI builds and checks Linux x64, Windows x64, and both Apple Silicon and Intel macOS archives.

Extract the archive and launch `mdeditor-desktop` on Linux, `mdeditor-desktop.exe` on Windows, or `MDEditor.app` on macOS. Linux requires GTK 3 and WebKitGTK 4.1 at runtime. Windows requires Microsoft Edge WebView2. CI builds are unsigned.

For native bridge tests, run `npm run build` and then `cargo test --locked --manifest-path src-tauri/Cargo.toml` from `apps/desktop`.

Use `$...$` or `$$...$$` for equations and a fenced `mermaid` block for diagrams. When a Markdown document is saved to disk, the preview resolves relative PNG, JPEG, GIF, and WebP images up to 16 MiB each inside the document's directory. Each preview requests at most 64 images and keeps up to 32 MiB of image file data. Remote images and unavailable files show their alternative text. Save As changes the base directory for images. Links in the embedded preview are shown as text.

The editor preserves an existing UTF-8 BOM and uniform CRLF line endings. New documents and documents with mixed line endings save with LF. Ctrl or Cmd plus S, Shift+S, O, and N map to Save, Save As, Open, and New.

## Performance

CodeMirror retains the document tree between edits. The preview serializes the document after a 200 ms debounce, with at most one active request and one pending request. The C parser runs on a background thread. KaTeX loads when a document contains math. Pele runs in a Web Worker and reuses results for diagram sources unchanged since the previous preview.

Build the optional C benchmark in the same release directory configured above. It times UTF-8 validation, Markdown parsing, and HTML generation for a synthetic mixed Markdown document of about 1 MiB. It reports CPU time per render and throughput.

```sh
cmake --build build/release --config Release --target mdeditor_bench
```

Run `build/release/mdeditor_bench` on a single-config build or `build/release/Release/mdeditor_bench.exe` on a Visual Studio build.

## Layout

| Directory | Responsibility |
| --- | --- |
| `include/`, `src/` | Public C API, UTF-8 file I/O, and Markdown rendering |
| `apps/cli/` | Native command-line interface |
| `apps/desktop/` | React editor, Tauri bridge, and bundling |
| `tests/` | C and CLI tests and the optional core benchmark |
| `third_party/` | License notices for distributed dependencies |

## License

MDEditor is licensed under [Apache-2.0](LICENSE). MD4C and Pele are MIT-licensed. Pele's distribution also includes the ISC notice for the Lucide zoom reset icon. KaTeX code is MIT-licensed and its bundled fonts use the SIL Open Font License 1.1. Desktop bundles include these notices and the collected dependency license files.
