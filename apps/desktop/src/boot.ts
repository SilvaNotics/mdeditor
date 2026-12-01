/**
 * The first frame of the window is painted before settings are known, so the theme is cached
 * from the last run and applied here, before React mounts. Without it the window flashes the
 * default light palette and then repaints in the selected theme a moment later.
 */
const THEME_KEY = 'mdeditor.theme';
const APPEARANCE_KEY = 'mdeditor.appearance';

export function restoreTheme(storage: Storage = localStorage, root: HTMLElement = document.documentElement) {
  const theme = storage.getItem(THEME_KEY);
  if (theme) root.dataset.theme = theme;
  const appearance = storage.getItem(APPEARANCE_KEY);
  if (appearance === 'dark' || appearance === 'light') root.style.colorScheme = appearance;
}

export function rememberTheme(theme: string, dark: boolean, storage: Storage = localStorage) {
  storage.setItem(THEME_KEY, theme);
  storage.setItem(APPEARANCE_KEY, dark ? 'dark' : 'light');
}

if (typeof localStorage !== 'undefined') restoreTheme();
