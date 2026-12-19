# User guide

[Project overview](../README.md) · [Custom themes](themes.md)

Open a folder from the left sidebar and switch notes in the tab strip. Each tab keeps its own undo
history, cursor position, and viewing mode, and the outline lists every heading in the document.

## Tabs

A single click in the sidebar opens a **preview tab**, drawn in italics. The next single click
replaces it instead of adding another one. Double-clicking the tab or the file, or editing the note,
keeps the tab and turns its label upright; a new note (Ctrl/⌘+N) keeps the tab it opens. Tabs shrink
as more open, stop at a readable minimum, and then scroll inside the strip.

## Editing modes

- **Live preview** formats Markdown in place; move the cursor into formatted content or click a
  rendered block to edit its source.
- **Source** shows every Markdown character. The **Edit** menu has formatting, undo and redo, and
  find and replace.
- **Reading** displays the rendered document with tables, task lists, equations, and diagrams. Task checkboxes remain interactive. The
  [example document](../examples/preview.md) exercises the renderer offline.

In Reading, first-level list text aligns with paragraphs; nested lists retain their indentation.
Highlights can contain other formatting, such as `==**bold**==` and `==*italic*==`, in both
Live preview and Reading.

## Find and replace

Press **Ctrl/⌘+F** in Live preview or Source to open the panel. Type a query, then use **Enter**
and **Shift+Enter** (or the up/down arrow buttons) to move between matches. **Aa** toggles case sensitivity,
`.*` enables regular expressions, and the underlined **ab** matches whole words. Hover over a
control for its localized label; active options use the theme's accent color.

Enter replacement text in the second row and choose **Replace** or **Replace all**. Enter in that
field replaces the current match; **Ctrl/⌘+Z** in the editor undoes replacements. **Select all**
selects all matches. Press **Esc** or the close button to return to writing. The panel follows the
current theme and wraps its controls when the editor pane is narrow.

## Footnotes

Footnotes use `[^label]` in the text and `[^label]: Note text` on a separate line. Live preview and
Reading display numbered superscript references and smaller, left-aligned endnotes with bracketed
numbers such as `[1]`. Click a reference to jump to its note; Tab and Enter also activate the link.
In Live preview, click the note text to edit its Markdown definition; moving the
caret back to the document restores the rendered footnote list.

The readable-width setting controls the text itself, excluding side padding. When the editor pane
is at least 1000 px wide, Live preview and Reading allow another 160 px of text width.

## Files and folders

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

## Outline, folds, and tasks

- **Outline** entries nest by heading level. Each entry carries a triangle that turns as its branch
  opens and closes: clicking an entry with subheadings collapses or expands the branch, clicking a
  leaf entry — or pressing Enter on either — jumps to it, and the panel follows the cursor while you
  edit.
- **Heading folds** sit in the left gutter of Live preview and Source mode: click the arrow to hide a
  section down to the next heading of the same or higher level, leaving `…` behind; click again to
  reveal it. Fenced code keeps its own fold controls.
- **Task checkboxes** can be ticked directly in Live preview and Reading; the change is written back
  to the document as `[x]` or `[ ]`.

## Opening files from outside the editor

Dropping a Markdown file on `mdeditor-desktop.exe`, double-clicking a registered document, choosing
MDEditor in the system's **Open with** menu, or running `mdeditor-desktop notes.md` opens the note in
a permanent tab. The Windows installer and the macOS app register the `.md`, `.markdown`, `.mdown`,
and `.txt` extensions (Linux launchers vary); macOS receives the path as the system open event.

A second launch goes to the window that is already open: it loads the file in a permanent tab and
brings that window forward instead of starting another process.

## Sessions and autosave

Closing the window or quitting and reopening the editor restores the folder, the open notes and the
active one, the sidebar and outline state (including widths and folder branches), the section folds
of every note, and the window size. This lives in `session.json` beside `settings.json` (or in the
portable `.mdeditor/` folder), never in your settings. Launching with a file restores only the
sidebar and the window.

If you start writing or open a file while startup restoration is still running, the new work stays
open and active; remembered notes are added alongside it without duplicate tabs.

Named files are written after 750 ms without edits by default (configurable in Settings → Files & saving). With autosave enabled, pending changes are flushed before a tab closes; with it disabled, closing a dirty tab asks what to do. If the file changed on disk, use **Save As** to keep your edits separately; give untitled
drafts a path with **File → Save**.

Choosing **Save** before closing also writes changes made while the save was pending, so toggling
a Reading task during a slow save does not discard that change.

## Export, import, and the editor menu

Right-click in the editor for **Cut**, **Copy**, **Paste**, **Insert**, **Format**, and **Export**.
Insert offers headings, quotes, lists, task lists, fenced code, dividers, links, images, and tables;
the table entry opens a size grid and a custom-size form. Format appears when text is selected, ticks
the format the selection already has, and applies Markdown-compatible changes (a heading replaces a
list prefix rather than stacking on it). The Windows and macOS native context menus are disabled so
this is the only editor menu.

**File → Export** writes the active tab as PDF, EPUB, or Word, including an unsaved draft. Word and
EPUB are built from the note's Markdown. On Windows, PDF uses the rendered reading view through
WebView2. macOS and Linux use the native document renderer; PDF styling can differ from the editor.
Both PDF paths save directly to a chosen file. Word and EPUB embed local images and report skipped
remote or missing images in the completion notice. Local image paths can be relative to the note or
absolute, including Windows paths and names containing spaces or non-ASCII characters.

**File → Import** accepts PDF, Word, and EPUB. PDF and Word go through the [MinerU](https://mineru.net)
online API: enter a token from your MinerU account in **Settings → Import**, pick the OCR language
(**Auto** lets the model detect it),
enable it, then pick a file. The upload, polling, and Markdown download are handled by the app;
progress is shown in the document pane, with a **Cancel** button that stops the job at the next poll. EPUB is converted locally and never leaves the machine; when [Pandoc](https://pandoc.org)
is on `PATH` it is used for the conversion (better footnotes, nested tables, and media), and the built-in
converter takes over when Pandoc is missing or fails. The note is created in the
folder selected in the file tree (the focused row's folder, else the active note's folder, else the
top level), and the file tree updates as soon as the import finishes. With no folder open it becomes
a draft tab that you save yourself, and its pictures are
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
| Close window | Ctrl/⌘+Shift+W |
| Settings | Ctrl/⌘+, |
| Undo / redo | Ctrl/⌘+Z / Ctrl/⌘+Shift+Z |
| Find and replace | Ctrl/⌘+F |
| Bold | Ctrl/⌘+B |
| Italic | Ctrl/⌘+I |
| Link | Ctrl/⌘+K |

On macOS, use Command for these shortcuts; on Windows and Linux use Control. **Quit MDEditor** is
in the application menu or ⌘+Q on macOS. If the macOS native menu cannot be installed, the in-app
File menu supplies Quit instead. Closing the window (the red button or Ctrl/⌘+Shift+W) saves and
hides the app on macOS; clicking its Dock icon brings the window back. On Windows and Linux,
Ctrl+Shift+W and the window's close button end the process after saving.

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
16 MiB each from the document's directory, including parent-relative paths such as
`../attachments/figure.jpg`. Absolute paths and `https://` URLs are displayed too;
remote images are loaded by the preview and never by the rest of the app. The format is read from the
file contents, so a screenshot saved with the wrong extension still shows. Each Reading preview
requests at most 64 local images and keeps up to 32 MiB of local image data; markup above 16 MiB is
not displayed and the pane reports the limit. Missing images show their alternative text, and **Save
As** changes the base directory for images.

Links open in the system browser, and only for `http`, `https`, and `mailto`. A rendered link opens on
a single click; in Markdown source, use Ctrl/⌘-click so a plain click can still place the cursor.
In Live preview, a link whose line is not being edited opens on a plain click; once the caret is on
that line, Ctrl/⌘-click opens it and a plain click places the caret.

The editor preserves an existing UTF-8 BOM and uniform CRLF line endings. New documents and documents
with mixed line endings save with LF.

## Settings and themes

The window frame follows the selected theme. On Windows and Linux the app draws the top bar itself:
the sidebar toggle sits at the left, File and Edit follow, the tabs come next, and the window buttons
close the bar on the right. On macOS the system window buttons and the application menu are used.

Open **Settings** from the sidebar, the **File** menu, or Ctrl/⌘+,. Its searchable categories cover General, Editor, Appearance, Files & saving, Import, and Keyboard shortcuts. Preferences save automatically and apply immediately. The interface is available in English, Simplified Chinese, Japanese, French, German, and Russian.

The formatting toolbar highlights active formats, including `==highlight==`, matching the editor context menu's check marks. Clicking an active inline format removes that Markdown span's delimiters, including when the caret is inside it or only part of its content is selected. Other nested formats and the selection are preserved.

Untitled draft names follow the interface language, including after editing. Tabs, the document heading and window title omit Markdown extensions; saved filenames and paths keep their extensions.

- General selects the interface language, default document mode, startup file restoration, formatting toolbar, and status bar. The default mode applies to newly opened tabs; changing settings keeps existing text and undo history.
- Editor controls Source line numbers and active-line highlighting, line wrapping, spaces or tabs, indent width, bracket/quote pairing, and spellcheck.
- Appearance chooses a native theme and sets the document font family, 12–32 px text size, line height, and readable width. Code has its own font and 10–32 px size, applied to Source, inline code and preview code blocks, including while editing a block in Live preview. Source line numbers have a separate font and 10–32 px size; their font can also follow code. Font choices use installed system fonts and fall back to monospace. Disabling readable width lets the document fill its pane.
- Files & saving enables autosave for named files and sets its delay from 250 ms to 5 s. Untitled drafts always need a save location. With autosave off, Ctrl/⌘+S saves explicitly and closing a dirty tab asks what to do.
- Import keeps the MinerU API key and OCR language settings, and explains local EPUB conversion. Pandoc is optional: install it, add it to PATH, and restart MDEditor to use it automatically; the built-in converter handles missing or failed Pandoc runs. The section links to the Pandoc installation guide and can be found by searching for Pandoc. Keyboard shortcuts lists the existing editing commands.

Themes include Daylight, Midnight, Paper, Evergreen, Catppuccin Latte and Mocha, Nord, Tokyo Night, Gruvbox Light and Dark, plus Follow system. Each supplies 31 roles for surfaces, text, Markdown, code syntax, and diagram series. The palette previews let you compare themes before choosing one.

Settings are shared across folders in `~/.mdeditor/settings.json`; editor preferences live under its `editor` object. Custom themes live in `~/.mdeditor/themes/`. The `.mdeditor-portable` marker included in portable archives switches both paths to `.mdeditor/` beside the executable or app bundle.

Expand **Appearance → Custom themes** to find the directory. Put a native JSON theme directly in it, then select **Reload themes**. See [the theme authoring guide](themes.md), [JSON Schema](../apps/desktop/themes/schema.json), and [example theme](../apps/desktop/themes/blue-hour.json) for the version, inheritance, metadata, accepted color tokens, and validation rules. Older native JSON files without a version field are interpreted as v1. Obsidian CSS theme folders are no longer read; selecting one from an old settings file returns to Follow system and shows an explanation.

## Terminal editor

The pure C CLI runs in a UTF-8 terminal on Linux, macOS, or WSL. See
[building the CLI](development.md#build-and-use-the-cli). Interactive commands need both standard
input and standard output attached to a terminal.

```sh
mdeditor                         # New unnamed document
mdeditor notes.md                # Edit a file, or create it on first save
mdeditor edit notes.md            # Same as above
mdeditor open notes.md            # Open an existing file
mdeditor view notes.md            # Read-only, starting in Reading view
mdeditor cat notes.md             # Original bytes, suitable for a pipe
mdeditor render notes.md > notes.html
mdeditor render --format terminal --width 80 --color never notes.md
```

Use `--` before a filename starting with `-`; use `mdeditor edit ./render` for a file whose name
matches a subcommand. A path containing spaces is quoted in the shell. Inside `:w` and `:e`, the
rest of the command is the literal path, including spaces, without shell quotes or expansion.

### Views and navigation

**F2** cycles **Live → Source → Reading**. `:view live`, `:view source`, and `:view read` select
one directly. Live renders the document except the active paragraph, heading, list item, code
block or table, which expands to editable Markdown source. Visual selections expand the blocks
they touch. Source shows all delimiters and line numbers. Reading renders the document and blocks
editing; switch back to edit. A document opened with `view` stays read-only in every view.

Headings, emphasis, code, links, lists, quotes, task markers, rules and tables receive terminal
formatting. Images retain their descriptions and paths. Equations, diagrams, raw HTML and other
unsupported constructs remain readable source; the terminal does not load images or run HTML.
Colors and character widths depend on your terminal and font; emoji sequences can vary between
terminals. Links do not launch a browser, and task markers are edited as source.

The bottom rows show the Vim mode, view, filename, dirty marker `[+]`, position, and messages.
Click text to place the caret, use the wheel to scroll, or use Vim motions. `j`/`k` move by source
line and `gj`/`gk` by displayed row. Wide code and tables keep their columns: **Alt+Left/Right**
pans the current block. `:set nowrap` also allows horizontal movement on prose; `:set wrap`
restores wrapping. `:set number` / `:set nonumber` controls Source line numbers.

### Vim editing

The editor starts in **Normal** mode. Press `i` to insert text, then **Esc** or **Ctrl+C** to
return. These daily Vim commands are supported; counts apply where appropriate, such as `3w`,
`2dd`, or `d2w`:

| Keys | Action |
| --- | --- |
| `h j k l`, arrows | Move left, down, up, right |
| `w b e`, `0 ^ $` | Words; line start, first non-space, line end |
| `gg`, `G`, `:42` | First line, last line, numbered line |
| `f F t T`, `; ,`, `%` | Find/till character, repeat/reverse find, matching bracket |
| `Ctrl+F`, `Ctrl+B`, Page Down/Up | Move a page |
| `i a I A`, `o O` | Insert/append; open a line below/above |
| `d c y` + motion, `dd cc yy` | Delete, change, yank; whole-line variants |
| `iw aw`, `i(`/`a(`, `i[`/`a[`, `i{`/`a{`, `i"`/`a"`, `i'`/`a'` | Word, bracket and quote text objects |
| `x`, `r` + character, `J` | Delete character, replace character, join lines |
| `v`, `V` | Character or line Visual selection; then `d`, `c`, or `y` |
| `p P` | Paste the internal unnamed register after/before the caret |
| `u`, `Ctrl+R`, `.` | Undo, redo, repeat the last edit |
| `/pattern`, `?pattern`, `n N` | Search forward/backward; repeat/reverse |

Search and substitution use **POSIX extended regular expressions**, rather than Vim's regular
expression dialect. Use parentheses directly for groups, and `\1` in replacements for captured
text. `:s/old/new/g` replaces on the current line; `:%s/old/new/gc` searches the whole document
and asks before each replacement (`y`, `n`, `a`, `q`, `l`). Without `g`, replace the first match
per line. Bracketed terminal paste is one text insertion and one undo operation, even when its
text resembles commands.

The internal register is separate from the system clipboard. This is a single-document Vim mode;
plugins, macros, multiple buffers, and Vim configuration files are not supported. `:help` or **F1**
opens a command reference; scroll it with `j`/`k`, Page Up/Down or the wheel, and close with Esc or q.

### Saving and leaving

Saving is manual. `:w` saves the current file; `:w path` names a draft or saves to another path.
`:wq` saves and quits, `:x` saves if changed and quits, and `:q` quits only if there are no edits.
`:q!` discards edits. `:e path` opens another document after checking for unsaved changes;
`:e! path` discards the current edits. Original UTF-8 BOM and CRLF line endings are retained;
inserted newlines follow the document's line endings.

If another program changes the file, saving is refused. Use `:w another.md` to keep both versions,
or explicitly overwrite with `:w!` / `:wq!`. Existing destinations of Save As also require `!`.
Ctrl+C cancels an operation and keeps the document open. Ctrl+Z suspends to your shell; `fg`
resumes with the buffer intact. Normal exit and suspension restore the terminal settings. Process
termination ends the editor without saving, so save edits before closing its terminal.

For noninteractive output, `render` defaults to the existing standalone HTML format.
`--format terminal` writes rendered text; `--width N` sets prose width (default: terminal width,
or 80 in a pipe), and `--color auto|always|never` controls ANSI color. Wide code and tables remain
unwrapped. Control characters in the document are displayed as text, so they cannot inject terminal
commands. `cat` deliberately writes the original bytes unchanged. Native Windows builds provide
`cat` and HTML `render`; interactive and terminal rendering commands are available through WSL.

### Document plugins

Open **Settings → Plugins**, install a local ZIP and enable it. The editor downloads a private
runtime and required dependencies on first use. Enabled plugins appear in **File**, **File → Export**, and the editor's right-click **Export** submenu. See the [plugin guide](plugins.md) for desktop and
CLI usage and the developer protocol.
