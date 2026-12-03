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

## DEPENDENCIES.txt

`DEPENDENCIES.txt` is generated, not committed. `apps/desktop/scripts/licenses.mjs` collects the
licence text and repository of every Rust and npm package in the desktop build and writes it here; the
Tauri bundle and the packaging script ship the result. It is ignored by git so that dependency
updates do not produce review noise.

```sh
cd apps/desktop
node scripts/licenses.mjs
```
