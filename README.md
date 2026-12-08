# MDEditor

A Markdown editor with a desktop interface for Windows, macOS, and Linux, and a pure C terminal
editor for Linux, macOS, and WSL. Keep notes in ordinary files and folders, edit in place, and export
when you need to share them.

[Download](https://github.com/SilvaNotics/mdeditor/releases) · [User guide](docs/user-guide.md) ·
[Custom themes](docs/themes.md) · [Plugins](docs/plugins.md) · [Build from source](docs/development.md) · [Changelog](CHANGELOG.md)

## What it does

- **Three views:** Live preview formats Markdown as you write, Source shows the markup, and Reading
  displays the rendered document.
- **Markdown tools:** tables, task lists, clickable footnotes, heading folds, syntax highlighting, math, diagrams,
  `==highlight==`, and filtered HTML and document styles.
- **Find and replace:** a theme-aware panel with case, whole-word and regular-expression matching,
  keyboard navigation, and undoable replacements.
- **Files and folders:** tabs, a file tree, an outline, drag and drop, and create, rename, move, and
  delete operations. Notes remain ordinary Markdown files.
- **Saving:** configurable autosave, external-change detection, and session restoration. Drafts and
  edits made while the app starts are preserved.
- **Settings:** search across six categories; adjust body, code, and line-number typography
  separately; choose indentation, wrapping, editing defaults, and interface language.
- **Appearance:** ten built-in palettes and a documented JSON theme format shared by the interface,
  Markdown, code, and diagrams.
- **Import and export:** export PDF, EPUB, and Word; import EPUB locally. PDF and Word import use the
  MinerU online service with your API token.

The interface supports English, Simplified Chinese, Japanese, French, German, and Russian.

## Download and run

Choose an installer or portable archive from [GitHub Releases](https://github.com/SilvaNotics/mdeditor/releases).

| System | Architecture | Installer | Portable |
| --- | --- | --- | --- |
| Windows | x86-64 | Setup `.exe` | `.zip` |
| macOS | Apple Silicon | `.dmg` | `.zip` |
| macOS | Intel | `.dmg` | `.zip` |
| Linux | x86-64 | `.deb` | `.tar.xz` |

- **Windows:** run the installer or extract the portable archive and open `mdeditor-desktop.exe`.
  Microsoft Edge WebView2 is required; the installer can download it when missing.
- **macOS:** drag `MDEditor.app` from the disk image into Applications, or extract the portable
  archive. Builds are unsigned and not notarized; macOS may require approval in **System Settings →
  Privacy & Security**.
- **Linux:** install the `.deb` with `sudo apt install ./<package>.deb`, or extract the portable
  archive and run `mdeditor-desktop`. GTK 3 and WebKitGTK 4.1 are required. Linux packages are built
  on Ubuntu 24.04.

Keep the portable archive's `licenses/` directory and `.mdeditor-portable` marker with the
application. A portable copy creates `.mdeditor/` beside the executable or macOS app bundle on
first launch; extract it to a writable folder. Installed copies normally use `~/.mdeditor/`.
Remove the marker to use home-directory settings instead; existing data is not moved.

## Start writing

Open a Markdown file with **Ctrl/⌘+O**, open a folder with **Ctrl/⌘+Shift+O**, or create a note with
**Ctrl/⌘+N**. Use the mode buttons to switch between Live preview, Source, and Reading.

Single-click a file in the sidebar to preview it; double-click or edit it to keep its tab. Save a
draft with **Ctrl/⌘+S**. Named files autosave after 750 ms by default, and **Settings → Files & saving**
lets you change the delay or use manual saving.

Open **Settings** from the gear button or with **Ctrl/⌘+,**. Choose a theme under **Appearance**, or
adjust code and line-number fonts independently from the document font. The formatting toolbar and context menu
show active formats, including `==highlight==`; clicking an active format removes it.

Use **File → Import** or **File → Export** to convert documents. EPUB import stays on your machine;
**Settings → Import** explains the optional Pandoc converter and links to its installation guide.
PDF and Word import upload the selected file to MinerU after you enable the service in settings.

For a sample of tables, math, diagrams, and formatting, open [examples/preview.md](examples/preview.md).

## Terminal editor

The CLI is compiled separately from source and is not included in desktop release packages.
Build the CLI with CMake, then open a note with `mdeditor notes.md`. It starts in Vim Normal mode:
press `i` to write, `Esc` to return, `:w` to save, and `:q` to quit. **F2** switches Live, Source,
and Reading views; `:help` lists the supported commands. Live displays formatted Markdown around
the source block being edited. `mdeditor view notes.md` opens a read-only document.

The terminal editor supports Unicode, tables, lists, inline formatting, search and substitution,
visual selection, undo/redo, and manual saving with external-change detection. The existing
`mdeditor cat` and HTML `mdeditor render` commands remain available, including on Windows;
`mdeditor render --format terminal notes.md` produces terminal text.

See [CLI usage and Vim keys](docs/user-guide.md#terminal-editor) and
[CLI build instructions](docs/development.md#build-and-use-the-cli).

## Documentation and source

| Path | Contents |
| --- | --- |
| [User guide](docs/user-guide.md) | Tabs, files, shortcuts, saving, Markdown, import/export, and settings |
| [Plugin guide](docs/plugins.md) | Local document plugins for the desktop and CLI |
| [Theme guide](docs/themes.md) | Native JSON theme rules, color roles, and palette credits |
| [Development guide](docs/development.md) | Architecture, dependencies, checks, packaging, and GitHub builds |
| [apps/desktop/themes/](apps/desktop/themes/) | JSON Schema and an example custom theme |
| `src/`, `include/` | C rendering and file I/O library |
| `apps/cli/` | Pure C Vim terminal editor, terminal renderer, and local CMake build |
| `apps/desktop/` | React interface and Tauri native bridge |
| `tests/` | C and CLI tests; frontend and Rust tests live with their code |
| `scripts/` | Portable archive and installer collection |
| [Third-party notices](third_party/README.md) | Licenses included in desktop packages |

## License

[Apache-2.0](LICENSE.md). Desktop packages include third-party notices and dependency licenses;
see [NOTICE.md](NOTICE.md).
