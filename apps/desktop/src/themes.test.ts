import { expect, it } from 'vitest';
import { builtInThemes, parseTheme, themeCssVariable, themeTokens } from './themes';

it('accepts versioned native themes and defaults legacy files to the matching appearance base', () => {
  const id = 'user:deep-blue';
  const data = { version: 1, name: ' Deep Blue ', appearance: 'dark', base: 'nord', author: 'Silva',
    description: 'A calmer blue', colors: { accent: '#aabbee', syntaxComment: '#8899aa', 'series-8': '#112233' } };
  expect(parseTheme({ id, data })).toEqual({ id, ...data, name: 'Deep Blue' });
  expect(parseTheme({ id, data: { name: 'Legacy', appearance: 'light', colors: { onAccent: '#ffffff' } } }))
    .toEqual({ id, version: 1, name: 'Legacy', appearance: 'light', base: 'daylight', colors: { onAccent: '#ffffff' } });
});

it('rejects malformed palettes and unknown properties instead of silently accepting typos', () => {
  const data = { version: 1, name: 'Custom', appearance: 'dark', colors: { accent: '#aabbcc' } };
  for (const change of [
    { version: 2 }, { name: ' ' }, { appearance: 'system' }, { colors: {} },
    { colors: { acccent: '#112233' } }, { colors: { 'series-9': '#112233' } },
    { colors: { accent: '#abc' } }, { colors: { accent: '#123456ff' } },
    { colors: { accent: 'url(https://example.com/)' } }, { colors: { accent: 123 } },
    { base: null }, { base: 'user:other' }, { base: 'system' }, { base: 'daylight' }, { author: 42 },
    { description: [] }, { colour: { accent: '#112233' } },
  ]) expect(parseTheme({ id: 'user:custom', data: { ...data, ...change } })).toBeNull();
});

it('accepts every documented color token and maps camelCase and chart keys to CSS variables', () => {
  const colors = Object.fromEntries(themeTokens.map((token) => [token, '#AABBCC']));
  const theme = parseTheme({ id: 'user:complete', data: { version: 1, name: 'Complete', appearance: 'dark', colors } });
  expect(theme?.colors).toEqual(colors);
  expect(themeCssVariable('onAccent')).toBe('--on-accent');
  expect(themeCssVariable('syntaxFunction')).toBe('--syntax-function');
  expect(themeCssVariable('series-8')).toBe('--series-8');
});

function contrast(first: string, second: string): number {
  const luminance = (hex: string) => {
    const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16) / 255)
      .map((value) => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
    return rgb[0]! * .2126 + rgb[1]! * .7152 + rgb[2]! * .0722;
  };
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0]! + .05) / (values[1]! + .05);
}

it('ships complete native palettes with readable text and usable gallery swatches', async () => {
  // Keep Node-only test dependencies out of the application's browser TypeScript declarations.
  const fileSystemModule = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fileSystemModule);
  const css: string = readFileSync(new URL('./themes.css', import.meta.url), 'utf8');
  expect(builtInThemes.map(({ id }) => id)).toEqual([
    'system', 'daylight', 'midnight', 'paper', 'evergreen', 'latte', 'mocha', 'nord', 'tokyo-night', 'gruvbox-light', 'gruvbox-dark',
  ]);
  for (const theme of builtInThemes.filter(({ id }) => id !== 'system')) {
    const selector = theme.id === 'daylight' ? ':root' : `:root[data-theme="${theme.id}"]`;
    const body = css.slice(css.indexOf(`${selector} {`) + selector.length + 2).split('}')[0]!;
    const colors = Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[\da-f]{6});/gi)].map((match) => [match[1], match[2]]));
    for (const token of themeTokens) expect(colors[themeCssVariable(token).slice(2)], `${theme.id}: ${token}`).toBeDefined();
    for (const surface of ['background', 'surface', 'panel', 'code']) {
      expect(contrast(colors.text, colors[surface]), `${theme.id}: text on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(colors['on-accent'], colors.accent), `${theme.id}: accent button`).toBeGreaterThanOrEqual(4.5);
    expect(theme.preview).toEqual({ background: colors.background, surface: colors.surface, text: colors.text, accent: colors.accent });
  }
});
