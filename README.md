# MDEditor

MDEditor is a local Markdown editor for Linux, macOS, and Windows.

## Download and run

Choose a package for your system from the [GitHub releases](https://github.com/SilvaNotics/mdeditor/releases).

| System | Architecture | Installer | Portable |
| --- | --- | --- | --- |
| Linux | x86-64 | Debian package (`.deb`) | `.tar.xz` |
| macOS | Apple Silicon (`arm64`) | `.dmg` | `.zip` |
| macOS | Intel (`x86_64`) | `.dmg` | `.zip` |
| Windows | x86-64 | NSIS setup (`.exe`) | `.zip` |

- On Ubuntu 24.04 and compatible Debian-based distributions, install the `.deb` with `sudo apt install ./<package>.deb`. The portable executable needs GTK 3 and WebKitGTK 4.1.
- On macOS, open the `.dmg` and drag `MDEditor.app` to Applications. GitHub builds use no Developer ID or Apple notarization, so Gatekeeper can require manual approval in **System Settings → Privacy & Security**.
- On Windows, run the setup `.exe` and follow the prompts. MDEditor requires Microsoft Edge WebView2. The installer can download it when needed. GitHub builds have no Authenticode signature, so Windows may show a SmartScreen warning.

For a portable build, extract the whole archive into a writable folder, including the hidden `.mdeditor-portable` file. Launch `mdeditor-desktop` on Linux, `MDEditor.app` on macOS, or `mdeditor-desktop.exe` on Windows. Leave the marker beside the app to keep its settings in that folder.

## Use the editor

Open a folder in the left sidebar and switch between notes in tabs. Each tab retains its undo history, cursor position, and viewing mode. The outline lists every heading in the document.

- **Tabs** open a clicked note into a preview tab, drawn in italics. The next single click replaces that tab instead of adding another one; double-click the tab, or the file in the sidebar, to keep it, and editing the note keeps it as well. A new note keeps the tab it opens beside. Tabs shorten as more open and scroll once they reach their minimum width.

- **Live preview** formats Markdown in place. Move the cursor into formatted content or click a rendered block to edit its Markdown.
- **Source** shows all Markdown syntax. The **Edit** menu includes formatting, undo and redo, and find and replace.
- **Reading** renders a read-only document with tables, task lists, KaTeX equations, and diagrams. Preview works offline with [the example document](examples/preview.md).
- **Headings** carry a fold arrow in the left margin: click it to hide a section and show `…` instead, click again to reveal it. The whole section moves, including its subsections.
- **Outline** entries carry a triangle that turns as branches open and close; clicking an entry collapses or expands its branch, and double-clicking an entry jumps to that heading. The panel follows the cursor as you move through the document.
- **Open with** hands the usual Markdown file to the editor: dragging it onto `mdeditor-desktop.exe`, choosing MDEditor in the system's "Open with" menu, or `mdeditor-desktop notes.md` on Linux and macOS opens the note in a permanent tab. The application reads the path from its command line on Windows and Linux, and from the system open event on macOS. A second launch hands its file to the running window and brings it forward instead of opening another one.
- **Autosave** writes named files after 750 ms without edits and flushes pending changes before closing. If the file has changed on disk, use **Save As** to keep your edits separately. Give untitled drafts a file path using **File → Save**.

## Architecture

| Layer | Language | Responsibility |
| --- | --- | --- |
| `src/` and `include/mdeditor.h` | C17 | UTF-8 validation, bounded document I/O, atomic file replacement, and Markdown-to-HTML rendering with MD4C |
| `apps/cli/` | C17 | Native command-line client for the same library |
| `apps/desktop/src-tauri/` | Rust | Tauri shell, dialogs, document and workspace state, local image access, and a bridge to the statically linked C library |
| `apps/desktop/src/` | TypeScript | React interface, CodeMirror editing and live preview, and display of the C-rendered Reading preview with math and diagrams |

Markdown parsing happens once, in C. The desktop preview sanitises the resulting HTML and decorates
it; the renderer is shared with the command-line tool, so both always agree on what a document means.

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

The core accepts UTF-8 documents up to 16 MiB and limits rendered HTML to 64 MiB. It reads regular files only. `cat` writes the original UTF-8 bytes, including any BOM and line endings. `render` writes an HTML document to standard output. Equations and diagram definitions remain source text in CLI output. The HTML export blocks embedded resources. On Windows, use `cmd.exe` or PowerShell 7.4 or later for byte-preserving redirection.

## Build and run the desktop app

Install Node.js 22.12 or later in the 22.x series, or Node.js 24 or later, plus stable Rust, CMake 3.24 or later, and the [Tauri operating-system prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian-based Linux distributions, install the WebKitGTK 4.1 and GTK 3 development libraries using the Tauri instructions. For an offline build with a local MD4C source tree, set `MDEDITOR_MD4C_SOURCE_DIR` to its absolute path before invoking Tauri.

```sh
cd apps/desktop
npm ci
npm test
npm run tauri dev
```

For native bridge tests, run `npm run build` and `cargo test --release --features custom-protocol --locked --manifest-path src-tauri/Cargo.toml` from `apps/desktop`.

## Package the desktop app

Run the command for your host from `apps/desktop`. Build each macOS architecture on the corresponding Mac or GitHub runner.

| Host | Command |
| --- | --- |
| Linux | `npm run tauri build -- --bundles deb --ci -- --locked` |
| macOS | `npm run tauri build -- --bundles app,dmg --ci -- --locked` |
| Windows | `npm run tauri build -- --bundles nsis --ci -- --locked` |

From the repository root, run `python scripts/package.py --installer` with Python 3 to collect the installer and create a portable archive in `build/packages/`. Use `python3` if that is the Python 3 command on your system. Installers and portable archives are each limited to 20,000,000 bytes. The Windows installer uses the shared WebView2 runtime. If WebView2 is missing, setup downloads its bootstrapper.

GitHub Actions runs tests on pull requests and pushes to `main`. Pushes to `main` and manual runs on `main` also upload both packages for each architecture to the workflow run. A `vMAJOR.MINOR.PATCH` tag matching the app version publishes all eight assets to GitHub Releases after all four builds pass. A successful push build on `main` also publishes if its commit has the matching version tag. To publish from an existing successful `main` push build, run **Build and release** on `main` with its `release_run_id`. The build commit must match the version tag.

## Markdown support

Rendering matches CommonMark with GitHub extensions: headings (ATX and Setext), emphasis and
strikethrough, nested lists, task lists, blockquotes, fenced and indented code, aligned tables,
links, images, and horizontal rules.

- **Emphasis** uses `*` or `_`; `~~strikethrough~~` and `==highlight==` are recognised as well.
  Highlighting never reaches inside code spans, links, or raw HTML.
- **HTML** such as `<kbd>`, `<sup>`, `<details>`, and tables passes through Live preview and Reading.
  The C core recognises HTML in the source, and the desktop preview filters the result to an
  allowlist of elements and attributes. Scripts and embedded pages are blocked, and CLI HTML export
  escapes raw HTML instead.
- **Document styles** let a note carry its own presentation. A `<style>` block, or a `style`
  attribute on inline HTML, is filtered to typographic and box properties with plain values and
  scoped to the note itself; `url(...)`, positioning, `@import`, and `@font-face` are dropped, so a
  document cannot restyle the editor, overlay the window, or fetch resources.
- **Math** uses `$...$` or `$$...$$`; a fenced `mermaid` block renders as a diagram. A `$` followed by
  a digit (`$5`) stays currency.
- **Code fences** labelled with a language (`c`, `cpp`, `python`, `rust`, …, 27 in total) get syntax
  highlighting in Live preview and Reading, a canonical language label in the top-right corner, and
  a copy button. Long lines scroll inside the block instead of wrapping, and wide tables scroll
  inside their own container, so neither can widen the page.
- **Tasks** can be ticked directly in Live preview and Reading; the checkbox writes `[x]` or `[ ]`
  back into the document.

## Images, links, and files

When a Markdown document is saved to disk, the preview resolves relative PNG, JPEG, GIF, and WebP
images up to 16 MiB each inside the document's directory. Images that reference an absolute path,
such as `C:\Pictures\plot.png` or `/home/me/plot.png`, or an `https://` URL are displayed as well;
remote files are loaded by the preview and are never fetched by the rest of the app. The image format
is read from the file contents, so a screenshot saved with the wrong extension still shows. Each
Reading preview requests at most 64 local images and keeps up to 32 MiB of local image data. Rendered
markup above 16 MiB is not displayed; the Reading pane reports the limit instead. Missing images show
their alternative text. Save As changes the base directory for images.

Links open in the system browser and only for `http`, `https`, and `mailto`. A rendered link opens on
a single click; markdown source shows links inline (`Ctrl`/`⌘`-click there) so a plain click can
still place the cursor inside them.

The editor preserves an existing UTF-8 BOM and uniform CRLF line endings. New documents and documents
with mixed line endings save with LF. Use Ctrl/⌘+S to save, Ctrl/⌘+Shift+S to save as, Ctrl/⌘+O to
open a file, Ctrl/⌘+Shift+O to open a folder, Ctrl/⌘+N to create a tab, and Ctrl/⌘+W to close it.

## Window, performance, and themes

The window frame follows the selected theme. The top bar spans the whole window: the sidebar toggle
sits in the top-left corner, File and Edit follow it, the open tabs come next, and the window buttons
close the bar on the right; the right pane aligns the outline with the tabs, the window edges stay
draggable, and the status bar spans the bottom. On Windows and Linux the app draws that bar itself.
The window opens already painted: it starts hidden, the palette from the last run is restored before
React mounts, and a static stylesheet covers the frame while the bundle loads. On macOS the system
window buttons stay in place, File, Edit, and Window live in the menu bar at the top of the screen,
and the layout leaves room for the traffic lights.

CodeMirror retains the document tree between edits. Reading mode renders on entry, with at most one
active request and one pending request. Live preview decorates the Markdown syntax tree and renders
rich blocks when visible. The C parser runs on a background thread. KaTeX loads when a document
contains math and ships only WOFF2 fonts. Highlight.js loads on demand for labelled code fences. Pele
runs in a Web Worker and reuses results for diagram sources unchanged since the previous preview.
Diagrams carry the current theme colors, so they stay readable on every palette.

Open **Settings** from the file sidebar, the **File** menu, or Ctrl/⌘+Comma. Set the interface to
English, Simplified Chinese, Japanese, French, German, or Russian. Themes include Daylight, Paper,
Midnight, Evergreen, and an option to follow the system.

Settings are shared across folders. The app initializes `~/.mdeditor/settings.json` and
`~/.mdeditor/themes/` on first launch. With the `.mdeditor-portable` marker present, it creates
`.mdeditor/` beside the executable or macOS app bundle. The portable folder must be writable.

Put a theme in the `themes/` directory shown in Settings and select **Reload themes**. Use either of
these formats.

- A JSON file such as `my-theme.json` with a display `name`, an `appearance` of `light` or `dark`, and
  a `colors` object. Each color is optional and uses `#rrggbb`. Available keys are `background`,
  `surface`, `panel`, `hover`, `text`, `muted`, `border`, `accent`, `onAccent`, `code`, `selection`,
  `error`, `errorBackground`, `warning`, and `series-1` through `series-8` for chart and pie colors.
- An Obsidian theme folder containing its `manifest.json` and `theme.css`. MDEditor reads common
  variables such as `--background-primary`, `--text-normal`, `--interactive-accent`,
  `--font-text-theme`, and `--h1-size`, layers them over the Obsidian base palette, and applies
  `.theme-light` and `.theme-dark` values according to the system appearance. Theme-specific
  selectors, plug-in styles, and external CSS or font assets fall outside the import format.

```json
{
  "name": "Ink",
  "appearance": "dark",
  "colors": { "accent": "#9BB6FF", "surface": "#172133", "text": "#E8EDF6" }
}
```

## Performance benchmark

Build the optional C benchmark in the same release directory configured above. It times UTF-8
validation, Markdown parsing, and HTML generation for a synthetic mixed Markdown document of about
1 MiB. It reports CPU time per render and throughput.

```sh
cmake --build build/release --config Release --target mdeditor_bench
```

Run `build/release/mdeditor_bench` on a single-config build or `build/release/Release/mdeditor_bench.exe` on a Visual Studio build.

## Repository layout

| Directory | Responsibility |
| --- | --- |
| `include/`, `src/` | Public C API, UTF-8 file I/O, and Markdown rendering |
| `apps/cli/` | Native command-line interface |
| `apps/desktop/` | React editor, Tauri bridge, and bundling |
| `tests/` | C and CLI tests and the optional core benchmark |
| `third_party/` | Third-party notices; `third_party/licenses/` holds the license texts shipped in every bundle |
| `scripts/` | Packaging helper for installers and portable archives |

## License

MDEditor is licensed under [Apache-2.0](LICENSE.md). MD4C and Pele are MIT-licensed. Highlight.js is
BSD-3-Clause licensed. Pele's distribution also includes the ISC notice for the Lucide zoom reset
icon. KaTeX code is MIT-licensed and its bundled fonts use the SIL Open Font License 1.1. Desktop
bundles include these notices and the collected dependency license files; see
[`third_party/README.md`](third_party/README.md).
