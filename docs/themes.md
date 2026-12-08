# Native themes

[Project overview](../README.md) · [User guide](user-guide.md) · [Development](development.md)

MDEditor themes are JSON palettes with a versioned set of named color roles. They control the application, Source mode, Live preview, Reading mode, code syntax, and diagram colors. The application supplies the layout, spacing, typography, and interaction rules.

The built-in themes are Daylight, Midnight, Paper, Evergreen, Catppuccin Latte, Catppuccin Mocha, Nord, Tokyo Night, Gruvbox Light, and Gruvbox Dark. Follow system chooses Daylight or Midnight according to the device appearance.

## Install a custom theme

Open Settings → Appearance and expand Custom themes to find the theme directory. Save a UTF-8 `.json` file directly in that folder, then use Reload themes. The normal folder is `~/.mdeditor/themes/`; the `.mdeditor-portable` marker included in portable archives switches it to `.mdeditor/themes/` beside the executable. Select the theme from the gallery. The filename identifies the theme, so changing its name changes its saved selection ID.

Start with [`apps/desktop/themes/blue-hour.json`](../apps/desktop/themes/blue-hour.json). The machine-readable contract is [`apps/desktop/themes/schema.json`](../apps/desktop/themes/schema.json), which editors can associate with your theme file:

```json
{
  "version": 1,
  "name": "Blue Hour",
  "appearance": "dark",
  "base": "midnight",
  "colors": {
    "accent": "#a8c8ff",
    "onAccent": "#182133",
    "link": "#a8c8ff"
  }
}
```

## File contract, version 1

| Property | Rule |
| --- | --- |
| `version` | `1`. Older files without this property are treated as version 1. |
| `name` | Required nonempty string, at most 80 characters; surrounding whitespace is removed. |
| `appearance` | Required `"light"` or `"dark"`; also controls native window appearance. |
| `base` | Optional built-in ID of the same appearance. Omission chooses `daylight` for light or `midnight` for dark. |
| `author` | Optional string, at most 80 characters. |
| `description` | Optional string, at most 240 characters. |
| `colors` | Required object containing at least one supported token. Each value is exactly a six-digit `"#RRGGBB"` color, case insensitive. |

Unknown properties and color tokens are errors. CSS expressions, alpha channels, shorthand colors, and arbitrary CSS are rejected. Invalid files appear as errors in Settings and cannot be selected.

The base IDs are `daylight`, `midnight`, `paper`, `evergreen`, `latte`, `mocha`, `nord`, `tokyo-night`, `gruvbox-light`, and `gruvbox-dark`. `system` and other custom themes cannot be bases. A dark theme cannot inherit a light base or vice versa.

Every built-in defines all 31 roles below. A custom theme inherits its base's complete palette and replaces the roles present in `colors`. Roles are independent: overriding `accent` does not also change `link` or `syntaxFunction`. Set each role you want to customize explicitly. Inheritance is a single built-in plus one set of overrides, so a file stays understandable without following other theme files.

## Color roles

| JSON token | Where it is used |
| --- | --- |
| `background` | Application background and surrounding chrome. |
| `surface` | Editor page and raised surfaces. |
| `panel` | Sidebars, controls, and secondary surfaces. |
| `hover` | Hovered and active control backgrounds. |
| `text` | Main interface and document text. |
| `muted` | Secondary labels and muted controls. |
| `border` | Dividers, borders, and quote rules. |
| `accent` | Primary controls, focus, caret, and task checkboxes. |
| `onAccent` | Text on accent-colored controls. |
| `code` | Code backgrounds. |
| `selection` | Selected text backgrounds. |
| `error` | Error messages and error accents. |
| `errorBackground` | Error panel background. |
| `warning` | Warning messages and accents. |
| `heading` | Markdown headings in Live preview and Reading mode. |
| `link` | Markdown links. |
| `quote` | Markdown blockquote text. |
| `highlight` | Background of `==highlighted==` text. Foreground uses `text`. |
| `syntaxKeyword` | Code keywords, selector tags, and metadata. |
| `syntaxString` | Code strings, regular expressions, and additions. |
| `syntaxValue` | Code numbers, literals, symbols, variables, and attributes. |
| `syntaxComment` | Code comments and quoted code text. |
| `syntaxFunction` | Code function/type names, built-ins, and named declarations. |
| `series-1` … `series-8` | Eight categorical diagram and chart colors, in order. |

The application maps camelCase tokens to CSS variables: `onAccent` becomes `--on-accent`, `syntaxComment` becomes `--syntax-comment`. Series keys keep their spelling. Theme files contain JSON tokens, never CSS variable names.

Check the palette on every background it uses. Aim for a text contrast ratio of at least 4.5:1 for `text` against `background`, `surface`, `panel`, and `code`, and for `onAccent` against `accent`. Muted text, code syntax, links, and highlighted text also need to remain readable. Distinguish the eight series with both hue and brightness.

## Palette credits

The native mappings use palette colors and adapt some shades for MDEditor's text contrast and surfaces. They do not import upstream CSS, editor configuration, or layout rules.

- Catppuccin Latte and Mocha: [Catppuccin palette](https://github.com/catppuccin/palette/blob/main/palette.json), Catppuccin contributors, MIT.
- Nord: [Nord palette](https://github.com/nordtheme/nord/blob/develop/src/nord.css), Sven Greb, MIT.
- Tokyo Night: [Night palette](https://github.com/folke/tokyonight.nvim/blob/main/lua/tokyonight/colors/night.lua) and [Storm palette](https://github.com/folke/tokyonight.nvim/blob/main/lua/tokyonight/colors/storm.lua), folke and contributors, Apache-2.0.
- Gruvbox: [Gruvbox palette](https://github.com/morhetz/gruvbox/blob/master/colors/gruvbox.vim), morhetz, MIT.

Obsidian CSS themes are not part of this format. Recreate their colors using these native roles. Existing versionless MDEditor JSON palettes remain valid when they follow the version 1 rules.
