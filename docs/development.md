# Development

[Project overview](../README.md) · [User guide](user-guide.md) · [Theme guide](themes.md)

## Architecture

| Layer | Responsibility |
| --- | --- |
| `src/`, `include/mdeditor.h` | C17 library: UTF-8 validation, bounded file I/O, atomic saves, and MD4C Markdown rendering |
| `apps/cli/src/`, `apps/cli/include/` | Pure C Vim editor, terminal layout, and command-line client; built by `apps/cli/CMakeLists.txt` |
| `apps/desktop/src-tauri/` | Rust/Tauri: native windows, dialogs, document and workspace state, imports, exports, and the C bridge |
| `apps/desktop/src/` | React and CodeMirror: editing, Markdown syntax, sanitized previews, settings, and themes |
| `apps/desktop/themes/` | Native theme JSON Schema and example palette |
| `support/plugins/` | Shared optional Python plugin host, manifest schema, and contract tests |
| `examples/` | A Markdown document for exercising the editor |
| `tests/` | C/CLI tests and an optional benchmark |
| `scripts/` | Packaging helper; generated archives go to `build/packages/` |
| `third_party/` | Third-party notices and shipped license texts |
| `.github/workflows/` | Four-platform builds, sanitizer tests, and release publishing |

The desktop and CLI HTML export share the C MD4C renderer and file I/O library. Rust's build script
links that static library, and `src-tauri/src/core.rs` calls its C ABI through FFI. The CLI links it
directly from C. CodeMirror maintains the desktop editing tree; the terminal editor uses the
Tree-sitter Markdown block and inline C grammars for layout and source positions. The desktop
sanitizes HTML and adds code highlighting, math, and diagrams; these processors and Settings load
on demand.

Keep generated output under `build/`, `apps/desktop/dist/`, and `apps/desktop/src-tauri/target/`.
Keep user documentation in `docs/`; put theme assets in `apps/desktop/themes/` and runnable examples in
`examples/`. Completed implementation plans and local probe results do not belong in shipped docs.
Repository-specific implementation and verification rules are in [AGENTS.md](../AGENTS.md).

## Prerequisites

- A C17 compiler and CMake 3.24 or later.
- For the interactive CLI: a POSIX terminal, UTF-8 locale, and wide-character ncurses development
  files (`sudo apt install libncurses-dev` on Debian/Ubuntu; system ncurses on macOS).
- Python 3 is optional for real-terminal CLI integration tests. The desktop editor manages its
  own Python for plugins. The standalone host requires Python 3.10 or newer. Run `python3 -m unittest discover -s support/plugins -v` to
  test the shared protocol without installing external plugins.
- Node.js 22.12–22.x or 24 or later, and npm.
- Stable Rust and Cargo.
- The [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system.
  Linux needs GTK 3 and WebKitGTK 4.1 development libraries. Windows needs the MSVC C++ build tools
  and WebView2; run native builds from a Visual Studio Developer Command Prompt.

Node, Rust and Tauri are needed for the desktop; the CLI builds with the C toolchain alone.
CMake downloads a pinned MD4C source archive on first configure. For an offline C build, pass
`-DFETCHCONTENT_SOURCE_DIR_MD4C=/absolute/path/to/md4c`. For the Tauri bridge, set
`MDEDITOR_MD4C_SOURCE_DIR` to the same source directory.

## Run the desktop editor

From `apps/desktop/`:

```sh
npm ci
npm run tauri dev
```

`npm run dev` starts only the Vite frontend. Native file dialogs, saving, and workspace operations
require the Tauri app.

## Run checks

From the repository root, build and test the C core and CLI:

```sh
cmake -S . -B build/release -DCMAKE_BUILD_TYPE=Release
cmake --build build/release --config Release
ctest --test-dir build/release -C Release --output-on-failure
```

From `apps/desktop/`, test and build the frontend, then check the native bridge:

```sh
npm ci
npx tsc --noEmit
npx vitest run
npm run build
cargo fmt --all --manifest-path src-tauri/Cargo.toml -- --check
cargo test --release --features custom-protocol --locked --manifest-path src-tauri/Cargo.toml
```

The MinerU integration test requires live credentials and is ignored by default. Tests and builds
do not replace UI verification: test the built app's settings, modes, and scroll containers. A
Chromium run with simulated platform values verifies frontend branches; native WebView and system
integration behavior require the corresponding operating system.

## Build and use the CLI

The CLI is distributed as source for manual compilation; desktop release archives do not include it.
Build the CLI on its own, or use the repository build in **Run checks**:

```sh
cmake -S apps/cli -B build/cli -DCMAKE_BUILD_TYPE=Release
cmake --build build/cli --parallel
ctest --test-dir build/cli --output-on-failure
build/cli/mdeditor notes.md
cmake --install build/cli --prefix build/install
build/install/bin/mdeditor view notes.md
build/install/bin/mdeditor cat notes.md
build/install/bin/mdeditor render notes.md > notes.html
build/install/bin/mdeditor render --format terminal --width 80 notes.md
```

`MDEDITOR_CLI_TUI` defaults to `ON` on POSIX and `OFF` on Windows. On Windows the executable has the
`.exe` extension and provides `cat` and HTML `render`; use WSL for interactive editing. Pass
`-DMDEDITOR_CLI_TUI=OFF` for a command-only build, or `-DMDEDITOR_BUILD_CLI=OFF` to a root build for
the core alone. The Tauri bridge disables CLI building and discovers none of its dependencies.

The interactive build downloads SHA256-checked sources for utf8proc **v2.10.0**, Tree-sitter
**v0.25.10**, and tree-sitter-markdown **v0.5.3**. It compiles the generated grammar C directly;
no grammar generator runs. To use local sources offline, add these configure options alongside
the MD4C override above:

```sh
-DFETCHCONTENT_SOURCE_DIR_UTF8PROC=/absolute/path/to/utf8proc
-DFETCHCONTENT_SOURCE_DIR_TREE_SITTER=/absolute/path/to/tree-sitter
-DFETCHCONTENT_SOURCE_DIR_TREE_SITTER_MARKDOWN=/absolute/path/to/tree-sitter-markdown
```

The CMake install puts dependency notices in `share/mdeditor/licenses/`. Wide ncurses is linked
from the operating system. The `default` and `release` presets use Ninja. CTest covers core I/O,
legacy output, Vim editing, Markdown layout/source maps, commands, and (with Python) real PTY input,
resize, job control, and terminal restoration. Editor and layout checks remain active in Release
builds.

The core accepts regular UTF-8 files up to 16 MiB and limits rendered HTML to 64 MiB. `cat` writes
the original bytes; default `render` writes a standalone HTML document. CLI HTML escapes raw HTML
and blocks embedded resources. Terminal output formats text, tables, and lists; images retain
descriptions and destinations, and math and diagram definitions remain source text. See the
[user guide](user-guide.md#terminal-editor) for Vim commands and view behavior.

## Package the desktop app

Run the command for the host from `apps/desktop/`. Build macOS arm64 and x86-64 packages on the
corresponding Mac or GitHub runner.

| Host | Command |
| --- | --- |
| Linux | `npm run tauri build -- --bundles deb --ci -- --locked` |
| macOS | `npm run tauri build -- --bundles app,dmg --ci -- --locked` |
| Windows | `npm run tauri build -- --bundles nsis --ci -- --locked` |

The Tauri build generates `third_party/licenses/DEPENDENCIES.txt` with
`apps/desktop/scripts/licenses.mjs` and includes it with the license resources. To regenerate it
separately, run `node scripts/licenses.mjs` from `apps/desktop/`.

From the repository root:

```sh
python scripts/package.py --installer
```

Use `python3` where required. The script collects the installer and creates a portable archive in
`build/packages/`. Each output is limited to 80,000,000 bytes. Portable archives include licenses
and a `.mdeditor-portable` marker beside the executable or app bundle. Native installers do not
include the marker and use home-directory settings by default.

Windows PDF export uses WebView2. macOS and Linux use the native PDF renderer, so its dependencies
remain enabled on those platforms. Windows uses the shared WebView2 runtime; the installer can
download its bootstrapper when the runtime is absent.

## GitHub builds and releases

[Build and release](../.github/workflows/build.yml) runs C sanitizers and a native matrix for Linux
x86-64, Windows x86-64, macOS arm64, and macOS x86-64. Each native job tests the C core, frontend,
and Rust bridge. Pushes to `main` also build installers and portable archives, available as workflow
artifacts. A manual run on `main` without `release_run_id` builds fresh packages as well.

Release notes are written in English and extracted from the matching version in `CHANGELOG.md`.
On macOS, CI uses `scripts/hdiutil.sh` to retry busy disk-image detach operations while Tauri
vendors the older create-dmg helper. Other disk errors still fail the build.

For a release, keep all version fields synchronized: the CMake project, desktop `package.json`,
both package-lock entries, the desktop entry in `Cargo.toml` and `Cargo.lock`, and `tauri.conf.json`.
Update [CHANGELOG.md](../CHANGELOG.md), commit, and create an annotated `vMAJOR.MINOR.PATCH` tag on
that commit. A matching tag publishes eight files after all four native builds pass.

To publish the artifacts of an existing successful `main` build, run the workflow on `main` with
that build's `release_run_id`. Its commit must match the version tag. Builds are unsigned; macOS
packages are not notarized.
