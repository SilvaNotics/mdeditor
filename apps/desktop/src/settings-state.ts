import { useEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { supportedLanguage, translate, type Language } from './locale';
import { builtInThemes, parseTheme, themeCssVariable, type Theme, type ThemeFile } from './themes';
import { codeFonts, defaultEditorPreferences, normalizeEditorPreferences, type EditorPreferences } from './preferences';
import { rememberTheme } from './boot';

interface Settings {
  theme: string;
  language: Language;
  mineruKey: string;
  mineruEnabled: boolean;
  mineruLanguage: string;
  editor: EditorPreferences;
}
interface SettingsPayload extends Omit<Settings, 'language'> {
  language: string;
  directory: string;
  files: ThemeFile[];
  errors: string[];
}

export function useSettings() {
  const [preferences, setPreferences] = useState<Settings>({ theme: 'system', language: 'en', mineruKey: '', mineruEnabled: false, mineruLanguage: 'auto', editor: defaultEditorPreferences });
  const latest = useRef(preferences);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [custom, setCustom] = useState<Theme[]>([]);
  const [directory, setDirectory] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const [themeEpoch, setThemeEpoch] = useState(0);

  function accept(settings: SettingsPayload) {
    const themes: Theme[] = [];
    const issues = [...settings.errors];
    const language = supportedLanguage(settings.language);
    for (const file of settings.files) {
      const theme = parseTheme(file);
      if (theme) themes.push(theme);
      else issues.push(translate(language, 'invalidTheme', { file: `${file.id.slice(5)}.json` }));
    }
    const available = [...builtInThemes, ...themes].some(({ id }) => id === settings.theme);
    if (!available) issues.push(translate(language, 'unavailableTheme', { name: settings.theme }));
    setDirectory(settings.directory);
    setCustom(themes);
    const next = {
      theme: available ? settings.theme : 'system', language,
      mineruKey: settings.mineruKey ?? '', mineruEnabled: Boolean(settings.mineruEnabled),
      mineruLanguage: settings.mineruLanguage || 'auto', editor: normalizeEditorPreferences(settings.editor),
    };
    latest.current = next;
    setPreferences(next);
    setErrors(issues);
  }

  async function refresh(expected = latest.current) {
    setBusy(true);
    try {
      const loaded = await invoke<SettingsPayload>('load_settings');
      if (latest.current === expected) accept(loaded);
    }
    catch (error) { setErrors([String(error)]); }
    finally { setBusy(false); setReady(true); }
  }
  useEffect(() => { void refresh(); }, []);
  useEffect(() => {
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setSystemDark(preference.matches);
    preference.addEventListener('change', update);
    return () => preference.removeEventListener('change', update);
  }, []);
  useEffect(() => {
    document.documentElement.lang = preferences.language === 'zh' ? 'zh-CN' : preferences.language;
  }, [preferences.language]);

  const theme = custom.find(({ id }) => id === preferences.theme);
  const nativeTheme = theme?.appearance ?? builtInThemes.find(({ id }) => id === preferences.theme)?.appearance ?? null;
  useEffect(() => {
    if (!isTauri() || !navigator.platform.startsWith('Win')) return;
    void getCurrentWindow().setTheme(nativeTheme).catch((error) => setErrors((previous) => [...previous, String(error)]));
  }, [nativeTheme]);
  useEffect(() => {
    const root = document.documentElement;
    const mode = nativeTheme ?? (systemDark ? 'dark' : 'light');
    const resolved = theme?.base ?? (preferences.theme === 'system' ? (mode === 'dark' ? 'midnight' : 'daylight') : preferences.theme);
    root.dataset.theme = resolved;
    root.style.colorScheme = mode;
    rememberTheme(resolved, mode === 'dark');
    const overrides = Object.entries(theme?.colors ?? {}).map(([name, value]) => [themeCssVariable(name), value] as const);
    for (const [name, value] of overrides) root.style.setProperty(name, value);
    setThemeEpoch((previous) => previous + 1);
    return () => { for (const [name] of overrides) root.style.removeProperty(name); };
  }, [preferences.theme, theme, nativeTheme, systemDark]);

  useEffect(() => {
    const root = document.documentElement;
    const editor = preferences.editor;
    const fonts = { system: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif', serif: 'Georgia, "Noto Serif CJK SC", "Songti SC", SimSun, serif', mono: 'var(--mono)' };
    root.style.setProperty('--document-font', fonts[editor.fontFamily]);
    root.style.setProperty('--document-size', `${editor.fontSize}px`);
    root.style.setProperty('--code-font', codeFonts[editor.codeFontFamily].css);
    root.style.setProperty('--code-size', `${editor.codeFontSize}px`);
    root.style.setProperty('--line-number-font', editor.lineNumberFontFamily === 'code' ? 'var(--code-font)' : codeFonts[editor.lineNumberFontFamily].css);
    root.style.setProperty('--line-number-size', `${editor.lineNumberFontSize}px`);
    root.style.setProperty('--document-line-height', String(editor.lineHeight));
    root.style.setProperty('--document-width', editor.readableWidth ? `${editor.lineWidth}px` : 'none');
  }, [preferences.editor]);

  async function update(change: Partial<Settings>) {
    const next = { ...latest.current, ...change };
    latest.current = next;
    setPreferences(next);
    setBusy(true);
    const task = queue.current.then(async () => {
      try { await invoke('save_settings', next); }
      catch (error) {
        const message = String(error);
        if (latest.current === next) await refresh(next);
        setErrors((previous) => [...previous, message]);
      }
    });
    queue.current = task;
    try { await task; } finally { if (queue.current === task) setBusy(false); }
  }
  function updateEditor(change: Partial<EditorPreferences>) {
    return update({ editor: { ...latest.current.editor, ...change } });
  }
  return { preferences, custom, directory, errors, busy, ready, update, updateEditor, refresh, themeEpoch };
}
export type SettingsState = ReturnType<typeof useSettings>;
