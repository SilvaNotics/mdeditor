export type Appearance = 'light' | 'dark';
export type ThemePreview = { background: string; surface: string; text: string; accent: string };
export type BuiltInTheme = {
  id: string;
  name: string;
  appearance: Appearance | null;
  description: string;
  preview: ThemePreview;
};

export const builtInThemes = [
  { id: 'system', name: 'Follow system', appearance: null, description: 'Daylight or Midnight, following your device.',
    preview: { background: '#f6f8fb', surface: '#ffffff', text: '#202b3d', accent: '#254fd5' } },
  { id: 'daylight', name: 'Daylight', appearance: 'light', description: 'Clean blue accents on a cool white page.',
    preview: { background: '#f6f8fb', surface: '#ffffff', text: '#202b3d', accent: '#254fd5' } },
  { id: 'midnight', name: 'Midnight', appearance: 'dark', description: 'Soft blue highlights on deep slate.',
    preview: { background: '#161b25', surface: '#1c2330', text: '#e8edf6', accent: '#9bb6ff' } },
  { id: 'paper', name: 'Paper', appearance: 'light', description: 'Warm ivory paper with brown ink.',
    preview: { background: '#f4ede2', surface: '#fffaf1', text: '#332b25', accent: '#85513d' } },
  { id: 'evergreen', name: 'Evergreen', appearance: 'dark', description: 'Forest green surfaces and mint accents.',
    preview: { background: '#14221f', surface: '#1b2c28', text: '#e4f1ea', accent: '#9addba' } },
  { id: 'latte', name: 'Catppuccin Latte', appearance: 'light', description: 'Pastel violet and blue on a soft light canvas.',
    preview: { background: '#e6e9ef', surface: '#eff1f5', text: '#4c4f69', accent: '#8839ef' } },
  { id: 'mocha', name: 'Catppuccin Mocha', appearance: 'dark', description: 'Warm pastel accents on a dark violet canvas.',
    preview: { background: '#181825', surface: '#1e1e2e', text: '#cdd6f4', accent: '#cba6f7' } },
  { id: 'nord', name: 'Nord', appearance: 'dark', description: 'Arctic blue, snow white, and muted aurora colors.',
    preview: { background: '#2e3440', surface: '#2e3440', text: '#eceff4', accent: '#88c0d0' } },
  { id: 'tokyo-night', name: 'Tokyo Night', appearance: 'dark', description: 'Neon blue and violet against a quiet night sky.',
    preview: { background: '#16161e', surface: '#1a1b26', text: '#c0caf5', accent: '#7aa2f7' } },
  { id: 'gruvbox-light', name: 'Gruvbox Light', appearance: 'light', description: 'Retro cream with earthy, saturated ink.',
    preview: { background: '#f2e5bc', surface: '#fbf1c7', text: '#3c3836', accent: '#9d0006' } },
  { id: 'gruvbox-dark', name: 'Gruvbox Dark', appearance: 'dark', description: 'Warm charcoal with golden and olive accents.',
    preview: { background: '#1d2021', surface: '#282828', text: '#ebdbb2', accent: '#fabd2f' } },
] as const satisfies readonly BuiltInTheme[];

export const themeTokens = [
  'background', 'surface', 'panel', 'hover', 'text', 'muted', 'border', 'accent', 'onAccent',
  'code', 'selection', 'error', 'errorBackground', 'warning', 'heading', 'link', 'quote', 'highlight',
  'syntaxKeyword', 'syntaxString', 'syntaxValue', 'syntaxComment', 'syntaxFunction',
  'series-1', 'series-2', 'series-3', 'series-4', 'series-5', 'series-6', 'series-7', 'series-8',
] as const;

export type ThemeToken = typeof themeTokens[number];
export type Theme = {
  id: string;
  version: 1;
  name: string;
  appearance: Appearance;
  base: string;
  author?: string;
  description?: string;
  colors: Partial<Record<ThemeToken, string>>;
};
export type ThemeFile = { id: string; data: unknown };

export function themeCssVariable(token: string): string {
  return `--${token.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseTheme({ id, data }: ThemeFile): Theme | null {
  if (!isRecord(data) || Object.keys(data).some((key) => !['version', 'name', 'appearance', 'base', 'author', 'description', 'colors'].includes(key))
      || (data.version !== undefined && data.version !== 1)
      || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 80
      || (data.appearance !== 'light' && data.appearance !== 'dark')
      || !isRecord(data.colors) || Object.keys(data.colors).length === 0) return null;
  for (const field of ['author', 'description']) {
    if (data[field] !== undefined && (typeof data[field] !== 'string' || (data[field] as string).length > (field === 'author' ? 80 : 240))) return null;
  }
  const base = data.base === undefined ? (data.appearance === 'dark' ? 'midnight' : 'daylight') : data.base;
  if (!builtInThemes.some((theme) => theme.id === base && theme.appearance === data.appearance)) return null;
  const colors: Theme['colors'] = {};
  for (const [token, value] of Object.entries(data.colors)) {
    if (!themeTokens.includes(token as ThemeToken) || typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return null;
    colors[token as ThemeToken] = value;
  }
  return {
    id, version: 1, name: data.name.trim(), appearance: data.appearance, base: base as string, colors,
    ...(typeof data.author === 'string' ? { author: data.author.trim() } : {}),
    ...(typeof data.description === 'string' ? { description: data.description.trim() } : {}),
  };
}
