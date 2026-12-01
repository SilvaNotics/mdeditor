import { expect, it } from 'vitest';
import { mapObsidianValues, obsidianDefaults, obsidianMappings } from './obsidian-theme';

const supports = (property: string, value: string) =>
  ['color', 'font-family', 'font-size', 'line-height'].includes(property) && !/url\(/.test(value);

function parts(values: Record<string, string>) {
  return mapObsidianValues((name) => values[name] ?? '', supports);
}

it('maps the first usable Obsidian variable onto each app token', () => {
  const result = parts({
    'background-primary': '#111418',
    'text-normal': 'rgb(220, 221, 222)',
    'font-text': 'Inter, sans-serif',
    'h1-size': '2em',
  });
  expect(result).toEqual({
    '--surface': '#111418',
    '--text': 'rgb(220, 221, 222)',
    '--document-font': 'Inter, sans-serif',
    '--heading-h1': '2em',
  });
});

it('skips placeholders, unresolved references and unsupported values', () => {
  const result = parts({
    'background-secondary': 'inherit',
    'text-normal': 'var(--text-primary)',
    'text-muted': '  #8a8f98  ',
    'font-text': 'url(https://example.com/font.woff)',
  });
  expect(result).toEqual({ '--muted': '#8a8f98' });
});

it('keeps the token list unique and dependent on literal values only', () => {
  expect(obsidianMappings).toHaveLength(22);
  expect(new Set(obsidianMappings.map(({ token }) => token)).size).toBe(obsidianMappings.length);
  for (const { token, property, variables } of obsidianMappings) {
    expect(token).toMatch(/^[a-z0-9-]+$/);
    expect(property).toMatch(/^[a-z-]+$/);
    expect(variables.length).toBeGreaterThan(0);
    for (const variable of variables) expect(variable).not.toMatch(/^--/);
  }
});

it('composes a partial theme over the Obsidian base palette', () => {
  // Both modes must define the same names, or a theme would look different depending on the
  // system appearance.
  expect(Object.keys(obsidianDefaults.dark).sort()).toEqual(Object.keys(obsidianDefaults.light).sort());
  for (const palette of [obsidianDefaults.light, obsidianDefaults.dark]) {
    for (const name of ['background-primary', 'background-secondary', 'text-normal', 'code-background', 'background-modifier-border']) {
      expect(palette[name]).toMatch(/^#|^rgb/);
    }
    // Themes commonly only set the HSL parts; the accent has to be derived from them.
    expect(palette['interactive-accent']).toContain('var(--accent-h)');
    expect(palette['accent-h']).toMatch(/^\d+$/);
  }
});
