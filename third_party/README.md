# Third-party notices

MDEditor distributes the following components. The files in `licenses/` are shipped verbatim inside
every desktop bundle (`tauri.conf.json` copies the directory to `licenses/` next to the executable)
and inside the portable archive produced by `scripts/package.py`.

| Component | Version | License | File |
| --- | --- | --- | --- |
| [MD4C](https://github.com/mity/md4c) | v0.6.0 | MIT | `licenses/MD4C-LICENSE.txt` |
| [Pele](https://github.com/thi-ng/umbrella) | 1.13 | MIT | `licenses/Pele-LICENSE.txt` |
| [Highlight.js](https://highlightjs.org) | 11.11 | BSD-3-Clause | `licenses/Highlight.js-LICENSE.txt` |
| [KaTeX](https://katex.org) fonts | 0.18 | SIL Open Font License 1.1 | `licenses/KaTeX-fonts-OFL.txt` |
| [css-tree](https://github.com/csstree/csstree) | 3.2.1 | MIT | `licenses/CSS-Tree-LICENSE.txt` |
| [Tauri asset protocol](https://tauri.app) snippets | 2 | MIT or Apache-2.0 | `licenses/Tauri-asset-plugin-MIT.txt`, `licenses/Tauri-asset-plugin-APACHE-2.0.txt` |
| Catppuccin palette | Latte / Mocha | MIT | `licenses/Catppuccin-LICENSE.txt` |
| Nord palette | Native palette mapping | MIT | `licenses/Nord-LICENSE.txt` |
| Tokyo Night palette | Night / Storm | Apache-2.0 | `licenses/Tokyo-Night-LICENSE.txt` |
| Gruvbox palette | Light / Dark | MIT/X11 | `licenses/Gruvbox-LICENSE.txt` |

MDEditor itself is Apache-2.0; the repository licence is [`LICENSE.md`](../LICENSE.md) at the root.

## Terminal CLI dependencies

The interactive C CLI additionally compiles these pinned source dependencies. Its CMake install
copies their upstream notices to `share/mdeditor/licenses/`; they are not linked into the desktop
application or copied into its license bundle.

| Component | Version | License | Installed notice |
| --- | --- | --- | --- |
| utf8proc | v2.10.0 | MIT; Unicode data notice | `utf8proc-LICENSE.txt` |
| Tree-sitter | v0.25.10 | MIT | `Tree-sitter-LICENSE.txt` |
| Tree-sitter Unicode tables | Bundled with runtime | Unicode/ICU data notices | `Tree-sitter-Unicode-LICENSE.txt` |
| tree-sitter-markdown | v0.5.3 | MIT | `Tree-sitter-Markdown-LICENSE.txt` |

The CLI links the operating system's wide-character ncurses library. The CLI's CMake file records
source archive hashes and installs notices from the fetched source trees.

## DEPENDENCIES.txt

`DEPENDENCIES.txt` is generated, not committed. `apps/desktop/scripts/licenses.mjs` collects the
licence text and repository of every Rust and npm package in the desktop build and writes it here; the
Tauri bundle and the packaging script ship the result. It is ignored by git so that dependency
updates do not produce review noise.

```sh
cd apps/desktop
node scripts/licenses.mjs
```
