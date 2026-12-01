export const builtInThemes = [
  { id: 'system', name: 'Follow system', appearance: null },
  { id: 'daylight', name: 'Daylight', appearance: 'light' },
  { id: 'midnight', name: 'Midnight', appearance: 'dark' },
  { id: 'paper', name: 'Paper', appearance: 'light' },
  { id: 'evergreen', name: 'Evergreen', appearance: 'dark' },
] as const;

const tokens = ['background', 'surface', 'panel', 'hover', 'text', 'muted', 'border', 'accent', 'onAccent',
  'code', 'selection', 'error', 'errorBackground', 'warning', 'series-1', 'series-2', 'series-3', 'series-4',
  'series-5', 'series-6', 'series-7', 'series-8'] as const;

type Token = typeof tokens[number];
export type Theme = { id: string; name: string; appearance: 'light' | 'dark'; colors: Partial<Record<Token, string>> };
export type ThemeFile = { id: string; data: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parseTheme({ id, data }: ThemeFile): Theme | null {
  if (!isRecord(data) || typeof data.name !== 'string' || !data.name.trim() || data.name.length > 80
      || (data.appearance !== 'light' && data.appearance !== 'dark') || !isRecord(data.colors)) return null;
  const colors: Theme['colors'] = {};
  for (const [token, value] of Object.entries(data.colors)) {
    if (!tokens.includes(token as Token) || typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) return null;
    colors[token as Token] = value;
  }
  return { id, name: data.name.trim(), appearance: data.appearance, colors };
}
