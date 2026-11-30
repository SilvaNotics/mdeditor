# MDEditor

MDEditor is a local Markdown editor for Linux, macOS, and Windows. The C17 core and command-line tool build with CMake. The Tauri 2 desktop app uses React, TypeScript, and CodeMirror 6. Its Rust layer connects native dialogs, the preview, and the C library.

Open a folder in the left sidebar and switch between notes in tabs. Each tab retains its undo history, cursor position, and viewing mode. Use the outline to navigate headings, including nested and Setext headings.

- **Live preview** formats Markdown in place. Move the cursor into formatted content or click a rendered block to edit its Markdown.
- **Source** shows all Markdown syntax. The **Edit** menu includes formatting, undo and redo, and find and replace.
- **Reading** renders a read-only document with tables, task lists, KaTeX equations, and Mermaid diagrams. Preview works offline with [the example document](examples/preview.md).
- **Autosave** writes named files after 750 ms without edits and flushes pending changes before closing. If the file has changed on disk, use **Save As** to keep your edits separately. Give untitled drafts a file path using **File → Save**.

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

Extract the entire archive, including the hidden `.mdeditor-portable` marker, and launch `mdeditor-desktop` on Linux, `mdeditor-desktop.exe` on Windows, or `MDEditor.app` on macOS. Linux requires GTK 3 and WebKitGTK 4.1 at runtime. Windows requires Microsoft Edge WebView2. CI builds are unsigned.

For native bridge tests, run `npm run build` and then `cargo test --locked --manifest-path src-tauri/Cargo.toml` from `apps/desktop`.

Use `$...$` or `$$...$$` for equations and a fenced `mermaid` block for diagrams. When a Markdown document is saved to disk, the preview resolves relative PNG, JPEG, GIF, and WebP images up to 16 MiB each inside the document's directory. Each Reading preview requests at most 64 images and keeps up to 32 MiB of image file data. Remote images and unavailable files show their alternative text. Save As changes the base directory for images. Links in the embedded preview are shown as text.

The editor preserves an existing UTF-8 BOM and uniform CRLF line endings. New documents and documents with mixed line endings save with LF. Use Ctrl/⌘+S to save, Ctrl/⌘+Shift+S to save as, Ctrl/⌘+O to open a file, Ctrl/⌘+Shift+O to open a folder, Ctrl/⌘+N to create a tab, and Ctrl/⌘+W to close it.

## Settings and themes

Open **Settings** from the file sidebar, the **File** menu, or Ctrl/⌘+Comma. Set the interface to English, Simplified Chinese, Japanese, French, German, or Russian. Themes include Daylight, Paper, Midnight, Evergreen, and an option to follow the system.

Settings are shared across folders. The app initializes `~/.mdeditor/settings.json` and `~/.mdeditor/themes/` on first launch. With the `.mdeditor-portable` marker present, it creates `.mdeditor/` beside the executable or macOS app bundle. The portable folder must be writable.

Put a theme in the `themes/` directory shown in Settings and select **Reload themes**. Use either of these formats.

- A JSON file such as `my-theme.json` with a display `name`, an `appearance` of `light` or `dark`, and a `colors` object. Each color is optional and uses `#rrggbb`. Available keys are `background`, `surface`, `panel`, `hover`, `text`, `muted`, `border`, `accent`, `onAccent`, `code`, `selection`, `error`, `errorBackground`, and `warning`.
- An Obsidian theme folder containing its `manifest.json` and `theme.css`. MDEditor reads common variables such as `--background-primary`, `--text-normal`, `--interactive-accent`, `--font-text-theme`, and `--h1-size`. It applies `.theme-light` and `.theme-dark` values according to the system appearance. Theme-specific selectors, plug-in styles, and external CSS or font assets fall outside the import format.

```json
{
  "name": "Ink",
  "appearance": "dark",
  "colors": { "accent": "#9BB6FF", "surface": "#172133", "text": "#E8EDF6" }
}
```

## Performance

CodeMirror retains the document tree between edits. Reading mode serializes the document after a 200 ms debounce, with at most one active request and one pending request. Live preview decorates the Markdown syntax tree and renders rich blocks when visible. The C parser runs on a background thread. KaTeX loads when a document contains math. Pele runs in a Web Worker and reuses results for diagram sources unchanged since the previous preview.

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
