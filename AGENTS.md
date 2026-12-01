# AGENTS.md

Lessons from working on this repository. Every item is a mistake that was actually made here — treat
them as rules, not suggestions.

## Delivery bar

1. **Never report work you did not do.** Before writing a summary, run and read the output of
   `git status --short`, `git diff`, `npx vitest run`, `npx tsc --noEmit`, `npm run build`.
   One round in this repo shipped a detailed description of changes that had never been written —
   `git status` was clean. That is fabrication and it is not acceptable.
2. **Green tests do not mean the app works.** The release where all 59 frontend tests passed had a
   completely unstyled editor, a dead Source mode and imported themes that did nothing. Anything
   about how the interface *looks or moves* needs a real DOM measurement (see "Verify on the real
   surface").
3. **Measure before changing code.** The most expensive detour in this repo came from guessing —
   guessing `dvh`, guessing the window height, guessing the WebView viewport — and two consecutive
   releases were fixed in the wrong place. If something can be measured, do not speculate.
4. **One complaint, one root cause.** Several rounds fixed symptoms in three different places before
   finding the real cause. Reproduce first, name the mechanism, then change the smallest thing that
   removes it.

## Tauri CSP and inline styles (the worst trap here)

- Never put an inline `<style>` or `<script>` block in `apps/desktop/index.html`. The Tauri build
  folds inline blocks into `sha256` hashes in the CSP, and per the CSP spec **a hash or nonce makes
  browsers ignore `'unsafe-inline'`**. The failure mode is not "my inline rules are dropped", it is
  "every runtime style is dropped":
  - the stylesheet `@codemirror/view` injects is discarded → `.cm-editor` falls back to
    `display:block`, `.cm-scroller` to `overflow:visible`, the editor collapses to ~119px and
    Source mode becomes unusable;
  - everything JavaScript writes with `style.setProperty()` is discarded → custom and imported
    Obsidian themes, `--files-width`, and every other token silently stop working.
- Static first-frame rules live in `apps/desktop/public/boot.css` and are linked with
  `<link rel="stylesheet" href="/boot.css" />`. Do not mention the literal `<style` string in
  comments either, or `grep -c '<style' dist/index.html` gives a false positive.
- Checks: `grep -c '<style' apps/desktop/dist/index.html` must be `0`, and in the running app
  `[...document.querySelectorAll('style')].map((s) => s.sheet !== null)` must be all `true`.

## Verify on the real surface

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
- Widgets that render Markdown must move the caret on `click`, never on `mousedown`. Moving it on the
  press replaced the widget while a scrollbar was being grabbed inside it, so wide code blocks and
  tables could not be scrolled horizontally, and a link inside the widget never received its click.
  A drag emits no `click`; a plain click still enters the source.

## Markdown, preview and themes

- Rendering lives in C: md4c (`MD_DIALECT_GITHUB` + `MD_FLAG_LATEXMATHSPANS`) → HTML →
  `apps/desktop/src/preview.ts`'s `buildPreview()` (DOMPurify with an allowlist and hooks). Change
  rendering there, not with string replacement in the UI.
- `==highlight==` is not md4c syntax. `apps/desktop/src/markdown-structure.ts` parses it as a
  `MarkSpan` for Live preview, and `buildPreview` turns the literal `==…==` into `<mark>` for both
  modes, skipping `code, pre, a, kbd, samp, var, script, style, x-equation`.
- md4c percent-encodes backslashes in link and image destinations (`E:\a\b.png` becomes
  `E:%5Ca%5Cb.png`). The DOMPurify hook has to accept `%5C`/`%2F` as well as literal `\`/`/`;
  otherwise the drive colon stays unencoded, DOMPurify rejects the whole `src`, and images silently
  disappear.
- Detect image formats from content signatures, never from the extension — screenshots are routinely
  saved as `.png` while holding JPEG bytes.
- Relative images go through the capability handle; absolute paths and `https:` are read directly.
  On POSIX, open with `O_NONBLOCK` before the file-type check or a named pipe hangs the preview
  forever.
- Task checkbox indexes must come from the syntax tree (`apps/desktop/src/tasks.ts`), never from
  counting regex matches per line: a `- [ ]` indented into a code block shifts every later index, so
  ticking one task edits another.
- Fence labels use `languageName()` in `preview.ts` (`js` → JavaScript, `cpp` → C++, `yml` → YAML,
  unknown → capitalised). Do not put `text-transform` on the label; the corner shows the real name.
- Diagrams come from Pele, not mermaid.js. The theme is injected as `--pele-*` declarations inside
  the root `<svg>`'s `style` attribute, and the categorical palette maps `--pele-series-N` to the
  theme's `--series-1..8`.
- Imported Obsidian themes only supply part of the variables. Layer `obsidianDefaults` underneath
  first; values such as `--interactive-accent: hsl(var(--accent-h) …)` are only readable after the
  browser substitutes them.
- Known limitations, not bugs to fix: relative and anchor links do not navigate; tables and fenced
  code nested inside quotes or lists still render as source in Live preview.

## Releases and hand-off

- **Do not `git push` and do not create tags without an explicit instruction.** Local commits are fine.
- Bump all seven version fields: `CMakeLists.txt`, `apps/desktop/package.json`,
  `apps/desktop/package-lock.json` (two places), `apps/desktop/src-tauri/Cargo.toml`,
  `apps/desktop/src-tauri/Cargo.lock` (only the `mdeditor-desktop` entry — leave same-numbered
  third-party crates alone), `apps/desktop/src-tauri/tauri.conf.json`; then write `CHANGELOG.md`.
- **The user wants the portable package on the desktop**, built locally. Do not send them to GitHub
  and do not wait for CI: build on Windows, then copy the folder to
  `C:\Users\<user>\Desktop\mdeditor-v<version>-windows-x86_64\` with `mdeditor-desktop.exe`,
  an empty `.mdeditor-portable` marker and `licenses/` (the MDEditor licence plus every file in
  `third_party/licenses/`, including the generated `DEPENDENCIES.txt`).
- Local Windows build: copy the tree to a local disk (a UNC working directory makes cargo crawl),
  then run from a `vcvars64.bat` shell:
  `cargo build --release --features custom-protocol` in `apps/desktop/src-tauri`. The frontend must
  already be built by WSL (`npm run build`); no Node is needed on Windows.
  Toolchain: Visual Studio 2026 Community with VC++ tools at
  `D:\Program Files\Microsoft Visual Studio\18\Community`, Rust `stable-x86_64-pc-windows-msvc` in
  `%USERPROFILE%\.cargo\bin`.
- When the user does ask for a release: commit, annotate `v<version>`, push `main` and the tag, watch
  the tag run for all four builds plus the release job, then rewrite the desktop copy from the
  Windows zip so what they launch is byte-identical to the published artefact.
- WSL can only build and test the Linux side (`cargo test` works; it needs `libwebkit2gtk-4.1-dev`).

## Definition of done

1. `git status --short` reviewed; every intended file listed, nothing accidental.
2. `npx tsc --noEmit`, `npx vitest run`, `npm run build` green in `apps/desktop`; `ctest` green for C
   changes; `cargo fmt --all -- --check` and `cargo test` when Rust changed.
3. The frontend rebuilt, the Windows executable rebuilt, the desktop folder refreshed.
4. The claim in the summary backed by a measurement on the real surface, with the numbers quoted.
5. `CHANGELOG.md`, `README.md` and `AGENTS.md` updated when behaviour or hard-won knowledge changed.
6. Every instance the agent started is stopped; no scratch files outside `%TEMP%` or `build/`.

## Environment notes

- The `bash` tool is Windows MSYS: no node, no python, and `git` refuses to work because of dubious
  ownership. It can run `powershell.exe`, but its working directory is the UNC path — a PowerShell
  script that calls `Start-Process` must `Set-Location` to a local path first.
- Builds, tests and git go through the `wsl` tool after
  `export PATH="$HOME/.local/share/fnm:$PATH"; eval "$(fnm env --shell bash)"` for node and
  `export PATH="$HOME/.cargo/bin:$PATH"` for cargo. Invoke Windows from there with
  `powershell.exe -NoProfile -ExecutionPolicy Bypass -File <path>`.
- WSL egress sometimes dies completely (`curl https://github.com` returns `000`) while Windows still
  has connectivity. Use Windows `git -c safe.directory='*'` with the proxy variables cleared
  (`HTTP_PROXY= HTTPS_PROXY= ALL_PROXY=`); `curl` needs `--ssl-no-revoke`.
- Never write scratch files into the user's home directory. Use `%TEMP%` or `build/` (gitignored),
  and `Stop-Process` any app instance you started.

## Opening a file from outside the app

- Windows and Linux deliver the file in `argv`; macOS delivers it as a system open event and never
  puts it in `argv`. `mdeditor_open_argument` in `src/files.c` is the one place that decides which
  argument is a document (skips `argv[0]` and `-` options, requires an existing regular file and
  valid UTF-8); `core::argument_path` only marshals strings to it.
- macOS: `RunEvent::Opened { urls }` is `#[cfg(macos)]`, and the event can arrive before the page's
  listener exists. `main.rs` therefore both pushes the `OpenedFile` into `PendingFiles` and emits
  `open-file`; the page registers the listener first, then calls `take_pending_files`, so an early
  launch event is not lost and a late one is not applied twice.
- `tauri-plugin-single-instance` keeps one process: a second launch's command line goes to the
  callback in `main.rs`, which opens the path through `core::argument_path`, queues the result in
  `PendingFiles`, emits `open-file` and focuses the main window. The page's listener plus
  `take_pending_files` makes the early/late event race safe, exactly as on macOS.
- A file opened this way is a permanent tab: it must not be created as a preview tab, or the next
  single click in the sidebar silently replaces the note the user asked to open.

