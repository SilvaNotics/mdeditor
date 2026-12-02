# MDEditor

MDEditor is a local Markdown editor for Linux, macOS, and Windows. Markdown is parsed once in C
(MD4C), so the desktop preview and the command-line tool always agree on what a document means.

## Download and run

Choose a package for your system from the [GitHub releases](https://github.com/SilvaNotics/mdeditor/releases).

| System | Architecture | Installer | Portable |
| --- | --- | --- | --- |
| Linux | x86-64 | Debian package (`.deb`) | `.tar.xz` |
| macOS | Apple Silicon (`arm64`) | `.dmg` | `.zip` |
| macOS | Intel (`x86_64`) | `.dmg` | `.zip` |
| Windows | x86-64 | NSIS setup (`.exe`) | `.zip` |

- **Linux** — on Ubuntu 24.04 and compatible Debian-based distributions, install the `.deb` with
  `sudo apt install ./<package>.deb`. The portable executable needs GTK 3 and WebKitGTK 4.1.
- **macOS** — open the `.dmg` and drag `MDEditor.app` to Applications. GitHub builds use no Developer
  ID or Apple notarization, so Gatekeeper can require manual approval in **System Settings → Privacy
  & Security**.
- **Windows** — run the setup `.exe` and follow the prompts. MDEditor needs Microsoft Edge WebView2;
  the installer can download it. GitHub builds have no Authenticode signature, so SmartScreen may
  warn.

For a portable build, extract the whole archive into a writable folder and launch it. No extra file is
needed: settings live in your home directory (`~/.mdeditor`). If you want settings beside the
executable instead, create an empty `.mdeditor-portable` file next to it; the folder must be
writable. Launch `mdeditor-desktop` on Linux, `MDEditor.app` on macOS, or `mdeditor-desktop.exe` on
Windows.

## Features

- **Three editing modes.** Live preview formats Markdown in place, Source shows every character, and
  Reading renders a clean, read-only document with tables, task lists, math, and diagrams.
- **Markdown beyond CommonMark.** GitHub-flavoured markup, `==highlight==`, sanitised inline HTML,
  per-note styles, KaTeX math, and diagram blocks.
- **A real workspace.** Open a folder, switch notes in tabs, and create, rename, move, delete, or drag
  entries — including from the system file manager.
- **Unlost work.** Autosave, conflict-aware saving, and session restore that brings back the folder,
  notes, layout, folds, and window size.
- **Export and import.** Write the active note as PDF, EPUB, or Word from the editor's right-click
  menu or **File → Export**, and turn a PDF, Word document, or EPUB back into Markdown with
  **File → Import** (MinerU for PDF and Word, a local converter for EPUB).
- **Native desktop integration.** Open files from the shell or the file manager; a second launch
  focuses the window that is already running.
- **Themes and languages.** Four built-in palettes, JSON and Obsidian themes, and six interface
  languages.
- **One renderer, two front ends.** The same C core powers the desktop preview and `mdeditor`, the
  command-line tool.

## Using the editor

Open a folder from the left sidebar and switch notes in the tab strip. Each tab keeps its own undo
history, cursor position, and viewing mode, and the outline lists every heading in the document.

### Tabs

A single click in the sidebar opens a **preview tab**, drawn in italics. The next single click
replaces it instead of adding another one. Double-clicking the tab or the file, or editing the note,
keeps the tab and turns its label upright; a new note (Ctrl/⌘+N) keeps the tab it opens. Tabs shrink
as more open, stop at a readable minimum, and then scroll inside the strip.

### Editing modes

- **Live preview** formats Markdown in place; move the cursor into formatted content or click a
  rendered block to edit its source.
- **Source** shows every Markdown character. The **Edit** menu has formatting, undo and redo, and
  find and replace.
- **Reading** renders the document read-only with tables, task lists, equations, and diagrams. The
  [example document](examples/preview.md) exercises the renderer offline.

### Files and folders

The sidebar lists the folder's Markdown files and sub-folders. Right-click a row for **New file**,
**New folder**, **Rename**, **Delete**, and **Show in file manager**. The header buttons act on the
branch whose row was last clicked, else the active note's folder, else the root. Names are entered in
place: Enter keeps the name, Escape cancels, and an existing name is refused rather than overwritten.
A file name with no extension gets `.md`. Deleting a folder removes everything inside it after a
confirmation.

Drag a row onto a folder — or onto the empty area below the tree, meaning the top level — to move it.
Files dragged in from the system file manager are copied into the folder under the pointer; only
Markdown files are accepted, and the drop is refused whole if one is not. Dragging a row out of the
window starts the platform's own file drag; a file dragged back into the tree is moved rather than
copied.

Renaming or moving an open note updates its tab in place, and renaming or moving a folder rebases
every open tab underneath it. Deleting a note closes its saved tab and keeps an unsaved one as a
draft, so its text is never lost.

### Outline, folds, and tasks

- **Outline** entries nest by heading level. Each entry carries a triangle that turns as its branch
  opens and closes: clicking an entry with subheadings collapses or expands the branch, clicking a
  leaf entry — or pressing Enter on either — jumps to it, and the panel follows the cursor while you
  edit.
- **Heading folds** sit in the left gutter of Live preview and Source mode: click the arrow to hide a
  section down to the next heading of the same or higher level, leaving `…` behind; click again to
  reveal it. Fenced code keeps its own fold controls.
- **Task checkboxes** can be ticked directly in Live preview and Reading; the change is written back
  to the document as `[x]` or `[ ]`.

### Opening files from outside the editor

Dropping a Markdown file on `mdeditor-desktop.exe`, double-clicking a registered document, choosing
MDEditor in the system's **Open with** menu, or running `mdeditor-desktop notes.md` opens the note in
a permanent tab. The Windows installer and the macOS app register the `.md`, `.markdown`, `.mdown`,
and `.txt` extensions (Linux launchers vary); macOS receives the path as the system open event. The C
core decides which argument is a document, skipping options and requiring an existing regular file
with valid UTF-8.

A second launch goes to the window that is already open: it loads the file in a permanent tab and
brings that window forward instead of starting another process.

### Sessions and autosave

Closing the window or quitting and reopening the editor restores the folder, the open notes and the
active one, the sidebar and outline state (including widths and folder branches), the section folds
of every note, and the window size. This lives in `session.json` beside `settings.json` (or in the
portable `.mdeditor/` folder), never in your settings. Launching with a file restores only the
sidebar and the window.

Named files are written after 750 ms without edits, and pending changes are flushed before a tab
closes. If the file changed on disk, use **Save As** to keep your edits separately; give untitled
drafts a path with **File → Save**.

### Export, import, and the editor menu

Right-click in the editor for **Cut**, **Copy**, **Paste**, **Insert**, **Format**, and **Export**.
Insert offers headings, quotes, lists, task lists, fenced code, dividers, links, images, and tables;
the table entry opens a size grid and a custom-size form. Format appears when text is selected, ticks
the format the selection already has, and applies Markdown-compatible changes (a heading replaces a
list prefix rather than stacking on it). The Windows and macOS native context menus are disabled so
this is the only editor menu.

**File → Export** writes the active tab as PDF, EPUB, or Word. Word and EPUB are built directly from
the note's Markdown; the PDF is printed from the reading view, so it keeps the theme and Chinese
text. Local images are embedded and remote images are skipped, with a count in the notice. Exporting
an unsaved draft is allowed; it is exported under its tab name. Windows prints straight to a chosen
file through WebView2. macOS and Linux build the PDF with the same document renderer, so no print
dialog is needed.

**File → Import** accepts PDF, Word, and EPUB. PDF and Word go through the [MinerU](https://mineru.net)
online API: enter a token from your MinerU account in **Settings → Import**, pick the OCR language
(**Auto** lets the model detect it),
enable it, then pick a file. The upload, polling, and Markdown download are handled by the app;
progress is shown in the document pane, with a **Cancel** button that stops the job at the next poll. EPUB is converted locally and never leaves the machine; when [Pandoc](https://pandoc.org)
is on `PATH` it is used for the conversion (better footnotes, nested tables, and media), and the built-in
converter takes over when Pandoc is missing or fails. The note is created in the
folder selected in the file tree (the focused row's folder, else the active note's folder, else the
top level); with no folder open it becomes a draft tab that you save yourself, and its pictures are
embedded in the draft (up to 24 MB) so they survive until you choose a folder. The token is stored in
plain text in `settings.json`, readable only by your user account on macOS and Linux.

## Keyboard shortcuts

| Action | Shortcut |
| --- | --- |
| New note | Ctrl/⌘+N |
| Open file | Ctrl/⌘+O |
| Open folder | Ctrl/⌘+Shift+O |
| Save | Ctrl/⌘+S |
| Save as | Ctrl/⌘+Shift+S |
| Close tab | Ctrl/⌘+W |
| Settings | Ctrl/⌘+, |
| Undo / redo | Ctrl/⌘+Z / Ctrl/⌘+Shift+Z |
| Find and replace | Ctrl/⌘+F |
| Bold | Ctrl/⌘+B |
| Italic | Ctrl/⌘+I |
| Link | Ctrl/⌘+K |

On macOS, **Quit** is in the application menu or ⌘+Q. Closing the window (the red button or
⌘+Shift+W) saves and hides the app; clicking its Dock icon brings the window back. On Windows and
Linux, closing the window ends the process.

## Markdown support

Rendering matches CommonMark with GitHub extensions: ATX and Setext headings, emphasis and
strikethrough, nested lists, task lists, blockquotes, fenced and indented code, aligned tables,
links, images, and horizontal rules.

- **Emphasis** uses `*` or `_`; `~~strikethrough~~` and `==highlight==` are recognised too.
  Highlighting never reaches inside code spans, links, or raw HTML.
- **HTML** such as `<kbd>`, `<sup>`, `<details>`, and tables passes through Live preview and Reading.
  The desktop preview filters it to an allowlist of elements and attributes, so scripts and embedded
  pages are blocked; CLI HTML export escapes raw HTML instead.
- **Document styles** let a note carry its own presentation. A `<style>` block, or a `style`
  attribute on inline HTML, is filtered to typographic and box properties with plain values and
  scoped to the note. `url(...)`, positioning, `@import`, and `@font-face` are dropped, so a document
  cannot restyle the editor, overlay the window, or fetch resources.
- **Math** uses `$...$` or `$$...$$`; a fenced `mermaid` block renders as a diagram. A `$` followed by
  a digit (`$5`) stays currency.
- **Code fences** with a language get syntax highlighting, a canonical language label, and a copy
  button. Long lines scroll inside the block, and wide tables scroll in their own container, so
  neither widens the page.

## Images and links

When a document is saved to disk, the preview resolves relative PNG, JPEG, GIF, and WebP images up to
16 MiB each inside the document's directory. Absolute paths and `https://` URLs are displayed too;
remote images are loaded by the preview and never by the rest of the app. The format is read from the
file contents, so a screenshot saved with the wrong extension still shows. Each Reading preview
requests at most 64 local images and keeps up to 32 MiB of local image data; markup above 16 MiB is
not displayed and the pane reports the limit. Missing images show their alternative text, and **Save
As** changes the base directory for images.

Links open in the system browser, and only for `http`, `https`, and `mailto`. A rendered link opens on
a single click; in Markdown source, use Ctrl/⌘-click so a plain click can still place the cursor.

The editor preserves an existing UTF-8 BOM and uniform CRLF line endings. New documents and documents
with mixed line endings save with LF.

## Themes

The window frame follows the selected theme. On Windows and Linux the app draws the top bar itself:
the sidebar toggle sits at the left, File and Edit follow, the tabs come next, and the window buttons
close the bar on the right. On macOS the system window buttons and the application menu are used.

Open **Settings** from the sidebar, the **File** menu, or Ctrl/⌘+, to choose the language and theme.
The interface is available in English, Simplified Chinese, Japanese, French, German, and Russian;
themes include Daylight, Paper, Midnight, Evergreen, and an option to follow the system.

Settings are shared across folders: the app initialises `~/.mdeditor/settings.json` and
`~/.mdeditor/themes/` on first launch. If the `.mdeditor-portable` marker is present it creates
`.mdeditor/` beside the executable or app bundle instead, which must be writable.

Put a theme in the theme directory shown in Settings and select **Reload themes**. Two formats are
supported:

- A JSON file such as `my-theme.json` with a display `name`, an `appearance` of `light` or `dark`, and
  a `colors` object. Every color is optional and uses `#rrggbb`. Keys are `background`, `surface`,
  `panel`, `hover`, `text`, `muted`, `border`, `accent`, `onAccent`, `code`, `selection`, `error`,
  `errorBackground`, `warning`, and `series-1` through `series-8`.
- An Obsidian theme folder with `manifest.json` and `theme.css`. MDEditor reads common variables such
  as `--background-primary`, `--text-normal`, `--interactive-accent`, `--font-text-theme`, and
  `--h1-size`, layers them over the Obsidian base palette, and applies `.theme-light`/`.theme-dark`
  values according to the system appearance. Theme-specific selectors, plug-in styles, and external
  CSS or font assets are outside the import format.

## Architecture

| Layer | Language | Responsibility |
| --- | --- | --- |
| `src/`, `include/mdeditor.h` | C17 | UTF-8 validation, bounded document I/O, atomic replacement, Markdown-to-HTML rendering with MD4C |
| `apps/cli/` | C17 | Command-line client for the same library |
| `apps/desktop/src-tauri/` | Rust | Tauri shell, dialogs, document and workspace state, local image access, and the bridge to the C library |
| `apps/desktop/src/` | TypeScript | React interface, CodeMirror editing and Live preview, and the C-rendered Reading preview with math and diagrams |

Markdown parsing happens once, in C. The desktop preview sanitises the resulting HTML and decorates
it; the CLI shares the renderer, so both agree on what a document means. The desktop also keeps the
editor interactive: CodeMirror reuses the document tree between edits, the parser runs on a
background thread, and KaTeX, Highlight.js, and the diagram renderer load only when a document needs
them.

## Build the command-line tool

Install a C17 compiler and CMake 3.24 or later. The first configure downloads the pinned MD4C source
archive; for an offline build, extract it and pass `-DFETCHCONTENT_SOURCE_DIR_MD4C=/absolute/path`.

```sh
cmake -S . -B build/release -DCMAKE_BUILD_TYPE=Release
cmake --build build/release --config Release
ctest --test-dir build/release -C Release --output-on-failure
cmake --install build/release --config Release --prefix build/install
```

The executable lands in `build/install/bin`. The optional `default` and `release` CMake presets use
Ninja; run them from a Developer Command Prompt when using MSVC on Windows.

```sh
mdeditor cat notes.md
mdeditor render notes.md > notes.html
```

The core accepts UTF-8 documents up to 16 MiB and limits rendered HTML to 64 MiB, and it reads
regular files only. `cat` writes the original UTF-8 bytes, including any BOM and line endings;
`render` writes an HTML document to standard output. Equations and diagram definitions stay source
text in CLI output. The HTML export blocks embedded resources.

## Build the desktop app

Install Node.js 22.12–22.x or 24 or later, stable Rust, CMake 3.24 or later, and the
[Tauri operating-system prerequisites](https://v2.tauri.app/start/prerequisites/). On Debian-based
Linux, install the WebKitGTK 4.1 and GTK 3 development libraries following the Tauri instructions.
For an offline build with a local MD4C tree, set `MDEDITOR_MD4C_SOURCE_DIR` to its absolute path.

```sh
cd apps/desktop
npm ci
npm test
npm run tauri dev
```

For the native bridge tests, run `npm run build` and then
`cargo test --release --features custom-protocol --locked --manifest-path src-tauri/Cargo.toml`.

## Package and release

Run the command for the host from `apps/desktop`. Build each macOS architecture on the corresponding
Mac or GitHub runner.

| Host | Command |
| --- | --- |
| Linux | `npm run tauri build -- --bundles deb --ci -- --locked` |
| macOS | `npm run tauri build -- --bundles app,dmg --ci -- --locked` |
| Windows | `npm run tauri build -- --bundles nsis --ci -- --locked` |

From the repository root, `python scripts/package.py --installer` (or `python3`) collects the
installer and creates a portable archive in `build/packages/`. Installers and portable archives are
limited to 20,000,000 bytes each. The Windows installer uses the shared WebView2 runtime and
downloads its bootstrapper when WebView2 is missing.

GitHub Actions tests pull requests and pushes to `main`. Pushes to `main` and manual runs also upload
packages for each architecture. A `vMAJOR.MINOR.PATCH` tag matching the app version publishes all
eight assets to GitHub Releases after all four builds pass. To publish from an existing successful
`main` run, run **Build and release** on `main` with its `release_run_id`; the build commit must match
the version tag.

## Repository layout

| Directory | Responsibility |
| --- | --- |
| `include/`, `src/` | Public C API, UTF-8 file I/O, and Markdown rendering |
| `apps/cli/` | Native command-line interface |
| `apps/desktop/` | React editor, Tauri bridge, and bundling |
| `tests/` | C and CLI tests and the optional core benchmark |
| `third_party/` | Third-party notices; `third_party/licenses/` holds license texts shipped in every bundle |
| `scripts/` | Packaging helper for installers and portable archives |

## License

MDEditor is licensed under [Apache-2.0](LICENSE.md). MD4C and Pele are MIT-licensed; Highlight.js is
BSD-3-Clause; Pele also carries the ISC notice for the Lucide zoom reset icon; KaTeX code is
MIT-licensed and its bundled fonts use the SIL Open Font License 1.1. Desktop bundles include these
notices and the collected dependency license files; see [NOTICE.md](NOTICE.md) and
[`third_party/README.md`](third_party/README.md).
