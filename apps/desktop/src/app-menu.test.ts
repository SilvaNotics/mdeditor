// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { accelerator, appHotkey, setAppMenu, type MenuEntry } from './app-menu';

const api = vi.hoisted(() => {
  const previous = { close: vi.fn(async () => {}) };
  const menu = { setAsAppMenu: vi.fn(async (): Promise<{ close: () => Promise<void> } | null> => null), close: vi.fn(async () => {}) };
  const create = vi.fn(async (_options: unknown) => menu);
  return { previous, menu, create };
});

vi.mock('@tauri-apps/api/menu', () => ({ Menu: { new: api.create } }));

beforeEach(() => {
  api.create.mockClear();
  api.menu.setAsAppMenu.mockReset().mockResolvedValue(null);
  api.menu.close.mockClear();
  api.previous.close.mockClear();
});

test('installs the items as the application menu', async () => {
  const items: MenuEntry[] = [
    { text: 'MDEditor', items: [{ item: { About: null } }, { item: 'Quit' }] },
    { text: 'File', items: [{ id: 'save', text: 'Save', accelerator: 'CmdOrCtrl+S' }] },
  ];
  await setAppMenu(items);
  expect(api.create).toHaveBeenCalledWith({ items });
  expect(api.menu.setAsAppMenu).toHaveBeenCalledTimes(1);
  expect(api.previous.close).not.toHaveBeenCalled();
  expect(api.menu.close).not.toHaveBeenCalled();
});

test('closes the replaced application menu after the new one is installed', async () => {
  api.menu.setAsAppMenu.mockResolvedValueOnce(api.previous);
  await setAppMenu([{ text: 'File', items: [{ id: 'save', text: 'Save' }] }]);
  expect(api.menu.setAsAppMenu).toHaveBeenCalledTimes(1);
  expect(api.previous.close).toHaveBeenCalledTimes(1);
  expect(api.menu.close).not.toHaveBeenCalled();
});

test('closes a new menu that failed to install and keeps cleanup failures quiet', async () => {
  api.menu.setAsAppMenu.mockRejectedValueOnce(new Error('menu unavailable'));
  await expect(setAppMenu([{ text: 'File', items: [] }])).rejects.toThrow('menu unavailable');
  expect(api.menu.close).toHaveBeenCalledTimes(1);
  expect(api.previous.close).not.toHaveBeenCalled();

  api.menu.setAsAppMenu.mockResolvedValueOnce({ close: vi.fn(async () => { throw new Error('already gone'); }) });
  await expect(setAppMenu([{ text: 'File', items: [] }])).resolves.toBeUndefined();
});

test('translates the editing shortcuts into native accelerators', () => {
  expect(accelerator('Mod-b')).toBe('CmdOrCtrl+B');
  expect(accelerator('Mod-Shift-s')).toBe('CmdOrCtrl+Shift+S');
  expect(accelerator('Mod-,')).toBe('CmdOrCtrl+,');
  expect(accelerator('Mod-f')).toBe('CmdOrCtrl+F');
  expect(accelerator('Mod-Shift-z')).toBe('CmdOrCtrl+Shift+Z');
  expect(accelerator(undefined)).toBeUndefined();
});

type Modifiers = Partial<Record<'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>>;
const key = (value: string, modifiers: Modifiers = {}): Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'> => ({
  key: value, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers,
});

test('uses Command only on macOS and Control only elsewhere', () => {
  expect(appHotkey(key('s', { metaKey: true }), true)).toBe('save');
  expect(appHotkey(key('s', { ctrlKey: true }), true)).toBeNull();
  expect(appHotkey(key('s', { ctrlKey: true }), false)).toBe('save');
  expect(appHotkey(key('s', { metaKey: true }), false)).toBeNull();
  expect(appHotkey(key('s', { ctrlKey: true, metaKey: true }), false)).toBeNull();
  expect(appHotkey(key('s', { ctrlKey: true, metaKey: true }), true)).toBeNull();
  expect(appHotkey(key('s', { ctrlKey: true, altKey: true }), false)).toBeNull();
});

test('keeps shifted shortcuts distinct from the plain ones', () => {
  expect(appHotkey(key('s', { metaKey: true, shiftKey: true }), true)).toBe('saveAs');
  expect(appHotkey(key('o', { metaKey: true, shiftKey: true }), true)).toBe('folder');
  expect(appHotkey(key('o', { metaKey: true }), true)).toBe('open');
  expect(appHotkey(key('n', { metaKey: true }), true)).toBe('new');
  expect(appHotkey(key('w', { metaKey: true }), true)).toBe('closeTab');
  expect(appHotkey(key('w', { ctrlKey: true, shiftKey: true }), false)).toBe('closeWindow');
  expect(appHotkey(key('n', { ctrlKey: true, shiftKey: true }), false)).toBeNull();
  expect(appHotkey(key(',', { metaKey: true }), true)).toBe('settings');
  expect(appHotkey(key(',', { metaKey: true, shiftKey: true }), true)).toBeNull();
});

test('maps Quit only to Command-Q and leaves other keys alone', () => {
  expect(appHotkey(key('q', { metaKey: true }), true)).toBe('quit');
  expect(appHotkey(key('q', { metaKey: true, shiftKey: true }), true)).toBeNull();
  expect(appHotkey(key('q', { metaKey: true }), false)).toBeNull();
  expect(appHotkey(key('x', { metaKey: true }), true)).toBeNull();
  expect(appHotkey(key('s'), false)).toBeNull();
});
