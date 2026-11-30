import { Menu, type MenuOptions } from '@tauri-apps/api/menu';

export type MenuEntry = NonNullable<MenuOptions['items']>[number];

/**
 * Replaces the macOS application menu. On macOS the menu bar lives in the system bar, so the
 * in-app File/Edit menus are hidden there; every other platform keeps the in-app menus.
 */
export async function setAppMenu(items: MenuEntry[]) {
  const menu = await Menu.new({ items });
  await menu.setAsAppMenu();
}

/**
 * Turns the editing shortcuts (`Mod-Shift-z`) into native accelerators (`CmdOrCtrl+Shift+Z`).
 * Native accelerators join every part with `+`; leaving a `-` in place makes the menu reject the
 * whole item, so the separators are rebuilt here rather than patched in the string.
 */
export function accelerator(shortcut?: string) {
  if (!shortcut) return undefined;
  const parts = shortcut.split('-');
  const key = parts.pop() ?? '';
  const modifiers = parts.map((part) => (part === 'Mod' ? 'CmdOrCtrl' : part));
  return [...modifiers, key.length === 1 ? key.toUpperCase() : key].join('+');
}
