# MDEditor v0.7.1 and Paper PDF v0.2.0

## Status

Approved design for implementation across the MDEditor and
`mdeditor-plugins` repositories.

## Goals

- Make first-time plugin runtime setup reliable on slow or temporarily
  unavailable networks.
- Add professional paper presets and sufficient layout overrides for journal,
  conference, thesis and manuscript drafts.
- Reduce the Paper PDF archive and avoid work that is irrelevant to the
  document language.
- Publish MDEditor `v0.7.1` and Paper PDF `paper-pdf/v0.2.0`.

## Non-goals

- Reproducing a specific publisher's or university's private template.
- Adding physical manuscript line numbers. Chromium cannot generate reliable
  line numbers for reflowed print pages.
- Replacing Markdown structure with a full LaTeX document model.
- Adding remote font or image dependencies at export time.

## MDEditor runtime

### Download behavior

`plugin_runtime::download_uv` streams the verified uv wheel into a temporary
file while calculating SHA-256 incrementally. It uses a 15-second connection
timeout, a 300-second total request limit, and at most three attempts. A
connection error, short read, oversized response, or digest mismatch discards
the temporary file and starts a new attempt. A successful file is persisted
atomically as `.runtime/uv.exe`.

### Environment setup

The plugin host sets:

- `UV_CACHE_DIR` inside `.runtime/cache`;
- `UV_HTTP_TIMEOUT=30`;
- `UV_HTTP_RETRIES=3`;
- `PLAYWRIGHT_BROWSERS_PATH` inside `.runtime/browsers`.

Other inherited `UV_*`, `PIP_*`, `PYTHON*`, `PLAYWRIGHT_*` and
`VIRTUAL_ENV` values remain excluded.

The existing environment receipt remains the source of truth for whether
Python installation can be skipped.

## Paper PDF presets

The existing `layout` choice becomes the preset selector. Existing
`article` and `ieee` values remain valid.

| Value | Defaults |
| --- | --- |
| `article` | A4; 21 mm top, 18 mm sides, 19 mm bottom; 11 pt; 1.45 line height; justified Latin, start-aligned CJK and Arabic |
| `ieee` | Letter; 21 mm top, 18 mm sides, 19 mm bottom; 10 pt; 1.3 line height; two columns with a 6 mm gap |
| `thesis` | A4; 25 mm top/right/bottom, 30 mm left; 12 pt; 1.5 line height; 2-character first-line indent; numbered headings |
| `manuscript` | A4; 25 mm margins; 12 pt; double line spacing; no first-line indent; footer-center page number |

Unknown preset values fall back to `article`.

## Paper PDF options

New page controls:

- `marginTop`, `marginRight`, `marginBottom`, `marginLeft`: integer millimetres.
  `0` means the preset value.
- `columnGap`: integer millimetres. `0` means the preset value.
- `columnRule`: add a separator between columns.

New typography controls:

- `bodySize`: automatic, 10, 11, 12 or 13 pt.
- `lineSpacing`: automatic, single, 1.15, 1.3, 1.5 or double.
- `paragraphSpacing`: automatic, none, small, medium or large.
- `firstLineIndent`: automatic, none, 1em, 2em or 3em.
- `bodyAlignment`: automatic, justified or start.
- `headingAlignment`: automatic, start or centered.
- `numberHeadings`: number Markdown headings with CSS counters.

New paper metadata:

- `affiliations`: multiline author affiliations.
- `corresponding`: corresponding-author contact text.

New page-number placement:

- `pageNumberPosition`: footer-right, footer-center, header-right or
  header-center. `pageNumbers=off` continues to disable numbering.

`automatic` resolves from the selected preset and document language. If the
running header and page number request the same top-center margin box, both
are combined in that box with a separator rather than silently dropping one.

The defaults remain compatible with Paper PDF 0.1.0. Existing front matter and
CLI option files do not need migration.

## Fonts and archive size

The plugin keeps offline serif coverage for Latin, Cyrillic, Simplified
Chinese, Traditional Chinese, Japanese, Korean and Arabic. It removes the four
bundled Noto Sans CJK families:

- Noto Sans SC;
- Noto Sans TC;
- Noto Sans JP;
- Noto Sans KR.

System CJK sans-serif families remain first for title and heading selection.
When none exists, headings use the bundled serif family in bold rather than
falling back to unrelated glyphs.

Only the font CSS relevant to the detected language is included in generated
HTML. Latin, Cyrillic and mathematical fonts remain available for all
languages.

The archive test checks that the resulting ZIP is below 18 MiB and that every
referenced font file exists and matches its recorded SHA-256. Tests derive the
expected asset count from the font CSS instead of hard-coding 945.

The full Chromium browser remains required for PDF printing. Switching to a
headless-shell-only manifest would make Paper PDF 0.2.0 incompatible with
MDEditor 0.7.0, so this release does not change the browser contract.

## Error handling and security

- Plugin ZIP validation, path checks, no-symlink rules and local-only assets
  remain unchanged.
- Runtime downloads remain size-limited and hash-verified before execution.
- CSS values are normalized to fixed choices or bounded integers before they
  enter generated styles.
- Header, footer, author and contact text is CSS-string escaped.

## Tests

MDEditor:

- unit coverage for a local slow streaming download;
- retry after a transient connection failure;
- rejection and retry after digest mismatch;
- oversized response rejection;
- plugin environment includes the fixed uv timeout and retry settings;
- C, frontend, Rust and packaging suites from `AGENTS.md`.

Paper PDF:

- four preset defaults;
- every new override and compatibility fallback;
- heading numbering and document-language alignment;
- affiliations and corresponding-author rendering;
- page-number placements and the combined header case;
- selectable PDF text, pagination, two columns, formulas, images and font
  embedding;
- archive size, font references and SHA-256 integrity;
- packaged-plugin runtime tests on Windows.

The release is complete only after:

1. all local required checks pass;
2. both remote workflows pass;
3. GitHub Releases contain
   `io.mdeditor.paper-pdf-0.2.0.zip` and the expected eight MDEditor assets;
4. the locally built Windows portable MDEditor package is on the Desktop.
