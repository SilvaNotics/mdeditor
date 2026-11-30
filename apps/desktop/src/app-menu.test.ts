// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { accelerator, setAppMenu, type MenuEntry } from './app-menu';

const api = vi.hoisted(() => {
  const menu = { setAsAppMenu: vi.fn(() => Promise.resolve()) };
  return { menu, create: vi.fn(() => Promise.resolve(menu)) };
});

vi.mock('@tauri-apps/api/menu', () => ({ Menu: { new: api.create } }));

test('installs the items as the application menu', async () => {
  const items: MenuEntry[] = [
    { text: 'MDEditor', items: [{ item: { About: null } }, { item: 'Quit' }] },
    { text: 'File', items: [{ id: 'save', text: 'Save', accelerator: 'CmdOrCtrl+S' }] },
  ];
  await setAppMenu(items);
  expect(api.create).toHaveBeenCalledWith({ items });
  expect(api.menu.setAsAppMenu).toHaveBeenCalledTimes(1);
});

test('translates the editing shortcuts into native accelerators', () => {
  expect(accelerator('Mod-b')).toBe('CmdOrCtrl+B');
  expect(accelerator('Mod-Shift-s')).toBe('CmdOrCtrl+Shift+S');
  expect(accelerator('Mod-,')).toBe('CmdOrCtrl+,');
  expect(accelerator('Mod-f')).toBe('CmdOrCtrl+F');
  expect(accelerator('Mod-Shift-z')).toBe('CmdOrCtrl+Shift+Z');
  expect(accelerator(undefined)).toBeUndefined();
});
