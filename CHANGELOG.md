# Changelog

## 0.7.9 — 2026-12-19

- Pass plugin actions the normal display source directory instead of the Windows canonical
  `\\?\` path; Paper PDF 0.2.8 also normalizes verbatim source paths itself. Relative
  attachments such as `../attachments/...` now embed through the desktop app instead of being
  skipped as missing, which had printed only alt text and a blank first page.
- Normalize Windows paths at the remaining shell boundaries: Save As default directories,
  Reveal in folder, plugin import source directories, and created or imported path results.
  Native dialogs and Explorer no longer receive canonical `\\?\` paths (including `\\?\UNC\`).

## 0.7.8 — 2026-12-19

- Draw no icon for plugin export actions in the editor's right-click Export submenu, matching the
  File menu's Export flyout; both reserve the icon column so Paper PDF aligns with other exports.
- Paper PDF 0.2.7 fixes printed layout and images: CJK closing punctuation stays attached only to
  the single inline formula or code span immediately before it, instead of wrapping whole
  paragraphs in one nowrap span that overran columns, covered images and overprinted lines.
  Optional row spacing such as `\\[2pt]` in `cases` formulas now prints clean rows without
  literal spacing text.

## 0.7.7 — 2026-12-19

- Use Command only on macOS and Control only on Windows/Linux for application shortcuts.
  Command/Ctrl+Shift+W closes the window instead of the active tab; Cmd+Q quits through the
  save prompt, and the in-app macOS fallback menu now offers Quit when native menus are unavailable.
  Shortcut hints in the in-app menus use clear plus-separated labels on every platform.
- Release each macOS application menu after its replacement is installed, and close a newly created
  menu when installation fails. Native menu items for document, plugin, edit and settings actions
  are disabled while a Settings or plugin dialog is open, and export items stay disabled inside a
  disabled submenu.

## 0.7.6 — 2026-12-19

- Include enabled plugin export actions in the editor's right-click Export submenu after PDF,
  EPUB and Word. They follow the same working/welcome disabled rules, and the submenu itself
  stays disabled while no document is open.

## 0.7.5 — 2026-12-18

- Open a rendered link in Live preview on a plain click while the caret is on another line.
  Pressing the link no longer lets CodeMirror move the caret and expose its Markdown source
  before the click fires. Links being edited on the caret's line keep Ctrl/Command-click, so
  a plain click still places the caret.

## 0.7.4 — 2026-12-17

- Keep a raw HTML checkbox inert unless it sits inside md4c's task list item, so clicking it can no
  longer toggle another task.
- Enforce the 16 MiB document and 12 MiB data-URL limits when an import embeds pictures in a draft,
  and leave Markdown examples inside code spans and code blocks untouched while rewriting picture
  references.
- Import documents whose titles begin with a Windows device name, and allow a rename that only
  changes letter case on case-insensitive file systems.
- Use the current tab list when a file dragged out of the window is dropped back into the tree.
- Disable Export with no document open, stop its flyout from opening on hover while disabled, and
  disable Cut, Copy, Undo and Redo in the Edit menu when they cannot act.
- Browser-based plugins now use the system Microsoft Edge or Google Chrome on every platform; the
  plugin host no longer downloads a private Chromium. `:s//new/` in the terminal editor keeps the
  previous search pattern for `n` and later substitutions.

## 0.7.3 — 2026-12-09

- Reuse installed Edge or Chrome for document plugins on Windows instead of
  downloading a second Chromium browser during first-time setup.
- Serialize dependency downloads, bound connection setup, and allow slow
  package installations up to 30 minutes without timing out after most files
  have already downloaded.

## 0.7.2 — 2026-12-09

- Upgrade `serde_json` to 1.0.157 to address RUSTSEC-2026-0649,
  RUSTSEC-2026-0650 and RUSTSEC-2026-0659.
- Allow slower frontend integration tests enough time on macOS Intel runners.

## 0.7.1 — 2026-12-09

- Stream and verify plugin runtime downloads with bounded connection and total
  timeouts plus retries, so first-time setup survives slow or transient
  networks.
- Set explicit network timeout and retry limits for plugin dependency setup.

## 0.7.0 — 2026-12-08

- Discover and manage optional document plugins for import, export and Markdown conversion, with
  the same protocol in the desktop and CLI. Desktop prepares a private runtime and plugin
  dependencies on demand. Paper PDF 0.1.0 is distributed separately with grouped, localized
  export options and paged preview.
- Use defaults for omitted settings fields while preserving existing preferences.
- Include a portable marker in archives so they create their configuration directory beside the
  application.
- Move the desktop theme schema and example into `apps/desktop/themes/`.

## 0.6.7 — 2026-12-04

- Keep Reading list markers and task checkboxes inside the document, matching preview indentation.
- Resolve parent-relative image paths such as `../attachments/figure.jpg` from the note's directory
  in previews and exports, including folders with Chinese names.
- Preserve literal percent signs and filename characters such as `#` in local image paths.

## 0.6.6 — 2026-12-04

- Keep the gear for Settings and restore the two-control icon for its General category.
- Keep inline file naming open when clicking its input. Open every pending startup file in a
  permanent tab, and restore the intended active file when earlier session files are missing.
- Resolve files forwarded to an already running instance from the launching process's working
  directory, including relative paths from another folder.
- Give imported notes and picture folders the first available name instead of immediately using
  the fallback name and failing on a repeated import.
- Include reference-style pictures in Word and EPUB exports. Use the converter's Markdown parser
  for image destinations, and preserve HTML table examples inside code during export.
- Preserve LF and CRLF line breaks when replacing a Visual selection in the CLI. Repeating an Ex
  substitution keeps its command context instead of inserting parts of the command into the note.

## 0.6.5 — 2026-12-04

- Align first-level Reading list text with paragraphs, keeping indentation for nested lists.
- Render highlights around bold, italic and other inline formatting without losing their structure.
  Keep code and link contents literal, and prevent highlight pairs from crossing block boundaries.

## 0.6.4 — 2026-12-03

- Redesign Find and Replace with aligned input rows, standard arrow navigation buttons, compact match
  options, theme colors, and a layout that wraps in narrow panes. Preserve keyboard navigation,
  replacement undo, and query synchronization; update searches immediately after typing or pasting.

## CLI update — 2026-12-03

The CLI is compiled manually from source and is not included in desktop release packages.
This update does not change the desktop version or create a release tag.

- Add a pure C terminal Markdown editor for Linux, macOS, and WSL, with Vim Normal, Insert and
  Visual modes, counts, text objects, search/substitution, undo/redo and repeat.
- Open or create notes from the command line; switch Live, Source and Reading views with F2.
  Render Unicode text, inline formatting, task lists, quotes and tables, with source-aware cursor
  positioning, mouse input, wrapping and horizontal scrolling for wide blocks.
- Save manually with dirty-quit and external-change checks while preserving UTF-8 BOM and CRLF.
  Handle bracketed paste, resize, cancellation, suspension and terminal restoration.
- Keep byte-exact `cat` and standalone HTML `render`, and add `render --format terminal` with width
  and color options. CLI sources and headers now live under `apps/cli/src/` and `apps/cli/include/`,
  with an independent CMake entry point and pinned C dependencies.

## 0.6.3 — 2026-12-03

- Recognize `==highlight==` in the formatting toolbar and context menu. Toggling an active highlight removes its existing delimiters and preserves the selection, including partial selections and a caret inside the span.
- Explain local EPUB import in Settings, including the optional Pandoc converter, built-in fallback, and a link to installation instructions. The section is searchable by Pandoc.
- Use a gear icon for Settings in the sidebar, File menu, and settings dialog, and remove the decorative settings subtitle.
- Format footnotes as superscript references and a compact, separated note list in Live preview and Reading. Click a reference to jump to its note; links use the pointer cursor and support Enter without navigating the webview. Preserve the link during a real mouse press instead of exposing its Markdown source before click.
- Show endnotes with left-aligned bracketed numbers such as `[1]`, without list indentation or repeated return arrows. Click Live footnote text to edit its source definition with normal undo history. Keep adjacent references and references inside highlights, rendered tables and HTML consistent with the rest of the document.
- Remove the automatic-save status from the Settings sidebar; save errors remain visible.
- Give Live prose the configured text width without counting its side padding against it, and widen Live preview and Reading by another 160 px when the editor pane has at least 1000 px available.
- Remember the normal window size separately from its maximized state. Reopening a maximized window and restoring it now returns to its previous normal dimensions; old sessions containing screen-sized restore bounds use the configured window size.
- Keep local pictures in EPUB and Word exports when their paths contain Windows backslashes, spaces or non-ASCII characters. Resource names now match the Markdown converter's encoded image URLs.

## 0.6.2 — 2026-12-03

- Preserve drafts and files edited or opened while startup settings or session documents are loading. Restored tabs merge into the current tabs without replacing new work or duplicating an already open file.
- Before closing after a manual save, finish writing any edits made during that save, including Reading task changes with autosave disabled.
- Re-read the workspace root after importing a document, so the note and its image folder appear in the file tree immediately without a manual refresh. Expanded subfolders refresh at the same time.
- Use the parsed Markdown span for both inline format state and toggling. Selecting a complete bold span (including its markers), part of its content, or placing the caret inside it now recognizes and removes the existing formatting instead of adding another pair of markers. Underscore emphasis, nested bold/italic, multiline spans, strikethrough and code delimiters follow the same rule; literal or escaped markers do not count as formatting.
- Show the current formatting on the toolbar as pressed buttons, matching the context menu's check marks. Removing a format preserves the selection and any other nested format.
- Keep untitled draft names in the selected interface language after typing and while switching languages. Omit Markdown extensions from tabs, document headings, window titles and close prompts, using the same display rule as the file tree. Save dialogs retain real extensions and use a localized default name for new documents.
- Set code font and size independently from body text in Appearance, covering Source, inline code, and fenced blocks in Live preview and Reading. Set Source line number font and size separately, or have its font follow code. Use installed fonts with a monospace fallback, without bundling additional fonts.

- Reduce the Windows executable by keeping its PDF export on WebView2 and excluding the unused native PDF renderer and its embedded fonts. Optimize release code for size. Word and EPUB export remain local; macOS and Linux retain native PDF export.
- Load the settings interface and Markdown preview processor when needed, keeping CSS parsing and sanitization off the empty editor's startup path.
- Redesign Settings with six categories, search, theme previews, typography preview, keyboard reference, and a responsive layout. Add text font, size, line height, readable width, source line numbers, active-line highlighting, wrapping, indentation, bracket pairing, spellcheck, default document mode, toolbar/status bar visibility, session restore, and configurable autosave.
- Apply editor preferences without losing text, selection, or undo history. Preserve import credentials during consecutive settings edits and show save failures. Session persistence now waits for startup restoration to finish.
- Accept UTF-8 BOMs in settings and native theme files, so Windows-written JSON loads without a first-character parse error.
- Replace Obsidian CSS import with native JSON v1 themes. Add Catppuccin Latte/Mocha, Nord, Tokyo Night and Gruvbox Light/Dark. All ten palettes define 31 roles shared by interface, Markdown, syntax, and diagrams. Publish a JSON Schema and example theme in `themes/`, with authoring rules in `docs/themes.md`. Existing native JSON themes remain readable; obsolete Obsidian selections return to Follow system with an explanation.

- **A note's stylesheet can no longer reach outside its rendered body.** A `<style>` selector that started at `.rendered` and then used `+` or `~` survived the scoper, so a document could style its siblings — for example `opacity: 0` on the editor content after a Live preview widget — instead of the note itself. Such a selector is now dropped; descendant and child selectors inside the body still work.
- **A failed EPUB margin update no longer deletes the exported book.** The rewrite wrote `*.epub.tmp` and then removed the destination before renaming on Windows, so a reader holding the file (or a full disk) lost the export. It now replaces the book in a single rename on every platform.
- **A long non-ASCII import title no longer fails at the last step.** Titles were capped at 120 characters, which for CJK can exceed the 255-byte file-name limit, so the note could not be created after MinerU had finished converting it. The title is now cut on a character boundary, leaving room for `.md`, ` (999)` and `-images`.

- Reorganize documentation into a concise project README, a user guide, a development guide, and the native theme specification. Remove the completed implementation plan and keep examples, theme assets, and third-party notices in their dedicated directories.

## v0.5.3 — 2026-12-03

- **Choose the MinerU OCR language** in **Settings → Import**. The hint was hard-coded to Chinese; **Auto** (the new default) lets the model detect the document language, and Chinese, English, Japanese, Korean, Traditional Chinese, Latin, Arabic, Cyrillic and Devanagari can be sent explicitly.
- **Cancel a running import.** The progress banner has a **Cancel** button; the worker stops at the next three-second poll or stage boundary and reports "Import cancelled" instead of leaving the window disabled.
- **Custom table fields** keep whatever you type: clearing the rows or columns box no longer snaps to 1, the Create button waits for a valid size, and Enter creates the table.
- Saving only one preference no longer overwrites the other settings: the backend fills omitted fields from the settings already on disk.

## v0.5.2 — 2026-12-02

- **Packaging:** the portable archive no longer ships `.mdeditor-portable`, so extracting and double-clicking just works and keeps settings in `~/.mdeditor`. Only a marker the user adds themselves stores settings beside the executable. `licenses/` is regenerated with the new dependencies.
- **Imports without a folder** keep their pictures: they are embedded as `data:` images in the draft (up to 24 MB), and an oversized batch is refused with a clear message instead of leaving dead links. A draft imported this way also saves under its imported title.
- **Import safety:** total picture size is capped, a failed picture write removes the folder it created, Windows device names (`CON`, `LPT1`, …) are rejected in titles, settings that hold the API token are owner-only on POSIX, and an EPUB whose Pandoc run hangs is stopped after a minute. Duplicate picture names in an EPUB now keep their own image instead of pointing at the first one.
- **Word and EPUB keep MinerU tables:** raw `<table>` blocks are converted to pipe tables before the DOCX/EPUB writer, which dropped raw HTML.
- **Keyboard and pointer menus:** the editor context menu moves the caret to the click, supports arrow keys/Home/End/Enter/Escape and opens submenus with Right/Enter. **File → Export** opens by click as well as hover and can be reached with Tab, and the in-app **Edit** menu gained Cut/Copy/Paste/Select All.
- **Paste in the API-key field** works again: the native context menu is still suppressed in the editor and the app chrome, but not in ordinary text inputs.
- **Export accuracy:** images inside fenced or inline code are no longer counted, destinations with spaces are read correctly, embedded `data:` pictures are not reported as remote, and missing pictures are named in the notice.
- **macOS/Linux PDF** is written directly by the document renderer instead of opening the system print dialog; Windows keeps the themed `PrintToPdf` path.
- Import no longer leaves the window disabled if the progress listener fails, and MinerU no longer carries the unused HTML-model path.

## v0.5.1 — 2026-12-02

- Imported EPUB notes now keep their figures. Pictures referenced by the EPUB's chapters are copied into a `<note>-images` folder beside the note and the Markdown links are retargeted, so the import no longer leaves dead image references. Pandoc is used automatically when it is installed, with the built-in reader as the fallback.
- Accept the Markdown file wherever a MinerU result archive puts it, and copy every picture the archive contains, including pictures stored next to the Markdown and pictures inside `images/`. Imported pictures are written as binary data, so an archive containing PNG bytes no longer fails with "Expected valid UTF-8".
- The import banner now names what is actually happening: a local EPUB shows a conversion message instead of "MinerU is converting the document", and preparation has its own label.
- Display math with a scrollbar shows the arrow cursor again; the scrollbar had inherited the text I-beam.
- Print the PDF in the light palette. The editor's dark `color-scheme` also painted the print canvas, so every A4 margin came out as a black frame around the white body; the print stylesheet now forces a light scheme and the light palette, so the page is white with dark text and 20 mm margins whatever theme is active.

## v0.5.0 — 2026-12-02

- Export the active tab as PDF, EPUB, or Word from a submenu in the editor's right-click menu and from **File → Export**. Word and EPUB are written straight from the note's Markdown; PDF is printed from the reading view so themes and Chinese text survive, using WebView2's `PrintToPdf` on Windows and the system print dialog elsewhere. Both PDF pages and EPUB chapters keep generous white margins around the text. Local images are embedded and remote ones are counted in the notice.
- Complete the editor's right-click menu: **Cut**, **Copy**, **Paste**, **Insert** (headings, quotes, lists, tasks, code, divider, link, image, and a mail-client-style table grid with a custom-size form), **Format** (ticks the selection's current format and swaps block formats instead of stacking them), and **Export**. The menu is only available while editing; the file tree keeps its own menu.
- Import PDF, Word, and EPUB through **File → Import**. PDF and Word use the MinerU API — upload a file, poll the batch task, and take `full.md` from the result archive — with progress in the document pane; EPUB is converted locally so it never leaves the machine. Imported notes land in the focused folder, or in a draft tab when no folder is open.
- Add **Settings → Import** for the MinerU token and the enable switch. The token is stored in `settings.json`; enabling requires a non-empty token.
- Disable the WebView2 default context menu and suppress browser context menus elsewhere, so native menus no longer appear behind the app's own.
- Keep table-size grids, submenus, and print-only output inside the CSP-safe stylesheet; the PDF render root is a plain element outside the app shell.

## v0.4.3 — 2026-12-02

- Keep every open tab in step with a folder rename or move. Renaming or moving a folder now rebases the tabs of all notes underneath it; previously only the exact renamed path was updated, so a save from a child tab could conflict or write to an old location.
- Harden file-tree names and drops: Windows-forbidden characters such as `:` are refused (a colon silently became an alternate data stream), a new file gets `.md` when no extension is typed, and a file rename must keep a Markdown extension so the entry stays visible and openable. A multi-file drop is staged and rolled back when any copy fails, including two files with the same name.
- Fix the drop target under a file row or an empty subfolder. Every directory list now carries its own drop target; before, those drops climbed to the root and moved the file to the top level.
- Make platform file operations exact: Windows no longer reports a truncated copy as success, and Linux/macOS use an atomic no-replace rename instead of a check-then-rename race.
- On macOS, closing the window now saves and hides the editor instead of quitting it; the Dock icon reopens it, Cmd+W closes a tab, and Cmd+Q quits. Register the Markdown extensions with the system so Finder's **Open With** and double-click can launch the app.
- Fix the rename UI for folders (it no longer uses a file icon or strips a dotted folder name), keep the sidebar selection on a renamed/moved entry, and clear the drag origin when an OS drag is cancelled.
- Rewrite the README around a short feature overview, and reorganise `AGENTS.md` into clearer build, verification, layout, file and release sections.

## v0.4.2 — 2026-12-02

- Edit the folder from the file tree. Right-clicking a row offers **New file**, **New folder**, **Rename**, **Delete** and **Show in file manager**, and right-clicking the empty area below the tree offers the two create commands for the top level. The sidebar header gains a **New folder** button beside the new-file one, and names are entered inline — Enter keeps the name, Escape cancels, and an existing name is refused instead of being overwritten. A folder is deleted with everything inside it after a confirmation.
- Move entries by dragging them onto a folder, or onto the empty area for the top level. The move is driven by pointer events rather than HTML5 drag and drop, which WebView2 hands to the platform and leaves dead on Windows. Dragging a row out of the window starts the system file drag through `tauri-plugin-drag` — OLE on Windows, NSDragging on macOS, GDK on Linux — so the note can be dropped on the desktop or into another application; a file dragged back into the tree is moved instead of copied. Files dragged in from the system file manager are copied into the folder under the pointer.
- Keep open tabs in step with the tree: a renamed or moved note follows its file, a deleted note's saved tab closes, and an unsaved one stays open as a draft so its text is not lost.
- Put the low-level file operations in the C core (`mdeditor_create_file`, `mdeditor_create_directory`, `mdeditor_remove`, `mdeditor_rename`, `mdeditor_copy_file`). A new file is made with `O_EXCL`/`CREATE_NEW`, so a name that appeared since the page checked is refused rather than replaced; a recursive delete removes a symbolic link itself instead of following it; and a dropped file is copied only when it is a Markdown regular file, with the whole batch refused if any source is not.
- Keep a task checkbox attached to its own line. A document that writes `<input type="checkbox">` as raw HTML used to become a bound checkbox as well, taking a place in the task index so that ticking one box edited the next task; only the renderer's own box (the first element of a task list item) is bound now and any other input is left inert.
- Jump to a leaf heading from the outline with a single click or Enter; entries with subheadings keep their click for collapsing, and double-click still jumps.
- Stop the pending-document queue from growing. The page drains it when an "open-file" event arrives, and the bridge keeps at most 64 entries in case nothing ever does, so a second launch no longer pins the full text of every file it handed over.
- Give a newly created note the mode the umask asks for instead of the temporary file's `0600`; an existing note still keeps its own mode.
- Resolve the remembered heading folds from one pass over the document instead of re-walking it for every fold.

## v0.3.5 — 2026-12-02

- Resume where you left off. Closing the window remembers the folder, the open notes and the active one, the sidebar and outline state (including widths and folder branches), the folded sections of every note, and the window size, and the next launch restores them. The state lives in `session.json` beside `settings.json` — or in the portable `.mdeditor/` folder — not in the settings file; the C core owns its bounded read and atomic write. Launching with a file (argument, drop, or "Open with") opens that file and restores only the sidebar and the window.
- Fix a folder branch that a restored session opened but never filled: the loading effect restarted on every render with a new `parts` array, and its cleanup cancelled the in-flight listing while the loading flag kept it from starting again.

## v0.3.0 — 2026-12-02

- Open a Markdown file with the editor from outside it: `mdeditor-desktop notes.md`, dragging a file onto the executable, or picking MDEditor in the system "Open with" menu now opens that note in a permanent tab instead of an empty window. The selected path is validated by the C core (regular files only), Windows and Linux read it from the command line, and macOS takes it from the system open event, including when the app is already running.
- Keep one running window. Launching the editor again — dropping another note on the executable or using "Open with" on a second file — forwards the file to the window that is already open, loads it in a permanent tab, and brings that window forward, rather than starting a second process and window.
- Open a note into a preview tab. A single click in the sidebar shows the file in italics, and the next single click replaces that tab instead of piling up one tab per file. Double-clicking the tab, double-clicking the file, or editing the document keeps the tab and turns its label upright, so only one transient tab exists at a time. A new note keeps the tab it opens beside.
- Give the outline its triangle back, inside the entry label instead of beside it: clicking an entry still collapses or expands its branch, and the arrow turns a quarter turn with a short animation rather than swapping glyphs. Entries with subheadings are no longer bold, so the rows read like the rest of the sidebar.
- Let the strip narrow its tabs. Every open note used to keep its full width until the strip ran off the bar; tabs now shrink in step as more open, stop at a readable 5.5rem, and scroll inside the strip after that, so the plus button and window controls never move.
- Drop the list mark in front of task items in Live preview, and pull the reading-mode checkbox back into the list indent so the task text sits on the same column as ordinary list text.
- Let a document style itself. A `<style>` block, or a `style` attribute on inline HTML, is filtered by a small sanitiser built on `css-tree`: only typographic and box properties with plain values survive, `body`/`:root` selectors are scoped to the note, and `url(...)`, positioning, `@import`, and `@font-face` are dropped, so a note cannot restyle the editor or its panels.
- Fix clicks under a rendered block landing one line late. CodeMirror measures a block widget by its border box, but the widget's spacing was a margin, which the browser paints and the height map does not count, so a click below a code block or table resolved to the following line; the spacing is padding now and the caret lands where the pointer is.

## v0.2.13 — 2026-12-01

- Fold a heading to its content from the editor: every heading in Live preview and Source mode carries an arrow that collapses the section down to the next heading of the same or higher level, leaving an ellipsis. Fenced code keeps its own fold controls.
- Line headings up with their body text. The fold arrow sat in the text flow and pushed every heading one glyph to the right; it is now absolutely positioned in the left gutter, so a heading starts on the same column as the paragraph under it, including when the pane narrows.
- Give the outline a tree: entries nest by heading level, an arrow collapses or expands a branch, and clicking an entry still jumps to that heading (double-click, so the single click stays free for collapsing).
- Narrow the page with the sidebars. CodeMirror pins the content to `flex-shrink: 0`, so the live pane kept its 51rem body width and the whole editor scrolled sideways once the middle column dropped below it; the content now shrinks with the column, while code blocks keep scrolling inside themselves and never wrap.
- Wrap tables in a horizontal scroller of their own, so a wide table no longer widens the editor either. Reading mode gets the same wrapper.
- Open rendered links on a plain click, in both Reading and Live preview. A link inside a rendered
  block used to swallow the press that entered the source, so it never got the click it needed.
- Move the caret on a click instead of on the press. Grabbing the horizontal scrollbar of a wide
  code block or table started a caret move, which swapped the block back for Markdown while the
  bar was still being dragged, so the scrollbar could not be used at all.
- Remove the last dead code left over from the window chrome work: the unused `linkAt()` helper and a `.file-list` selector that no component has used since the tree became `.tree-scroll`.
- Add `AGENTS.md`, which records how the interface broke for four releases (an inline style block quietly disabling every runtime stylesheet through the CSP) and how to verify this app for real.
- Render `==highlight==` as `<mark>`, in Reading and Live preview. The parser has no such span, so the
  inline grammar gains a `MarkSpan` and the preview completes the literal delimiters, leaving code,
  links and raw HTML untouched.
- Name the language of a fence the way the language is written (`js` → JavaScript, `cpp` → C++,
  `yml` → YAML, unknown infos capitalised) instead of echoing whatever the fence said.
- Show a default cursor over a scrollable code block or table: a scrollbar inherits the cursor of its
  box, so the horizontal bar of a rendered block looked like a text caret.
- Sort the notices: the license texts now live in `third_party/licenses/` beside a
  `third_party/README.md` that names each component, and the bundle copies that folder as `licenses/`.
- Rewrite the README around what the editor does today, and expand `AGENTS.md` into the full workflow,
  verification route, layout contract and release checklist.

## v0.2.12 — 2026-12-01

- Stop the first-frame stylesheet from breaking the app. The boot colours were an inline style block, and the bundler hashes inline blocks into the content security policy; a hash makes browsers ignore `'unsafe-inline'`, so every style applied at runtime was dropped — CodeMirror's own theme (which is why the editor and Source mode collapsed) and the theme variables written from JavaScript (which is why imported and custom themes stopped changing anything). The rules now live in `apps/desktop/public/boot.css` and no inline block is left in the document.
- Pin the window frame with `position: fixed; inset: 0` instead of `100vh`/`100dvh`, so the frame always matches the visible window whatever the webview reports for viewport units.

## v0.2.11 — 2026-12-01

- Toggle the task the preview actually drew. The checkbox order now comes from the Markdown tree instead of a line scan, so a checklist indented into a code block no longer shifts every later toggle onto the wrong line.
- Make preview links work in Reading: a click or Enter opens the address, while Live preview keeps Ctrl/Command-click so a plain click can still put the cursor in the link.
- Let the copy button on a code block in Live preview be clicked: the widget no longer moves the cursor out from under the pointer while the button is pressed.
- Run the save confirmation for the macOS menu's Quit item instead of ending the process directly, so an unsaved draft cannot be lost that way.
- Open absolute-path images without blocking: the file is opened non-blocking before its type is checked, so a named pipe can no longer hang the preview.
- Repaint the reading pane and its diagrams when the theme changes, keying the diagram cache on the resolved palette so custom and imported themes are picked up too.
- Take the frame height from the viewport itself (`100dvh`) so no missing height rule can collapse the interface, and drop the divider line above the status bar.

## v0.2.10 — 2026-12-01

- Give the React root the height its child needs, so the app frame fills the window again. v0.2.9 pinned the frame to the viewport but the root element in between had no height, which collapsed the whole interface into a strip at the top of the window.

## v0.2.9 — 2026-12-01

- Pin the window frame to the viewport: only the panes scroll, so a long document no longer drags the title bar, the file tree, the outline and the status bar along when it is scrolled.
- Keep a pane's scroll to itself (overscroll containment) so reaching an end does not chain the gesture to the window.
- Load images written with an absolute Windows path. The renderer percent-encodes the backslashes, which made the sanitizer read `E:` as an unknown scheme and drop the address before the loader ever saw it.
- Reject whitespace inside a preview link before handing it to the platform opener, so the handler receives exactly the URL that was checked.

## v0.2.8 — 2026-12-01

- Slant emphasis again: the interface fonts have no italic face, so the browser is now allowed to synthesize one instead of drawing emphasis upright.
- Identify an image by its contents rather than its file extension, so a screenshot saved as `.png` while it is really a JPEG shows up instead of disappearing.
- Tick task list items directly in Live preview and Reading, writing `[x]` or `[ ]` back into the document.
- Show the language of a fenced code block and offer a copy button in its top-right corner.
- Restore the `|` that Markdown keeps escaped inside a table cell's code span, and keep the title a document gave a link instead of replacing it with the address.
- Draw a task item's checkbox without the bullet in front of it, and give every theme a readable highlight colour for `mark` and a header background for tables.
- Compose an imported Obsidian theme over Obsidian's own base palette and derive its accent colour from the `--accent-h/s/l` parts, so a theme that overrides only a few variables is no longer ignored.
- Open the window already painted: it starts hidden, the last theme is restored before React mounts, and the inline critical styles paint the frame while the bundle loads.
- Give charts and pie slices a per-theme categorical palette, so series colours stay legible on every palette instead of the light-paper defaults.
- Skip rebuilding preview decorations when only the cursor moves within its line, which keeps typing responsive in large documents.
- Stop tracking the 7.9 MB icon source image; it is only needed when regenerating the app icons.
- Run the C test suite under address and undefined behavior sanitizers, and check Rust formatting, in CI.

## v0.2.7 — 2026-12-01

- Reject a save when the file was written after the disk check, and still save when only its timestamp moved.
- Decline to display a preview whose rendered markup exceeds 16 MiB and report the limit instead.
- Flush the parent directory after a save on Linux and macOS so a completed save survives a power loss.
- Skip imported Obsidian values that reference variables the editor does not define.
- Check that every interface message is translated for all six languages.
- Draw the window frame in the editor theme: a top bar spanning the window with the sidebar toggle in the top-left corner, File and Edit next to it, the tabs in the middle, and the window buttons on the right, plus a full-width status bar. On macOS the application menu is installed in the menu bar and the traffic lights stay native.
- Show preview images that reference an absolute path or an `https://` URL.
- Open http, https, and mailto links from the preview in the system browser.
- Color Mermaid diagrams with the current theme so they stay readable on every palette.

## v0.2.5 — 2026-11-30

- Match the native Windows title bar to the editor theme, style scrollbars, and let users resize sidebars and close the open folder.
- Highlight supported fenced code languages in Live Preview and Reading.
- Render supported inline and block HTML in previews with a restricted set of tags and attributes.
- Use the WebView2 download bootstrapper for the Windows installer and enforce the 20 MB limit on installers and portable archives.
- Update the icon in the Markdown preview example.

## v0.2.1 — 2026-11-30

- Build a portable archive and installer for Linux x86-64, Windows x86-64, macOS Apple Silicon, and macOS Intel. Publish all eight packages when a version tag passes CI.
- Update the Vitest development dependency to address published advisories.

## v0.2.0 — 2026-11-30

- Open Markdown folders in a file sidebar and keep multiple documents in tabs with separate undo history, cursor positions, and viewing modes.
- Navigate headings in the outline. Edit formatted Markdown inline, switch to Markdown source, or read without modifying the document.
- Automatically save named documents and flush pending edits on close. Stop when a disk change is detected so edits can be saved separately.
- Use the Edit menu for formatting, undo and redo, and find and replace.
- Change the interface language and select built-in or custom themes in Settings. Import Obsidian color and typography variables from its standard theme folders.
- Initialize a shared `.mdeditor` configuration directory. Portable archives initialize it beside the app at first launch.
- Replace the desktop application icon.

## v0.1.1 — 2026-11-30

- Limit document reads, saves, and rendering to 16 MiB of input and 64 MiB of generated HTML. Reject non-regular files when opening documents.
- Limit local image loading to 64 requests and 32 MiB of image file data per preview.
- Update MD4C to 0.6.0 and apply the KaTeX dependency security update.
- Build portable archives for Linux, macOS, and Windows. CI checks a 20,000,000-byte size limit for each archive.

## v0.1.0 — 2026-11-30

- Add the C17 Markdown and file I/O library, the `mdeditor cat` and `mdeditor render` commands, and a cross-platform Tauri desktop editor with Markdown, math, and diagram previews.
