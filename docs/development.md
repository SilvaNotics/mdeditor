# Development

[Project overview](../README.md) · [User guide](user-guide.md) · [Theme guide](themes.md)

## Architecture

| Layer | Responsibility |
| --- | --- |
| `src/`, `include/mdeditor.h` | C17 library: UTF-8 validation, bounded file I/O, atomic saves, and MD4C Markdown rendering |
| `apps/cli/` | C command-line client using the same library |
| `apps/desktop/src-tauri/` | Rust/Tauri: native windows, dialogs, document and workspace state, imports, exports, and the C bridge |
| `apps/desktop/src/` | React and CodeMirror: editing, Markdown syntax, sanitized previews, settings, and themes |
| `themes/` | Native theme JSON Schema and example palette |
| `examples/` | A Markdown document for exercising the editor |
| `tests/` | C/CLI tests and an optional benchmark |
| `scripts/` | Packaging helper; generated archives go to `build/packages/` |
| `third_party/` | Third-party notices and shipped license texts |
| `.github/workflows/` | Four-platform builds, sanitizer tests, and release publishing |

The desktop and CLI share the C Markdown renderer. CodeMirror maintains a separate syntax tree for
editing. The desktop sanitizes the renderer's HTML and adds code highlighting, math, and diagrams;
these processors load on demand. Settings UI also loads when first opened.

Keep generated output under `build/`, `apps/desktop/dist/`, and `apps/desktop/src-tauri/target/`.
Keep user documentation in `docs/`; put theme assets in `themes/` and runnable examples in
`examples/`. Completed implementation plans and local probe results do not belong in shipped docs.
Repository-specific implementation and verification rules are in [AGENTS.md](../AGENTS.md).

## Prerequisites

- A C17 compiler and CMake 3.24 or later.
- Node.js 22.12–22.x or 24 or later, and npm.
- Stable Rust and Cargo.
- The [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system.
  Linux needs GTK 3 and WebKitGTK 4.1 development libraries. Windows needs the MSVC C++ build tools
  and WebView2; run native builds from a Visual Studio Developer Command Prompt.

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

After building the C targets above:

```sh
cmake --install build/release --config Release --prefix build/install
build/install/bin/mdeditor cat notes.md
build/install/bin/mdeditor render notes.md > notes.html
```

On Windows, the executable has the `.exe` extension. The `default` and `release` CMake presets use
Ninja. The core accepts regular UTF-8 files up to 16 MiB and limits rendered HTML to 64 MiB. `cat`
writes the original bytes; `render` writes a standalone HTML document. CLI HTML escapes raw HTML
and blocks embedded resources. Math and diagram definitions remain source text in CLI output.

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
and use home-directory settings by default; `.mdeditor-portable` is an opt-in user marker.

Windows PDF export uses WebView2. macOS and Linux use the native PDF renderer, so its dependencies
remain enabled on those platforms. Windows uses the shared WebView2 runtime; the installer can
download its bootstrapper when the runtime is absent.

## GitHub builds and releases

[Build and release](../.github/workflows/build.yml) runs C sanitizers and a native matrix for Linux
x86-64, Windows x86-64, macOS arm64, and macOS x86-64. Each native job tests the C core, frontend,
and Rust bridge. Pushes to `main` also build installers and portable archives, available as workflow
artifacts. A manual run on `main` without `release_run_id` builds fresh packages as well.

For a release, keep all version fields synchronized: the CMake project, desktop `package.json`,
both package-lock entries, the desktop entry in `Cargo.toml` and `Cargo.lock`, and `tauri.conf.json`.
Update [CHANGELOG.md](../CHANGELOG.md), commit, and create an annotated `vMAJOR.MINOR.PATCH` tag on
that commit. A matching tag publishes eight files after all four native builds pass.

To publish the artifacts of an existing successful `main` build, run the workflow on `main` with
that build's `release_run_id`. Its commit must match the version tag. Builds are unsigned; macOS
packages are not notarized.
