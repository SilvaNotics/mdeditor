import { expect, test } from 'vitest';
import { previewSlot, type TransientTab } from './tabs';

function tab(preview: boolean, { dirty = false, writing = false } = {}): TransientTab {
  return { preview, dirty, autosave: { writing } };
}

test('reuses the single preview tab', () => {
  expect(previewSlot([tab(false), tab(true), tab(false)])).toBe(1);
});

test('adds a tab when every tab is kept', () => {
  expect(previewSlot([tab(false), tab(false)])).toBe(-1);
});

test('never replaces a tab with unsaved edits or a write in flight', () => {
  expect(previewSlot([tab(true, { dirty: true })])).toBe(-1);
  expect(previewSlot([tab(true, { writing: true })])).toBe(-1);
});
