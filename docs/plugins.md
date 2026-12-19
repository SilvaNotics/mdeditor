# Document plugins

[Project overview](../README.md) · [User guide](user-guide.md) · [Development](development.md)

MDEditor discovers local plugins that import files, export documents or propose edits to Markdown.
Install a plugin ZIP in **Settings → Plugins**, then enable it. Desktop prepares a private
Python runtime and installs each plugin's pinned dependencies on demand. Browser-based plugins use
a Chromium-compatible browser already installed on the machine: Microsoft Edge or Google Chrome.
MDEditor does not download a separate Chromium. The first setup needs internet access for those
Python dependencies and can take several minutes. Use **Manage →
Repair environment** to retry setup. Earlier per-plugin Python overrides can be cleared with
**Use managed environment**. Enabled actions appear in **File** or **File → Export**. Plugin
export actions also appear in the editor's right-click **Export** submenu after PDF, EPUB and Word.

Plugins run with your user permissions. Enable code from a source you trust. Updates must be
enabled again. Remove and replace operations refuse a busy plugin. Plugins, their virtual
environments, and the shared runtime and download cache live under `~/.mdeditor/plugins/`, or
`.mdeditor/plugins/` beside a portable application. Removing a plugin removes its environment.
The shared runtime stays available for other plugins. Opening a workspace does not search it for
plugins.

The official plugin collection is a separate `mdeditor-plugins` repository. Paper PDF is its first
plugin. It provides single- and double-column academic layouts and previews the exact PDF used by
Save As. MDEditor, including its portable archives, ships the host but no external plugins.

## CLI

```sh
mdeditor plugin configure /absolute/path/to/python
mdeditor plugin install example.zip
mdeditor plugin list
mdeditor plugin enable org.example.documents
mdeditor plugin run org.example.documents:uppercase input.md -o output.md
mdeditor plugin disable org.example.documents
mdeditor plugin remove org.example.documents
```

Use `install --replace` to replace an installed ZIP, `interpreter <id> <absolute-python-path>` to
set a plugin's interpreter, or `interpreter <id>` to reset it. The host interpreter is stored in
`plugins/python-path`. The absolute `MDEDITOR_PLUGIN_PYTHON` environment variable takes precedence.
The CLI prefers the shared runtime already prepared by Desktop in the same data directory.
On POSIX it can use `python3` from `PATH` if you use plugins without managed dependencies. `run` accepts `--options options.json`
and requires `--force` to overwrite an existing output. `list` returns a JSON object with plugin
manifests, enablement and discovery errors. All other successful commands exit 0 and failures print
a diagnostic on stderr. The TUI uses no plugins during editing.

## Author a plugin for protocol v1

Put `manifest.json` and `entry.py` at the root of your ZIP. Supporting files may be included under
relative paths. See the [manifest schema](../support/plugins/manifest.schema.json). The installer
accepts up to 1,024 archive entries and 128 MiB compressed and expanded. It rejects symlinks,
absolute or parent paths, ambiguous Windows filenames, and duplicate paths. For Python dependencies,
include a root `pyproject.toml` and its committed `uv.lock`. Declare runtime dependencies in
`[project].dependencies`; keep development tools in a non-default group. The host's private `uv`
syncs locked dependencies into that plugin's `.venv` without installing packages into the user's
Python or system environment. A plugin with no Python dependencies can omit both files. Include
`browser: "chromium"` in the manifest when the plugin needs Chromium-compatible HTML-to-PDF
printing. Plugins should try the system-installed Microsoft Edge and Google Chrome channels
(`channel="msedge"` and `channel="chrome"`) on every platform. The host never downloads a managed
browser; a machine with neither browser reports that export is unavailable. On Linux the browser
still needs system shared libraries. The existing
per-plugin interpreter override still runs the selected interpreter
directly; the managed `uv` environment never modifies that interpreter. The host does not run
package build or operating-system setup commands.

A small manifest looks like this:

```json
{
  "apiVersion": 1,
  "id": "org.example.documents",
  "name": "Example document tools",
  "version": "1.0.0",
  "actions": [{
    "id": "uppercase",
    "title": "Uppercase Markdown",
    "kind": "transform",
    "options": [{"id": "trim", "label": "Trim surrounding whitespace", "type": "boolean", "default": false}]
  }]
}
```

Plugin IDs are lowercase reverse-domain-style identifiers; each action and option has a unique ID
within its parent. Actions have one of these kinds:

| Kind | Input | Output |
| --- | --- | --- |
| `import` | User-selected regular file; `extensions` lists supported lowercase extensions | UTF-8 Markdown, opened in a new draft |
| `export` | Current Markdown snapshot in desktop or requested file in CLI | File of the declared `extension` |
| `transform` | Current Markdown snapshot in desktop or requested file in CLI | UTF-8 Markdown, shown as proposed changes before applying |

Options are `string`, `multiline`, `integer` (optional inclusive `min` / `max`), `boolean`, or
`choice` (a list of `{ "value": "…", "label": "…" }`). Each can declare `default`. Values are
validated by the host. `optionGroups` optionally lists `{ "label": "…", "fields": ["optionId"] }`
objects in display order. List any option at most once. Ungrouped options follow in declaration
order. Groups, options and choice items can supply `labels` such as `{ "zh": "版式" }`.
The desktop uses an exact locale match or falls back to `label`. Grouping and translation leave
option IDs and values unchanged. An absent option without a default is omitted. `prepare: true` lets the
plugin supply defaults for a particular input. For PDF export, `preview: true` opts in to the page
viewer.

Within protocol v1 a plugin controls its actions, localized option forms, progress, warnings,
preview pages and output files. It does not contribute arbitrary web views, toolbar or menu
layout, shortcuts, theme overrides, native editor hooks or commands in other parts of MDEditor:
the host places enabled import and transform actions in **File**, and export actions in
**File → Export** and the editor's right-click **Export** submenu. Custom web UI and native editor
hooks would require a separate protocol version or extension.

### Process and messages

For each operation, the host starts `entry.py` in an isolated interpreter with UTF-8 mode and the
private job directory as working directory. Adjacent helper assets can be located from `__file__`.
To import adjacent Python modules, explicitly add the directory of the trusted `entry.py` to
`sys.path`, or install helpers into the plugin environment. Read one JSON line from stdin and write
one UTF-8 JSON object per stdout line. Use stderr for logs. The child must exit after sending a
terminal response. A timeout, cancellation or shutdown terminates the supervised process tree.

Every request has `apiVersion: 1`, `action` (the manifest action ID), `operation`, `locale`,
`options`, and `input: { path, name, sourceDir }`. `path` is an absolute path to the host's snapshot;
`name` is the original display filename; `sourceDir` is the original directory or `null` for drafts.
Treat the input as read-only. Use `sourceDir` to resolve explicitly supported attachments. On import,
the selected file is copied into the job directory before invocation. Each request has one operation:

| Operation | Extra request fields | Success payload |
| --- | --- | --- |
| `prepare` | None | `{"defaults": {…}}` with option IDs and values |
| `run` | `output`, an absolute destination in the job directory | `{}` or `{"warnings":["…"]}`. For paged export include `pages`, a positive integer |
| `preview` | `artifact`, `page` (1-based), and `output` | `{}` after writing PNG bytes at `output` |

The host merges manifest defaults, `prepare` defaults, then user overrides. A run writes only the
intermediate artifact. A paged run writes a PDF and `preview` renders the requested page from that
artifact. The host uses the same intermediate file when saving. Desktop disables Save As when
options change until another successful render. Conversion only applies if the original snapshot
still matches the open document. The host manages final paths and cleans up its job files.

An operation can report progress with `{"type":"progress","percent":50}`. End with
`{"type":"result","data":{…}}` or `{"type":"error","code":"example-error","message":"Details for the user"}`.
Flush progress when writing it. The limits are 1 MiB per line, 512 response lines, 16 MiB for
Markdown output or a PNG, 128 MiB for import and export files, and timeouts of 15 s for prepare,
120 s for run and 30 s for preview. Keep any spawned processes supervised by the entry point.

```python
import json
import sys
from pathlib import Path

request = json.loads(sys.stdin.readline())
text = Path(request['input']['path']).read_text(encoding='utf-8')
if request['options'].get('trim'):
    text = text.strip()
Path(request['output']).write_text(text.upper(), encoding='utf-8')
print(json.dumps({'type': 'result', 'data': {}}), flush=True)
```

Test first with `mdeditor plugin run`, then test enablement and the generated form in the desktop.
Changing the protocol version requires explicit support by both the host and the plugin. Package
versions let users identify the installed code independently of the protocol version.
