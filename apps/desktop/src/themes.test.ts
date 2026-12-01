import { expect, it } from 'vitest';
import { parseTheme } from './themes';

it('accepts partial light and dark themes and limits overrides to hexadecimal palette colors', () => {
  const id = 'user:deep-blue';
  const data = { name: 'Deep Blue', appearance: 'dark', colors: { accent: '#aabbee' } };
  expect(parseTheme({ id, data })).toEqual({ id, ...data });
  expect(parseTheme({ id, data: { ...data, colors: { accent: 'url(https://example.com/)' } } })).toBeNull();
  expect(parseTheme({ id, data: { ...data, colors: { arbitrary: '#aabbee' } } })).toBeNull();
});

it('accepts the chart series colors so a custom theme can color diagrams', () => {
  const id = 'user:custom';
  const colors = { 'series-1': '#8fb8ff', 'series-8': '#d3a98a' };
  const data = { name: 'Custom', appearance: 'dark', colors };
  expect(parseTheme({ id, data })).toEqual({ id, ...data });
  expect(parseTheme({ id, data: { ...data, colors: { 'series-9': '#8fb8ff' } } })).toBeNull();
  expect(parseTheme({ id, data: { ...data, colors: { 'series-1': '#8fb8f' } } })).toBeNull();
});
