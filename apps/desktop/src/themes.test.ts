import { expect, it } from 'vitest';
import { parseTheme } from './themes';

it('accepts partial light and dark themes and limits overrides to hexadecimal palette colors', () => {
  const id = 'user:deep-blue';
  const data = { name: 'Deep Blue', appearance: 'dark', colors: { accent: '#aabbee' } };
  expect(parseTheme({ id, data })).toEqual({ id, ...data });
  expect(parseTheme({ id, data: { ...data, colors: { accent: 'url(https://example.com/)' } } })).toBeNull();
  expect(parseTheme({ id, data: { ...data, colors: { arbitrary: '#aabbee' } } })).toBeNull();
});
