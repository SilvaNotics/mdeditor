# AGENTS.md

Lessons from working on this repository. Every item is a mistake that was actually made here — treat
them as rules, not suggestions.

## Documentation layout

- `README.md` is the project overview and quick start. Detailed usage belongs in
  `docs/user-guide.md`, build and release instructions in `docs/development.md`, and the native
  theme contract in `docs/themes.md`. Keep relative links correct when moving text.
- Keep theme examples and schema in `apps/desktop/themes/`, Markdown samples in `examples/`, and legal notices
  at the root and under `third_party/`. Remove completed implementation plans and stale local
  verification notes instead of publishing them as user documentation.

## Delivery rules

1. **Never report work you did not do.** Before writing a summary, run and read the output of
   `git status --short`, `git diff`, `npx vitest run`, `npx tsc --noEmit`, and `npm run build`. One
   round in this repo shipped a detailed description of changes that had never been written —
   `git status` was clean. That is fabrication and it is not acceptable.
2. **Green tests do not mean the app works.** The release where all 59 frontend tests passed had a
   completely unstyled editor, a dead Source mode, and imported themes that did nothing. Anything
   about how the interface *looks or moves* needs a real DOM measurement (see "Verify on the real
   surface").
3. **Measure before changing code.** The most expensive detour here came from guessing — guessing
   `dvh`, the window height, the WebView viewport — and two consecutive releases were fixed in the
   wrong place. If something can be measured, do not speculate.
4. **One complaint, one root cause.** Several rounds fixed symptoms in three different places before
   finding the real cause. Reproduce first, name the mechanism, then change the smallest thing that
   removes it.

## Build and test

- Node, npm and cargo are set up through the `wsl` tool:
  `export PATH="$HOME/.local/share/fnm:$PATH"; eval "$(fnm env --shell bash)"` for Node, and
  `export PATH="$HOME/.cargo/bin:$PATH"` for cargo. From WSL, invoke Windows with
  `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <path>`.
- Front end, run in `apps/desktop`: `npx tsc --noEmit`, `npx vitest run`, `npm run build`.
- C changes: `ctest --test-dir build --output-on-failure`. Rust changes: `cargo fmt --all -- --check`
  and `cargo test` in `apps/desktop/src-tauri`.
- Interactive CLI code belongs in `apps/cli/src/` and `apps/cli/include/`, with its build in
  `apps/cli/CMakeLists.txt`. It can build independently with `cmake -S apps/cli -B build/cli`.
  POSIX TUI needs wide ncurses; Tree-sitter and utf8proc remain CLI-private, and a core-only or
  Tauri build must not discover them. Windows defaults to the noninteractive CLI.
  macOS SDK ncurses has wide APIs under unsuffixed names; do not require FindCurses' `ncursesw`
  naming there, or it skips the SDK's `curses.h` and fails configuration. Enable `_DARWIN_C_SOURCE`
  alongside `_XOPEN_SOURCE` in the terminal UI so Apple's headers expose `SIGWINCH`.
  The CLI is built manually and is not part of release packages; CLI-only work needs no version tag.
- CLI editor/layout tests must execute checks in Release builds too; never put calls with side
  effects in `assert()`, because `NDEBUG` removes the call. Run CTest in Release as well as Debug.
- Verify CLI interaction through a real PTY, including saved bytes, dirty quit, resize, paste,
  suspension/resume and terminal settings restoration. Rendering offsets are source UTF-8 byte
  ranges; terminal columns are display cells. Check Chinese and combining characters on screen.
  On macOS, exclude only the kernel-managed `PENDIN` bit when comparing restored termios:
  XNU sets it on return to canonical mode and clears it on the next input read. Keep comparing
  all configured flags, speeds and control characters.
- Call ncurses `resizeterm()` only when `is_term_resized()` reports a dimension change. An
  unconditional call queues another `KEY_RESIZE`, causing an endless redraw loop that starves input.
- CLI Visual replacement preserves line endings, including CRLF. Ex substitution replay must
  include the initial `:`; otherwise `.` interprets the command text as Normal-mode editing keys.
- **Windows exe**: the front end must already be built by WSL (`npm run build`); no Node is needed on
  Windows. Copy the tree to a local disk (a UNC working directory makes cargo crawl), then run from a
  `vcvars64.bat` shell: `cargo build --release --features custom-protocol` in
  `apps/desktop/src-tauri`. Toolchain: Visual Studio 2026 Community with VC++ tools at
  `D:\Program Files\Microsoft Visual Studio\18\Community`, Rust `stable-x86_64-pc-windows-msvc` in
  `%USERPROFILE%\.cargo\bin`. The exe embeds `dist` at compile time, so a dist change needs a rebuild
  (it is quick — the release profile is cached); confirm the embedded bundle with
  `grep -ac "index-<hash>" mdeditor-desktop.exe`.
- WSL can only build and test the Linux side (`cargo test` works; it needs `libwebkit2gtk-4.1-dev`).

### Verify on the real surface

Ordered by trustworthiness:

1. **Installed app over CDP (strongest).** Start `mdeditor-desktop.exe` with
   `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9333`, then connect a PowerShell
   `System.Net.WebSockets.ClientWebSocket` to the `webSocketDebuggerUrl` from
   `http://127.0.0.1:9333/json/list` and send `Runtime.evaluate` with `awaitPromise` and
   `returnByValue`. Read the script with `[string](Get-Content -Raw $path)` — without the cast,
   `ConvertTo-Json` serialises the string into an object and CDP answers
   `Failed to deserialize params.expression`.
   - Type text with `document.execCommand('insertText', false, '…')` after focusing `.cm-content`.
   - Drive the mouse with `Input.dispatchMouseEvent`; a synthetic `MouseEvent` cannot drag a native
     scrollbar, so judge "can this be dragged" by whether the widget survives the press and whether
     the caret moved, never by `scrollLeft`.
   - `internals.invoke` cannot be replaced from the page (it reads back as the original function);
     prove an outbound call by observing the outside world, e.g. a local `HttpListener` that logs the
     request.
   - To measure while the user has the app open, start a second instance with both
     `WEBVIEW2_USER_DATA_FOLDER=%TEMP%\…` and a different debug port.
2. **Built `dist` over local HTTP, with a stub.** Copy `apps/desktop/dist` to a `%TEMP%` folder,
   rewrite `/assets/` to `./assets/`, serve it from a PowerShell `HttpListener` (`file://` breaks
   module scripts through CORS and CSP — do not use it) and prepend a `stub.js` that defines
   `window.__TAURI_INTERNALS__` with `metadata.currentWindow`, `metadata.currentWebview`,
   `transformCallback`, `convertFileSrc` and `invoke`.
   - `pick_workspace` must return `entries`, otherwise `folder?.entries.length` in `workspace.tsx`
     throws and the whole interface goes blank.
   - `render_markdown` must return a plain HTML string, not `{ html }`, or every rich block renders
     the literal `[object Object]`.
   - To exercise macOS on Windows, override `navigator.platform` with
     `Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })` before
     the bundle loads. The menu plugin must return a `[rid, id]` tuple from `plugin:menu|new` —
     returning a number makes `setAppMenu()` throw `not iterable` and silently fall back to the
     in-app menu.
   - Serve each build from a fresh port and profile: a stale `HttpListener` on an old port happily
     serves the previous bundle, which looks exactly like "my change did nothing". Echo
     `[...document.scripts].map((s) => s.src)` into the probe to catch it.
3. **Do not trust a hand-written harness.** A skeleton that forgot the real `#root` layer missed the
   v0.2.9 collapse entirely, and a harness that dropped the app's own `style.css` reported a fixed
   layout as broken. Mirror the real `index.html` hierarchy and load the real stylesheets.

To decide whether scrolling is correct, read numbers instead of screenshots:

- `.cm-scroller`: `overflowY === 'auto'`, `clientHeight` clearly below `scrollHeight`, and a value
  written to `scrollTop` sticks;
- `.app.getBoundingClientRect().top` does not change while scrolling, `window.scrollY === 0`, and
  `document.scrollingElement.scrollHeight` equals the viewport height;
- the file tree behaves the same through `.tree-scroll` (`flex:1; min-height:0; overflow:auto`).

React app regression tests must isolate timers between mounts: unmounting the root does not stop a
tab's standalone autosave timer. Use the test clock, wait for dynamic imports explicitly, and clear
timers before restoring real time, or a slow CI runner lets a previous test write into the next
test's Tauri mock.

## Tauri CSP and inline styles (the worst trap here)

- Never put an inline `<style>` or `<script>` block in `apps/desktop/index.html`. The Tauri build
  folds inline blocks into `sha256` hashes in the CSP, and per the CSP spec **a hash or nonce makes
  browsers ignore `'unsafe-inline'`**. The failure mode is not "my inline rules are dropped", it is
  "every runtime style is dropped":
  - the stylesheet `@codemirror/view` injects is discarded → `.cm-editor` falls back to
    `display:block`, `.cm-scroller` to `overflow:visible`, the editor collapses to ~119px and
    Source mode becomes unusable;
  - everything JavaScript writes with `style.setProperty()` is discarded → custom and imported
    native themes, `--files-width`, and every other token silently stop working.
- Static first-frame rules live in `apps/desktop/public/boot.css` and are linked with
  `<link rel="stylesheet" href="/boot.css" />`. Do not mention the literal `<style` string in
  comments either, or `grep -c '<style' dist/index.html` gives a false positive.
- Checks: `grep -c '<style' apps/desktop/dist/index.html` must be `0`, and in the running app
  `[...document.querySelectorAll('style')].map((s) => s.sheet !== null)` must be all `true`.

## Layout and scrolling contract

- `.app`: `position: fixed; inset: 0; overflow: hidden; display: grid`. Do not go back to
  `100vh`/`100dvh` — WebView2 can report a viewport larger than the visible window.
- `.shell`: `grid-template-rows: minmax(0, 1fr)` plus `min-height: 0`. A single missing `min-height: 0`
  anywhere in the chain disables every inner scroll container.
- Each pane scrolls itself; the page never does. `.cm-scroller`, `.preview-scroll` and
  `.tree-scroll` carry `overscroll-behavior: contain`.
- The top bar is one grid with three aligned zones: `--leading: var(--files-width)`, a
  `minmax(0,1fr)` middle, and `--trailing: auto` (which becomes `--outline-width` when the outline
  is open).
- `.editor-host[data-mode="live"] .cm-content` sets `flex-shrink: 1; min-width: 0` on purpose.
  CodeMirror ships `flex-shrink: 0`, which turned the content box into a fixed 816px column and made
  the whole editor scroll sideways in a narrow pane.
- Fenced code scrolls inside `.rendered pre` and wide tables inside `.table-scroll` (added by
  `buildPreview`). Neither may widen the editor. `cursor: default` on both: a scrollbar inherits the
  cursor of its box, so `cursor: text` made the horizontal bar look like a text caret.
- Heading fold arrows are absolutely positioned at `inset-inline-start: -1rem`, which is exactly the
  minimum `.cm-content` padding. Push them further left and they re-create horizontal overflow.
- `main.tsx` shadows the global `document` with `const document = active.state.doc;`. Anything that
  needs the DOM or `document.title` must use `window.document`.
- CodeMirror injects its base theme into the document *after* `style.css`, so a single-class rule
  such as `.cm-foldPlaceholder {}` loses to its defaults (the fold placeholder rendered as a white
  pill). Overrides need the extra class: `.cm-editor .cm-foldPlaceholder {}`.
- Search panels have the same late-theme issue: override the `.cm-panels` container as well as its
  children, and outrank `.cm-panel.cm-search button` and the close-button attribute rule. Measure
  button margins and row alignment after injection; styling only the inputs leaves a white panel
  and CodeMirror's default button spacing.
- Source and code use `--code-font` / `--code-size`; body typography belongs to Live prose and Reading. Do not add a later `.cm-scroller` rule that reapplies `--document-size` to Source. Line numbers have their own font and size but keep Source's line height so their rows align. Live code blocks must retain code typography when their widget becomes editable source.
- Inline format checks and commands must use the same parsed Markdown span. Counting asterisks missed a fully selected `**text**`, mistook code literals for bold, and nesting another pair at a caret inside bold corrupted the toggle. Read the span's actual delimiter nodes, remove those nodes, and map the existing selection through the changes; nested bold and italic remain independent. The toolbar and context menu must report the same state.
- Widgets that render Markdown must move the caret on `click`, never on `mousedown`. Moving it on the
  press replaced the widget while a scrollbar was being grabbed inside it, so wide code blocks and
  tables could not be scrolled horizontally, and a link inside the widget never received its click.
  A drag emits no `click`; a plain click still enters the source.
- Live footnotes need both interactions: a body reference jumps to its endnote, while clicking the
  endnote text enters its actual source definition for editing. Keep rendered table and HTML
  references in the document's numbering context and preserve their clicks before editing widgets.
  Parse footnote markers before ordinary links so adjacent references stay separate. Highlight
  nodes must parse their inline children, or references and nested formatting disappear from the tree.
  Prevent the native mouse press on a rendered footnote link from moving the contenteditable
  selection: otherwise the link becomes source before release and never receives its click.
  Verify with `Input.dispatchMouseEvent`; `element.click()` bypasses this failure entirely.
- The tab strip is one row of shrinking tabs: `.tab { flex: 0 1 auto; min-width: 5.5rem; max-width:
  15rem }` with `overflow-x: auto` on `.tabs`, so the plus button and window controls never move. A
  preview tab is `.tab[data-preview="true"] .tab-name > span:first-of-type { font-style: italic }`,
  and both label spans share one indent so the name does not shift when the dot disappears.
- A rendered Live preview link carries `data-rendered` only while the caret is on another line.
  Its document-capture `mousedown` handling must call both `preventDefault()` and
  `stopPropagation()`: CodeMirror ignores `defaultPrevented` and otherwise moves the caret into the
  line before the click, turning the link back into `[label](url)` so the click is lost. Links being
  edited on the caret's line deliberately omit `data-rendered` and keep Ctrl/Cmd-click. Verify the
  real click path; `element.click()` bypasses the failure.
- The outline triangle lives inside the entry button (`.outline-arrow`), rotates with `transform`
  under `[aria-expanded="true"]`, and animates over 140 ms. The empty arrow on leaf entries keeps
  every label on the same column.

## Markdown, preview and themes

- Rendering lives in C: md4c (`MD_DIALECT_GITHUB` + `MD_FLAG_LATEXMATHSPANS`) → HTML →
  `apps/desktop/src/preview.ts`'s `buildPreview()` (DOMPurify with an allowlist and hooks). Change
  rendering there, not with string replacement in the UI.
- `==highlight==` is not md4c syntax. `apps/desktop/src/markdown-structure.ts` parses it as a
  `MarkSpan` with two `HighlightMark` delimiter children for shared format detection and toggling; keep those children when changing the parser. `buildPreview` turns the literal `==…==` into `<mark>` for both
  modes, skipping `code, pre, a, kbd, samp, var, script, style, x-equation`.
  Delimiters can surround inline elements (`==**bold**==`); match across sibling text nodes and
  preserve the intervening DOM, rather than matching each text node separately. Keep block and
  line-break boundaries separate, and do not parse delimiters inside code or links.
- md4c percent-encodes backslashes in link and image destinations (`E:\a\b.png` becomes
  `E:%5Ca%5Cb.png`). The DOMPurify hook has to accept `%5C`/`%2F` as well as literal `\`/`/`;
  otherwise the drive colon stays unencoded, DOMPurify rejects the whole `src`, and images silently
  disappear.
- Detect image formats from content signatures, never from the extension — screenshots are routinely
  saved as `.png` while holding JPEG bytes.
- Export image resource keys must match pulldown-cmark's URL escaping after HTML attribute decoding;
  raw Windows paths or Unicode names do not match the projected HTML and silently lose their images.
  Verify an EPUB's actual image entries and chapter references, not just that the archive was written.
- Collect export images with the same Markdown parser as the converter, including full, collapsed
  and shortcut references. Converting raw HTML tables must skip code examples.
- Relative images go through the capability handle, resolving explicit `..` segments with
  `open_parent_dir` so sibling attachment folders work. Normal components still refuse symlink
  escapes. Absolute paths and `https:` are read directly.
  On POSIX, open with `O_NONBLOCK` before the file-type check or a named pipe hangs the preview
  forever.
- Task checkbox indexes must come from the syntax tree (`apps/desktop/src/tasks.ts`), never from
  counting regex matches per line: a `- [ ]` indented into a code block shifts every later index, so
  ticking one task edits another. In Live preview a task's `ListMark` and the space after it are
  hidden, not replaced, so the checkbox does not sit behind a literal `-`.
- `buildPreview` may bind only the renderer's own task checkbox: the first element child of a task
  `<li>` that carries `task-list-item-checkbox`. Any other `input` is left inert (or removed). A raw
  HTML `<input type="checkbox">` in the document is not a task, and binding it consumed an index so
  that the next click ticked a different line.
- Reading-mode task rows pull the checkbox into the list indent
  (`.rendered li > input[type="checkbox"] { margin-inline-start: -1.4em }`) and drop the bullet, so
  task text starts on the same column as ordinary list text.
- Block widgets (`.live-widget-block`) take their vertical spacing as **padding**, never margin:
  CodeMirror measures a block widget by its border box, so a margin is painted by the browser but
  absent from the height map, and every click below the widget resolves one line late.
- Fence labels use `languageName()` in `preview.ts` (`js` → JavaScript, `cpp` → C++, `yml` → YAML,
  unknown → capitalised). Do not put `text-transform` on the label; the corner shows the real name.
- Diagrams come from Pele, not mermaid.js. The theme is injected as `--pele-*` declarations inside
  the root `<svg>`'s `style` attribute, and the categorical palette maps `--pele-series-N` to the
  theme's `--series-1..8`.
- Themes use the native JSON v1 contract in `docs/themes.md` and `apps/desktop/themes/schema.json`; Obsidian CSS folders are no longer read. Every built-in defines all 31 color roles. A custom palette inherits one built-in of the same appearance; selected colors must be cleared on a theme switch so overrides do not leak into the next palette. Typography comes from editor preferences, independently of the palette.
- Keep the settings UI and preview processor behind dynamic imports: the empty editor must not load the settings chunk, DOMPurify, or the CSS parser. Verify with actual `performance.getEntriesByType('resource')`, not just emitted chunk names.
- On Windows, PDF uses WebView2 (`print.rs`), so keep `rdocx`'s native PDF route behind `cfg(not(target_os = "windows"))`. Accidentally compiling it added roughly 19 MB after size optimization, including 32 fallback fonts. Word and EPUB do not need that renderer. Non-Windows builds still need it for PDF.
- A plugin manifest's `browser: "chromium"` means Chromium-compatible rendering, not a managed
  download. The Playwright browser CDN can stall at zero bytes even when PyPI and Edge work; do not
  make first-time setup depend on that download. On every platform, browser plugins try the system
  Edge and Chrome channels and the host never installs a Playwright browser. A machine with neither
  browser reports an actionable export error.
- Do not write `session.json` until initial settings and session restoration have finished. A 500 ms save timer can otherwise replace the previous workspace with the empty welcome state while theme files are still loading. Resize listeners gated on readiness must include readiness in their effect dependencies.
- Windows-written JSON can start with a UTF-8 BOM (`EF BB BF`). Strip one leading BOM before parsing settings or native themes; `serde_json::from_str` otherwise rejects a valid file at line 1 column 1 and settings changes cannot save because they read the old file first. Preserve the existing values rather than replacing the file with defaults.
- Document styles (a `<style>` block or a `style` attribute) go through
  `apps/desktop/src/document-css.ts`: selectors are scoped under `.rendered`, `body`/`html`/`:root`
  are stripped, only typographic and box properties survive, and `url(`, `image-set(`, `expression(`,
  `javascript:`, `--*` and backslashes are refused; only `@media` is recursed. A selector that
  already starts at `.rendered` keeps its spelling only while its first combinator is a descendant
  or child (` `, `>`); a first `~`, `+` or `||` is dropped, because it would style the application's
  own siblings instead of the note. CSP already allows `style-src 'unsafe-inline'`, and the scope
  class lets the same rules serve Reading and Live widgets.
- Known limitations, not bugs to fix: relative and anchor links other than footnotes do not navigate; tables and fenced
  code nested inside quotes or lists still render as source in Live preview.

## Files, folders and sessions

### Opening files, and a single instance

- Windows and Linux deliver a file in `argv`; macOS delivers it as a system open event (and never
  puts it in `argv`). `mdeditor_open_argument` in `src/files.c` is the one place that decides which
  argument is a document (skips `argv[0]` and `-` options, requires an existing regular file and
  valid UTF-8); `core::argument_path` only marshals strings to it, with a 128 KiB buffer because
  Windows paths of 32767 UTF-16 units can exceed 32 KiB as UTF-8.
- macOS: `RunEvent::Opened { urls }` is `#[cfg(macos)]`, and the event can arrive before the page's
  listener exists. `main.rs` therefore both pushes the `OpenedFile` into `PendingFiles` and emits
  `open-file`; the page registers the listener first, then calls `take_pending_files`, so an early
  launch event is not lost and a late one is not applied twice (the tab is matched by file id).
- `tauri-plugin-single-instance` keeps one process: a second launch's command line goes to the
  callback in `main.rs`, which opens the path through `core::argument_path`, queues the result in
  `PendingFiles`, emits `open-file`, and `unminimize`/`show`/`set_focus`es the main window. The
  plugin's Linux side uses a session D-Bus connection, which every desktop provides.
- A file opened this way is a permanent tab: it must not be created as a preview tab, or the next
  single click in the sidebar silently replaces the note the user asked to open.
- Merge pending startup files as one batch; repeated state updates based on the same captured tabs
  discard all but the final file. A forwarded relative path uses the second process's working directory.

### The file tree and workspace operations

- The root file list belongs to `main.tsx`'s `folder.entries`. After writing a document through import, re-read `list_workspace` into that state before bumping `refresh`: bumping alone remounts the tree with stale root entries, although expanded subfolders re-list themselves.
- `Workspace::resolve` accepts existing entries only. For import name selection, resolve the parent
  directory and inspect candidate names there; a missing candidate is available, not occupied.
- Blank-tree click handling must ignore both rows and the inline name editor, or a click inside
  its input cancels naming.

- File creation, deletion, renaming and copying live in the C core (`src/files.c`), next to the
  document I/O: `mdeditor_create_directory`, `mdeditor_remove`, `mdeditor_rename`,
  `mdeditor_copy_file`. Rust resolves and validates the path, then calls them. Do not add a
  `std::fs` write path in the bridge — the same-name-refused, no-symlink rules must hold everywhere.
- Every one of them refuses an existing destination instead of replacing it (`MoveFileExW` with no
  flags; `renameat2(..., RENAME_NOREPLACE)` on Linux and `renamex_np(..., RENAME_EXCL)` on macOS,
  with the old `lstat` + `rename(2)` pair only as a fallback). The fallback is racy: a file created
  between the check and the rename is replaced, so do not use it on a platform that has an
  atomic no-replace rename.
- `src/files.c` has two branches and a Linux build only compiles one of them. A `char *` passed to a
  `wchar_t *` helper is a **warning** in C, so the Windows library built fine while every delete
  failed at runtime with "File operation failed". `CMakeLists.txt` now makes that diagnostic fatal
  (`/we4133` on MSVC, `-Werror=incompatible-pointer-types` elsewhere): keep it, and check the
  Windows build log for warnings when touching this file. The wide helpers (`remove_tree`) take
  `wchar_t *`; the public functions take UTF-8 and convert with `wide_path`.
- A recursive delete treats a symbolic link or junction as a leaf: POSIX walks with `lstat` and
  `unlink`, Windows checks `FILE_ATTRIBUTE_REPARSE_POINT`. Following it would delete a directory the
  user never selected.
- New names go through `validate_name` in `documents.rs` (one `Component::Normal`, so `..`, `/` and
  `\` are refused; Windows-forbidden `< > : " | ? *` are refused too, and a colon would otherwise
  create an alternate data stream). A file must keep a Markdown extension through create and rename,
  or the tree hides it and `open_workspace_document` refuses it; the page appends `.md` to a bare
  new-file name. `Workspace::resolve` keeps its own guard against `..` and symlinks.
- A mutation returns `MutationResult { affected_tabs, closed_ids }` (`#[serde(rename_all =
  "camelCase")]`, because Tauri does not rename return values). `affectedTabs` is a list, not one
  tab: renaming or moving a folder rebases every open tab under it with `Documents::rename_paths`
  (prefix rewrite). The page follows each new path, closes saved tabs for deleted files, and turns a
  *dirty* tab for a deleted file into an untitled draft rather than discarding its text.
- Dropping files from the system file manager goes through `getCurrentWindow().onDragDropEvent`.
  Tauri intercepts the OS drag with native handling, so the page never receives HTML5 drop events
  for external files; the payload's `position` is in **physical** pixels, so divide by
  `devicePixelRatio` and hit-test `[data-drop-parts]` inside `.tree-scroll`. Every directory's
  `<ul>` carries its own `data-drop-parts`; without that, `closest()` from a file row or blank space
  in a subfolder climbs to the root and moves the file to the top level. A private in-page drag
  (`application/x-mdeditor-parts`) is unaffected by that interception and carries the move.
- Dragging a row out sets `text/uri-list` with a `file:` address, which Linux and macOS copy. WebView2
  exposes no file drag to Explorer, so Windows relies on **Show in file manager**
  (`reveal_in_folder`: `explorer /select,`, `open -R`, `xdg-open` on the parent). The drag plugin's
  `onEvent` Channel reports `Cancel`; clear `dragOut` then, or a cancelled gesture makes the next
  external drag of that same path look like an internal move.
- The sidebar header buttons act on the branch whose row was last clicked (`selected`), else the
  active note's folder, else the root. Inline naming keeps the extension selected, commits on Enter
  and on blur (guarded so it runs once), and cancels on Escape. A file name with no extension gains
  `.md`; a rename carries the real `directory` flag (not always false), and a rename/move rebases
  `selected` so the header does not keep acting on the old path.
- `copy_into` stages every source under a hidden `.mdeditor-copy-*.tmp` name and only renames the
  batch into place after all copies succeeded, so a failed or duplicate-basename drop leaves nothing
  behind. The Windows copy loop must check `ReadFile`'s return value: treating `!= 0` as the only
  error test leaves a truncated file behind and reports success.
- On macOS, closing the window is not quitting: `onCloseRequested` maps to `closeWindow`, which
  saves and hides the webview; `RunEvent::Reopen` shows it again, and Cmd+Q / the application menu's
  Quit ends the process. The File menu owns Cmd+W for closing a tab; the Window menu's close command
  is Cmd+Shift+W. `bundle.fileAssociations` registers md/markdown/mdown/txt in the Windows installer
  and the macOS bundle (Open With and double-click); Linux launchers vary, and CI does not sign or
  notarise the macOS build.

### Session restore

- The editor can receive input while startup settings and documents are still loading. Merge restored
  tabs with the latest tabs, preserve the user's active edited/opened tab, and deduplicate by file id;
  never unconditionally replace the current tabs after an awaited startup operation.
- A manual save before closing must flush edits made during its pending write, even with autosave
  disabled. The Reading task boxes can still edit the document while the editor host is inert.
- The last state lives in `session.json` next to `settings.json` (`~/.mdeditor/` or the portable
  `.mdeditor/`), never inside the settings file. The C core enforces a 64 KiB bound, UTF-8 and an
  atomic replace (`mdeditor_session_read` / `mdeditor_session_write` in `src/files.c`); Rust only
  resolves the path (`config.rs`) and restores the window before the page is shown.
- `innerSize()` reports **physical** pixels and scales with DPR: on a 1.5 display a 1000×700 logical
  window saves as 1500×1050. Restore clamps to 520…16384 × 400…16384 and maximizes when recorded.
- Session window dimensions describe the last **normal** window (`normal: true`), never the
  maximized screen size. Preserve them while maximized; for a legacy maximized session without
  that marker, restore the configured normal size before maximizing.
- Set the non-macOS window's decorations before restoring its client size. Removing the native
  frame afterwards enlarged the saved client height by 43 physical pixels on each Windows restart.
- The `core:window:allow-inner-size` capability is required; without it `innerSize()` rejects and the
  whole save path is caught and dropped silently — the session file then never changes.
- A file named on the command line (or dropped, or opened through the OS) skips the remembered
  documents and folder but still applies the layout (sidebars, widths, window). A normal close of
  that run then overwrites the session with the new state.
- The folder tree is controlled from `main.tsx`: `expanded` is a set of `parts.join('\u0000')` keys
  and `Directory` loads its listing when the branch is open. Its effect must depend on that joined
  key, not on the `parts` array identity, and must read `parts`/`onError` through refs: a new array
  on every render restarts the effect, the cleanup cancels the pending listing, and the loading flag
  then blocks a new one, leaving the branch stuck on "Loading…".
- Folds are stored per file as heading line number plus the heading text; a fold is applied only
  when the line still holds that text and `sectionAt` finds a heading with a body, so an edited file
  does not fold the wrong section.
- Restore the active session file by its path after skipping unavailable files; its original index
  no longer addresses the same entry in the shortened list.

## Releases and hand-off

- Write changelog entries and GitHub release notes in English, including when the conversation is
  in Chinese.
- **Do not `git push` and do not create tags without an explicit instruction.** Local commits are fine.
- Bump all seven version fields: `CMakeLists.txt`, `apps/desktop/package.json`,
  `apps/desktop/package-lock.json` (two places), `apps/desktop/src-tauri/Cargo.toml`,
  `apps/desktop/src-tauri/Cargo.lock` (only the `mdeditor-desktop` entry — leave same-numbered
  third-party crates alone), `apps/desktop/src-tauri/tauri.conf.json`; then write `CHANGELOG.md`.
- **The user wants the portable package on the desktop**, built locally. Do not send them to GitHub
  and do not wait for CI: build on Windows, then copy the folder to
  `C:\Users\<user>\Desktop\mdeditor-v<version>-windows-x86_64\` with `mdeditor-desktop.exe`,
  `licenses/` (the MDEditor licence, `NOTICE.md`, and every file in `third_party/licenses/`,
  including the generated `DEPENDENCIES.txt`) and an empty `.mdeditor-portable` marker beside
  the executable. Portable copies store settings in the adjacent `.mdeditor/`; installers use
  `~/.mdeditor/` by default.
- When the user does ask for a release: commit, annotate `v<version>`, push `main` and the tag, watch
  the tag run for all four builds plus the release job, then rewrite the desktop copy from the
  Windows zip so what they launch is byte-identical to the published artefact.
- The licence resources are wired in `apps/desktop/src-tauri/tauri.conf.json` (`bundle.resources`)
  and `scripts/package.py`; `third_party/licenses/DEPENDENCIES.txt` is generated by
  `node scripts/licenses.mjs` (there is no `npm run licenses`).

- Plugin export actions appear in **File → Export** and in the editor's right-click **Export**
  submenu after PDF, EPUB and Word. Both lists use the same `working || welcome` disabled rules;
  keep the context submenu trigger and its entries disabled while no document is open or a job is
  running.
- Application shortcuts go through `appHotkey()`: Command is the primary modifier only on macOS
  and Control only on Windows/Linux. Shift+W closes the window (hides it on macOS), Cmd+Q quits,
  and the in-app macOS fallback File menu includes Quit because the native application menu may be
  unavailable. The global handler runs even while native menus exist; synchronous `perform()` busy
  guards and blocking options dialogs keep a delivered shortcut from acting twice.
- The macOS native menu is rebuilt when undo state, document state or modal dialogs change.
  `setAppMenu()` closes the previous menu after installation and closes a newly created menu if
  installation fails; without this every rebuild leaks native items and callback channels. A native
  menu bar remains reachable behind HTML modal dialogs, so document, edit, plugin and Settings items
  are disabled while `settingsOpen || pluginSelection`, while quit and close-window stay available.
  Export children also carry their own disabled state because a disabled submenu's children are not
  interactive through the in-app or native paths.
- Protocol v1 plugins own their actions and operation UI (manifest options, grouping, localization
  of options, preview pages) but cannot contribute arbitrary web UI, hooks or reorder the app's own
  chrome. The host places enabled import/transform actions in File and export actions in File → Export
  and the context Export submenu. Do not describe that protocol as an arbitrary UI extension API.
  Plugin export actions draw no icon in either Export menu; both reserve the 15px icon column with
  `.menu-icon` or `.context-icon` so their labels align with the built-in PDF/EPUB/Word rows.
- On Windows `Documents::path()` returns Rust's canonical verbatim path (`\\?\E:\...`). Pass
  `documents::display_path()` as a plugin's `sourceDir` and at native dialog, Explorer and
  frontend boundaries, and strip verbatim prefixes inside plugins before joining relative names:
  Windows does not normalize `..` under a verbatim path, so `../attachments/...` silently misses
  even though the directory exists. Strip only drive-absolute or case-insensitive UNC prefixes;
  leave volume-GUID namespaces intact, and do not apply this transformation on POSIX where a
  leading backslash is a literal filename character. Verify plugin exports with the verbatim
  source directory the installed app actually sends, not only a plain path.

## Definition of done

1. `git status --short` reviewed; every intended file listed, nothing accidental.
2. `npx tsc --noEmit`, `npx vitest run`, `npm run build` green in `apps/desktop`; `ctest` green for C
   changes; `cargo fmt --all -- --check` and `cargo test` when Rust changed.
3. The front end rebuilt, the Windows executable rebuilt, the desktop folder refreshed.
4. The claim in the summary backed by a measurement on the real surface, with the numbers quoted.
5. `CHANGELOG.md`, `README.md` and `AGENTS.md` updated when behaviour or hard-won knowledge changed.
6. Every instance the agent started is stopped; no scratch files outside `%TEMP%` or `build/`.

## Environment notes

- The `bash` tool is Windows MSYS: no node, no python, and `git` refuses to work because of dubious
  ownership. It can run `powershell.exe`, but its working directory is the UNC path — a PowerShell
  script that calls `Start-Process` must `Set-Location` to a local path first.
- `wsl` rewrites Windows paths in `command` to `/mnt/…`; a command that must pass a native Windows
  path (PowerShell, `cmd.exe`, the Vite/Cargo tools on Windows) needs `translatePaths: false`.
- WSL egress sometimes dies completely (`curl https://github.com` returns `000`) while Windows still
  has connectivity. Use Windows `git -c safe.directory='*'` with the proxy variables cleared
  (`HTTP_PROXY= HTTPS_PROXY= ALL_PROXY=`); `curl` needs `--ssl-no-revoke`. Cargo over a stalled
  Fastly connection may need `CARGO_HTTP_MULTIPLEXING=false CARGO_HTTP_TIMEOUT=30`.
- Never write scratch files into the user's home directory. Use `%TEMP%` or `build/` (gitignored),
  and `Stop-Process` any app instance you started. A cleanup call that also contains `rm -rf` in the
  same `wsl` command is rejected by the destructive-command guard; split it.
- The user sometimes uses a different Windows account (`20448`) and a different desktop folder;
  `licenses/` and `.mdeditor-portable` must travel with the portable exe.

- Windows native builds may hit MAX_PATH inside CMake/MSBuild when the temporary source root is long. Use a short directory junction under `%TEMP%` pointing only at the agent's own build tree, and remove the junction after building. Do not create an unexplained `subst` drive: it appears in the user's Explorer as a new disk.
