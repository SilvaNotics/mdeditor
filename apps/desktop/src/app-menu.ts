import { Menu, type MenuOptions } from '@tauri-apps/api/menu';

export type MenuEntry = NonNullable<MenuOptions['items']>[number];

/**
 * Replaces the macOS application menu. On macOS the menu bar lives in the system bar, so the
 * in-app File/Edit menus are hidden there; every other platform keeps the in-app menus.
 *
 * The previous menu is closed after the replacement is installed. Menu actions hold callback
 * channels, so replacing a menu on every undo-state or document change without releasing the old
 * one leaks both native menu items and JS handlers.
 */
export async function setAppMenu(items: MenuEntry[]) {
  const menu = await Menu.new({ items });
  let previous: Menu | null = null;
  try {
    previous = await menu.setAsAppMenu();
  } catch (error) {
    try { await menu.close(); } catch { /* The install failed; the new menu may already be gone. */ }
    throw error;
  }
  if (previous) {
    try { await previous.close(); } catch { /* The installed menu is already active; cleanup is best-effort. */ }
  }
}

export type AppHotkeyAction =
  | 'new' | 'open' | 'folder' | 'save' | 'saveAs'
  | 'closeTab' | 'closeWindow' | 'settings' | 'quit';

/**
 * Maps an application shortcut to its action. The platform modifier is exclusive: Command on
 * macOS, Control elsewhere. Accepting either modifier made Ctrl+S save on macOS (where Control is
 * a text-editing modifier) and the Windows key save on Windows. Shift belongs to a distinct action:
 * Cmd/Ctrl+W closes the current tab, Cmd/Ctrl+Shift+W closes the window, and Cmd+Q quits macOS.
 */
export function appHotkey(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
  mac: boolean,
): AppHotkeyAction | null {
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!primary || event.altKey) return null;
  const key = event.key.toLowerCase();
  if (event.shiftKey) {
    if (key === 's') return 'saveAs';
    if (key === 'o') return 'folder';
    if (key === 'w') return 'closeWindow';
    return null;
  }
  if (key === ',') return 'settings';
  if (key === 'q') return mac ? 'quit' : null;
  if (key === 's') return 'save';
  if (key === 'o') return 'open';
  if (key === 'n') return 'new';
  if (key === 'w') return 'closeTab';
  return null;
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
