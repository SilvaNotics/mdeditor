# Changelog

## v0.2.0

- Open Markdown folders in a file sidebar and keep multiple documents in tabs with separate undo history, cursor positions, and viewing modes.
- Navigate headings in the outline. Edit formatted Markdown inline, switch to Markdown source, or read without modifying the document.
- Automatically save named documents and flush pending edits on close. Stop when a disk change is detected so edits can be saved separately.
- Use the Edit menu for formatting, undo and redo, and find and replace.
- Change the interface language and select built-in or custom themes in Settings. Import Obsidian color and typography variables from its standard theme folders.
- Initialize a shared `.mdeditor` configuration directory. Portable archives initialize it beside the app at first launch.

## v0.1.1

- Limit document reads, saves, and rendering to 16 MiB of input and 64 MiB of generated HTML. Reject non-regular files when opening documents.
- Limit local image loading to 64 requests and 32 MiB of image file data per preview.
- Update MD4C to 0.6.0 and apply the KaTeX dependency security update.
- Build portable archives for Linux, macOS, and Windows. CI checks a 20,000,000-byte size limit for each archive.
