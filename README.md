# MDEditor

MDEditor is a local Markdown editor for Linux, macOS, and Windows. Markdown is parsed once in C
(MD4C), so the desktop preview and the command-line tool always agree on what a document means; the
desktop app adds a sanitised preview with math, diagrams, and a themeable CodeMirror editor.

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

For a portable build, extract the whole archive into a writable folder, including the hidden
`.mdeditor-portable` marker. Launch `mdeditor-desktop` on Linux, `MDEditor.app` on macOS, or
`mdeditor-desktop.exe` on Windows. Keep the marker beside the app to store settings in that folder.

## Using the editor

Open a folder from the left sidebar and switch notes in the tab strip. Each tab keeps its own undo
history, cursor position, and viewing mode, and the outline lists every heading in the document.

### Tabs

A single click in the sidebar opens a **preview tab**, drawn in italics. The next single click
replaces that tab instead of adding another one. Double-click the tab, double-click the file, or edit
the note to keep the tab and turn its label upright; a new note (Ctrl/⌘+N) keeps the tab it opens
beside. Tabs shrink as more open, stop at a readable minimum, and then scroll inside the strip.

### Editing modes

- **Live preview** formats Markdown in place; move the cursor into formatted content or click a
  rendered block to edit its Markdown.
- **Source** shows all Markdown syntax; the **Edit** menu includes formatting, undo and redo, and
  find and replace.
- **Reading** renders a read-only document with tables, task lists, KaTeX equations, and diagrams.
  The [example document](examples/preview.md) exercises the renderer offline.

### File tree

The sidebar lists the folder's Markdown files and its sub-folders. Right-click any row for its
actions: **New file**, **New folder**, **Rename**, **Delete**, and **Show in file manager**. The
**New folder** and **New file** buttons in the sidebar header act on the selected branch — the row
you last clicked — or on the folder of the note you are editing. A new entry is named in place: Enter
keeps it, Escape cancels, and a name already in use is refused rather than overwritten. Deleting a
folder removes everything inside it after a confirmation.

Rows can be dragged onto a folder — or onto the empty area below the tree, meaning the top level —
to move them. Files dragged in from the system file manager are copied into the folder under the
pointer; only Markdown files are accepted, and the drop is refused whole if one is not. Dragging a
row out of the window starts the platform's own file drag, so the note can be copied to the desktop
or to another application on Windows, macOS, and Linux; a file dragged back into the tree is moved
rather than copied.

Renaming or moving a note that is open updates its tab in place. Deleting one closes a saved tab, and
keeps an unsaved one as a draft so its text is never lost.

### Outline and headings
- **Outline** entries nest by heading level. Each entry carries a triangle that turns as its branch
  opens and closes: clicking an entry with subheadings collapses or expands the branch, clicking a
  leaf entry — or pressing Enter on either — jumps to it, double-clicking always jumps, and the
  panel follows the cursor while you edit.
- **Heading folds** sit in the left gutter of Live preview and Source mode: click the arrow to hide a
  section down to the next heading of the same or higher level, leaving `…` behind; click again to
  reveal it. Fenced code keeps its own fold controls.

### Tasks

Task checkboxes can be ticked directly in Live preview and Reading; the change is written back to
the document as `[x]` or `[ ]`. Task text lines up with ordinary list text in Reading mode, and Live
preview shows the checkbox without the list mark.

### Opening files from outside the editor

Dropping a Markdown file on `mdeditor-desktop.exe`, choosing MDEditor in the system's **Open with**
menu, or running `mdeditor-desktop notes.md` opens the note in a permanent tab. Windows and Linux read
the path from the command line; macOS receives it as the system open event. The C core decides which
argument is a document (skipping options, requiring an existing regular file with valid UTF-8).

A second launch goes to the window that is already open: it loads the file in a permanent tab and
brings that window forward instead of starting another process.

### Resuming a session

Closing the window and opening the editor again brings back the folder, the open notes and the active
one, the sidebar and outline state (including their widths and folder branches), the section folds of
every note, and the window size. This is kept in `session.json` in the same application directory as
`settings.json` (or the portable `.mdeditor/` folder), never in your settings. Launching with a file
— by argument, drop, or "Open with" — opens that file and restores only the sidebar and the window.

### Saving and autosave

Named files are written after 750 ms without edits, and pending changes are flushed before a tab
closes. If the file changed on disk, use **Save As** to keep your edits separately. Give untitled
drafts a path with **File → Save**.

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

**Quit** is in the macOS application menu. On Windows and Linux, close the window.

## Markdown support

Rendering matches CommonMark with GitHub extensions: headings (ATX and Setext), emphasis and
strikethrough, nested lists, task lists, blockquotes, fenced and indented code, aligned tables, links,
images, and horizontal rules.

- **Emphasis** uses `*` or `_`; `~~strikethrough~~` and `==highlight==` are recognised as well.
  Highlighting never reaches inside code spans, links, or raw HTML.
- **HTML** such as `<kbd>`, `<sup>`, `<details>`, and tables passes through Live preview and Reading.
  The C core recognises HTML in the source, and the desktop preview filters the result to an allowlist
  of elements and attributes. Scripts and embedded pages are blocked, and CLI HTML export escapes raw
  HTML instead.
- **Document styles** let a note carry its own presentation. A `<style>` block, or a `style` attribute
  on inline HTML, is filtered to typographic and box properties with plain values and scoped to the
  note itself; `url(...)`, positioning, `@import`, and `@font-face` are dropped, so a document cannot
  restyle the editor, overlay the window, or fetch resources.
- **Math** uses `$...$` or `$$...$$`; a fenced `mermaid` block renders as a diagram. A `$` followed by
  a digit (`$5`) stays currency.
- **Code fences** labelled with a language get syntax highlighting in Live preview and Reading, a
  canonical language label, and a copy button. Long lines scroll inside the block; wide tables scroll
  inside their own container, so neither can widen the page.

## Images, links, and files

When a Markdown document is saved to disk, the preview resolves relative PNG, JPEG, GIF, and WebP
images up to 16 MiB each inside the document's directory. Absolute paths such as `C:\Pictures\plot.png`
or `/home/me/plot.png`, and `https://` URLs, are displayed too; remote images are loaded by the
preview and never by the rest of the app. The format is read from the file contents, so a screenshot
saved with the wrong extension still shows. Each Reading preview requests at most 64 local images and
keeps up to 32 MiB of local image data; markup above 16 MiB is not displayed and the pane reports the
limit. Missing images show their alternative text. Save As changes the base directory for images.

Links open in the system browser, and only for `http`, `https`, and `mailto`. A rendered link opens on
a single click; in Markdown source, use Ctrl/⌘-click so a plain click can still place the cursor
inside the link.

The editor preserves an existing UTF-8 BOM and uniform CRLF line endings. New documents and documents
with mixed line endings save with LF.

## Interface and themes

The window frame follows the selected theme. On Windows and Linux the app draws the top bar itself:
the sidebar toggle sits at the left, File and Edit follow, the tabs come next, and the window buttons
close the bar on the right. The window opens already painted: it starts hidden, the last palette is
restored before React mounts, and a static stylesheet covers the frame while the bundle loads. On
macOS the system window buttons and the application menu stay in place.

CodeMirror keeps the document tree between edits; Reading mode renders on entry with one active and
one pending request; Live preview decorates the syntax tree and renders rich blocks when visible. The
C parser runs on a background thread. KaTeX loads only when a document contains math and ships WOFF2
fonts; Highlight.js loads on demand; Pele runs in a Web Worker and reuses unchanged diagrams.

Open **Settings** from the sidebar, the **File** menu, or Ctrl/⌘+,. The interface is available in
English, Simplified Chinese, Japanese, French, German, and Russian; themes include Daylight, Paper,
Midnight, Evergreen, and an option to follow the system.

Settings are shared across folders: the app initialises `~/.mdeditor/settings.json` and
`~/.mdeditor/themes/` on first launch. With the `.mdeditor-portable` marker present it creates
`.mdeditor/` beside the executable or app bundle, which must be writable.

Put a theme in the theme directory shown in Settings and select **Reload themes**. Two formats are
supported:

- A JSON file such as `my-theme.json` with a display `name`, an `appearance` of `light` or `dark`, and
  a `colors` object. Each color is optional and uses `#rrggbb`. Keys are `background`, `surface`,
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
it; the CLI shares the renderer, so both agree on what a document means.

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

The core accepts UTF-8 documents up to 16 MiB and limits rendered HTML to 64 MiB, and it reads regular
files only. `cat` writes the original UTF-8 bytes, including any BOM and line endings; `render` writes
an HTML document to standard output. Equations and diagram definitions stay source text in CLI output.
The HTML export blocks embedded resources.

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

From the repository root, `python scripts/package.py --installer` (or `python3`) collects the installer
and creates a portable archive in `build/packages/`. Installers and portable archives are limited to
20,000,000 bytes each. The Windows installer uses the shared WebView2 runtime and downloads its
bootstrapper when WebView2 is missing.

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
