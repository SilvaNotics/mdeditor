# Changelog

## v0.2.12

- Stop the first-frame stylesheet from breaking the app. The boot colours were an inline style block, and the bundler hashes inline blocks into the content security policy; a hash makes browsers ignore `'unsafe-inline'`, so every style applied at runtime was dropped — CodeMirror's own theme (which is why the editor and Source mode collapsed) and the theme variables written from JavaScript (which is why imported and custom themes stopped changing anything). The rules now live in `apps/desktop/public/boot.css` and no inline block is left in the document.
- Pin the window frame with `position: fixed; inset: 0` instead of `100vh`/`100dvh`, so the frame always matches the visible window whatever the webview reports for viewport units.

## v0.2.11

- Toggle the task the preview actually drew. The checkbox order now comes from the Markdown tree instead of a line scan, so a checklist indented into a code block no longer shifts every later toggle onto the wrong line.
- Make preview links work in Reading: a click or Enter opens the address, while Live preview keeps Ctrl/Command-click so a plain click can still put the cursor in the link.
- Let the copy button on a code block in Live preview be clicked: the widget no longer moves the cursor out from under the pointer while the button is pressed.
- Run the save confirmation for the macOS menu's Quit item instead of ending the process directly, so an unsaved draft cannot be lost that way.
- Open absolute-path images without blocking: the file is opened non-blocking before its type is checked, so a named pipe can no longer hang the preview.
- Repaint the reading pane and its diagrams when the theme changes, keying the diagram cache on the resolved palette so custom and imported themes are picked up too.
- Take the frame height from the viewport itself (`100dvh`) so no missing height rule can collapse the interface, and drop the divider line above the status bar.

## v0.2.10

- Give the React root the height its child needs, so the app frame fills the window again. v0.2.9 pinned the frame to the viewport but the root element in between had no height, which collapsed the whole interface into a strip at the top of the window.

## v0.2.9

- Pin the window frame to the viewport: only the panes scroll, so a long document no longer drags the title bar, the file tree, the outline and the status bar along when it is scrolled.
- Keep a pane's scroll to itself (overscroll containment) so reaching an end does not chain the gesture to the window.
- Load images written with an absolute Windows path. The renderer percent-encodes the backslashes, which made the sanitizer read `E:` as an unknown scheme and drop the address before the loader ever saw it.
- Reject whitespace inside a preview link before handing it to the platform opener, so the handler receives exactly the URL that was checked.

## v0.2.8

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

## v0.2.7

- Reject a save when the file was written after the disk check, and still save when only its timestamp moved.
- Decline to display a preview whose rendered markup exceeds 16 MiB and report the limit instead.
- Flush the parent directory after a save on Linux and macOS so a completed save survives a power loss.
- Skip imported Obsidian values that reference variables the editor does not define.
- Check that every interface message is translated for all six languages.
- Draw the window frame in the editor theme: a top bar spanning the window with the sidebar toggle in the top-left corner, File and Edit next to it, the tabs in the middle, and the window buttons on the right, plus a full-width status bar. On macOS the application menu is installed in the menu bar and the traffic lights stay native.
- Show preview images that reference an absolute path or an `https://` URL.
- Open http, https, and mailto links from the preview in the system browser.
- Color Mermaid diagrams with the current theme so they stay readable on every palette.

## v0.2.5

- Match the native Windows title bar to the editor theme, style scrollbars, and let users resize sidebars and close the open folder.
- Highlight supported fenced code languages in Live Preview and Reading.
- Render supported inline and block HTML in previews with a restricted set of tags and attributes.
- Use the WebView2 download bootstrapper for the Windows installer and enforce the 20 MB limit on installers and portable archives.
- Update the icon in the Markdown preview example.

## v0.2.1

- Build a portable archive and installer for Linux x86-64, Windows x86-64, macOS Apple Silicon, and macOS Intel. Publish all eight packages when a version tag passes CI.
- Update the Vitest development dependency to address published advisories.

## v0.2.0

- Open Markdown folders in a file sidebar and keep multiple documents in tabs with separate undo history, cursor positions, and viewing modes.
- Navigate headings in the outline. Edit formatted Markdown inline, switch to Markdown source, or read without modifying the document.
- Automatically save named documents and flush pending edits on close. Stop when a disk change is detected so edits can be saved separately.
- Use the Edit menu for formatting, undo and redo, and find and replace.
- Change the interface language and select built-in or custom themes in Settings. Import Obsidian color and typography variables from its standard theme folders.
- Initialize a shared `.mdeditor` configuration directory. Portable archives initialize it beside the app at first launch.
- Replace the desktop application icon.

## v0.1.1

- Limit document reads, saves, and rendering to 16 MiB of input and 64 MiB of generated HTML. Reject non-regular files when opening documents.
- Limit local image loading to 64 requests and 32 MiB of image file data per preview.
- Update MD4C to 0.6.0 and apply the KaTeX dependency security update.
- Build portable archives for Linux, macOS, and Windows. CI checks a 20,000,000-byte size limit for each archive.

## v0.1.0

- Add the C17 Markdown and file I/O library, the `mdeditor cat` and `mdeditor render` commands, and a cross-platform Tauri desktop editor with Markdown, math, and diagram previews.
