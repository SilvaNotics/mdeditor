// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { rememberTheme, restoreTheme } from './boot';

function storage(entries: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(entries));
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

it('paints the cached theme before the settings arrive', () => {
  const root = document.createElement('html');
  restoreTheme(storage({ 'mdeditor.theme': 'midnight', 'mdeditor.appearance': 'dark' }), root);
  expect(root.dataset.theme).toBe('midnight');
  expect(root.style.colorScheme).toBe('dark');
});

it('leaves the default palette when nothing is cached', () => {
  const root = document.createElement('html');
  restoreTheme(storage(), root);
  expect(root.dataset.theme).toBeUndefined();
  expect(root.style.colorScheme).toBe('');
});

it('stores the resolved palette and its appearance for the next launch', () => {
  const values = storage();
  rememberTheme('paper', false, values);
  expect(values.getItem('mdeditor.theme')).toBe('paper');
  expect(values.getItem('mdeditor.appearance')).toBe('light');
});
