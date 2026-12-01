import { useEffect, useState, type RefObject } from 'react';
import { Palette, RotateCw, X } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { languages, supportedLanguage, translate, useTranslation, type Language } from './locale';
import { obsidianTokens, type ObsidianTheme } from './obsidian-theme';
import { builtInThemes, parseTheme, type Theme, type ThemeFile } from './themes';
import { rememberTheme } from './boot';

interface Settings {
  theme: string;
  language: Language;
}
interface SettingsPayload extends Omit<Settings, 'language'> {
  language: string;
  directory: string;
  files: ThemeFile[];
  obsidian: ObsidianTheme[];
  errors: string[];
}

export function useSettings() {
  const [preferences, setPreferences] = useState<Settings>({ theme: 'system', language: 'en' });
  const [custom, setCustom] = useState<Theme[]>([]);
  const [obsidian, setObsidian] = useState<ObsidianTheme[]>([]);
  const [directory, setDirectory] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  // Bumped after a theme is applied: the palette lives in CSS custom properties, so the reading
  // pane and the diagram renderer only learn about the change from this counter.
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
    const available = [...builtInThemes, ...themes, ...settings.obsidian].some(({ id }) => id === settings.theme);
    if (!available) issues.push(translate(language, 'unavailableTheme', { name: settings.theme }));
    setDirectory(settings.directory);
    setCustom(themes);
    setObsidian(settings.obsidian);
    setPreferences({ theme: available ? settings.theme : 'system', language });
    setErrors(issues);
  }

  async function refresh() {
    setBusy(true);
    try { accept(await invoke<SettingsPayload>('load_settings')); }
    catch (error) { setErrors([String(error)]); }
    finally { setBusy(false); }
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
  const imported = obsidian.find(({ id }) => id === preferences.theme);
  const nativeTheme = theme?.appearance ?? builtInThemes.find(({ id }) => id === preferences.theme)?.appearance ?? null;

  useEffect(() => {
    if (!isTauri() || !navigator.platform.startsWith('Win')) return;
    void getCurrentWindow().setTheme(nativeTheme).catch((error) => {
      setErrors((previous) => [...previous, String(error)]);
    });
  }, [nativeTheme]);

  useEffect(() => {
    const root = document.documentElement;
    const mode = nativeTheme ?? (systemDark ? 'dark' : 'light');
    const resolved = theme || imported || preferences.theme === 'system'
      ? (mode === 'dark' ? 'midnight' : 'daylight') : preferences.theme;
    root.dataset.theme = resolved;
    // Cached so the next launch can paint the palette before settings load. Custom and Obsidian
    // themes only exist after their files are read, so they cache the built-in palette they are
    // composed over instead of an id that matches no stylesheet.
    rememberTheme(builtInThemes.some(({ id }) => id === resolved) ? resolved : (mode === 'dark' ? 'midnight' : 'daylight'), mode === 'dark');
    const overrides: Record<string, string> = {};
    for (const [name, value] of Object.entries(theme?.colors ?? {})) {
      overrides[`--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`] = value;
    }
    if (imported) {
      try { Object.assign(overrides, obsidianTokens(imported.css, mode === 'dark')); }
      catch (error) { setErrors((previous) => [...previous, `${imported.name}: ${String(error)}`]); }
    }
    for (const [name, value] of Object.entries(overrides)) root.style.setProperty(name, value);
    setThemeEpoch((previous) => previous + 1);
    return () => { for (const name of Object.keys(overrides)) root.style.removeProperty(name); };
  }, [preferences.theme, theme, imported, nativeTheme, systemDark]);

  async function update(change: Partial<Settings>) {
    const next = { ...preferences, ...change };
    setBusy(true);
    try {
      await invoke('save_settings', next);
      setPreferences(next);
    } catch (error) {
      setErrors((previous) => [...previous, String(error)]);
    } finally { setBusy(false); }
  }

  return { preferences, custom, obsidian, directory, errors, busy, update, refresh, themeEpoch };
}

export type SettingsState = ReturnType<typeof useSettings>;

export function SettingsDialog({ dialog, state }: { dialog: RefObject<HTMLDialogElement | null>; state: SettingsState }) {
  const t = useTranslation();
  return <dialog ref={dialog} className="settings-dialog" aria-labelledby="settings-title">
    <header className="settings-header"><h2 id="settings-title">{t('settings')}</h2>
      <button className="icon-button" type="button" title={t('close')} aria-label={t('close')} autoFocus
        onClick={() => dialog.current?.close()}><X size={17} aria-hidden="true" /></button>
    </header>
    <div className="settings-content">
      <div className="setting-row">
        <label htmlFor="settings-language">{t('language')}</label>
        <select id="settings-language" value={state.preferences.language} disabled={state.busy}
          onChange={(event) => void state.update({ language: supportedLanguage(event.target.value) })}>
          {Object.entries(languages).map(([id, name]) => <option key={id} lang={id} value={id}>{name}</option>)}
        </select>
      </div>
      <section className="appearance-settings" aria-labelledby="appearance-title">
        <h3 id="appearance-title"><Palette size={16} aria-hidden="true" />{t('appearance')}</h3>
        <div className="setting-row">
          <label htmlFor="settings-theme">{t('theme')}</label>
          <select id="settings-theme" value={state.preferences.theme} disabled={state.busy}
            onChange={(event) => void state.update({ theme: event.target.value })}>
            <optgroup label={t('builtIn')}>{builtInThemes.map(({ id, name }) => <option key={id} value={id}>
              {id === 'system' ? t('systemTheme') : name}
            </option>)}</optgroup>
            {state.custom.length > 0 && <optgroup label={t('custom')}>{state.custom.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>}
            {state.obsidian.length > 0 && <optgroup label="Obsidian">{state.obsidian.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>}
          </select>
        </div>
        {state.directory && <div className="theme-directory"><span>{t('themeDirectory')}</span><code>{state.directory}</code></div>}
        <button type="button" className="reload-themes" disabled={state.busy} onClick={() => void state.refresh()}>
          <RotateCw size={14} aria-hidden="true" />{t('reloadThemes')}
        </button>
      </section>
      {state.errors.length > 0 && <ul className="theme-errors" role="alert">{state.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    </div>
  </dialog>;
}
