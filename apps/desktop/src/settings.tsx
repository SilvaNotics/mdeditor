import { useEffect, useRef, useState, type RefObject } from 'react';
import { Eye, EyeOff, ExternalLink, KeyRound, Palette, RotateCw, X } from 'lucide-react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { languages, supportedLanguage, translate, useTranslation, type Language } from './locale';
import { obsidianTokens, type ObsidianTheme } from './obsidian-theme';
import { builtInThemes, parseTheme, type Theme, type ThemeFile } from './themes';
import { rememberTheme } from './boot';

interface Settings {
  theme: string;
  language: Language;
  mineruKey: string;
  mineruEnabled: boolean;
  mineruLanguage: string;
}
interface SettingsPayload extends Omit<Settings, 'language'> {
  language: string;
  directory: string;
  files: ThemeFile[];
  obsidian: ObsidianTheme[];
  errors: string[];
}

export function useSettings() {
  const [preferences, setPreferences] = useState<Settings>({ theme: 'system', language: 'en', mineruKey: '', mineruEnabled: false, mineruLanguage: 'auto' });
  // Saving sends the whole settings object, so consecutive edits must build on the latest one and
  // reach the backend in order; otherwise a blur-saved key is overwritten by a stale theme change.
  const latest = useRef(preferences);
  const queue = useRef<Promise<void>>(Promise.resolve());
  latest.current = preferences;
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
    const next = {
      theme: available ? settings.theme : 'system',
      language,
      mineruKey: settings.mineruKey ?? '',
      mineruEnabled: Boolean(settings.mineruEnabled),
      mineruLanguage: settings.mineruLanguage || 'auto',
    };
    latest.current = next;
    setPreferences(next);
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
    const next = { ...latest.current, ...change };
    latest.current = next;
    setPreferences(next);
    setBusy(true);
    const task = queue.current.then(async () => {
      try {
        await invoke('save_settings', next);
      } catch (error) {
        setErrors((previous) => [...previous, String(error)]);
        if (latest.current === next) await refresh();
      }
    });
    queue.current = task;
    try { await task; } finally {
      if (queue.current === task) setBusy(false);
    }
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
      <MineruSection state={state} />
      {state.errors.length > 0 && <ul className="theme-errors" role="alert">{state.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    </div>
  </dialog>;
}

function MineruSection({ state }: { state: SettingsState }) {
  const t = useTranslation();
  const [key, setKey] = useState(state.preferences.mineruKey);
  const [reveal, setReveal] = useState(false);
  // The saved key is authoritative: a refresh or a failed save rolls the field back to it.
  useEffect(() => { setKey(state.preferences.mineruKey); }, [state.preferences.mineruKey]);
  const saved = state.preferences.mineruKey;
  const hint = 'mineru-key-hint';
  // Value → label; labels stay in their own language so a Chinese reader still finds 日本語.
  const ocrLanguages: [string, string][] = [
    ['auto', t('mineruAutoLanguage')], ['ch', '中文'], ['en', 'English'], ['japan', '日本語'], ['korean', '한국어'],
    ['chinese_cht', '繁體中文'], ['latin', 'Latin'], ['arabic', 'العربية'],
    ['cyrillic', 'Кириллица'], ['devanagari', 'देवनागरी'],
  ];

  function commit() {
    const next = key.trim();
    if (next !== saved) void state.update({ mineruKey: next });
  }

  return <section className="import-settings" aria-labelledby="import-title">
    <h3 id="import-title"><KeyRound size={16} aria-hidden="true" />{t('mineru')}</h3>
    <div className="setting-row">
      <label htmlFor="settings-mineru-key">{t('mineruKey')}</label>
      <div className="key-field">
        <input id="settings-mineru-key" type={reveal ? 'text' : 'password'} value={key} disabled={state.busy}
          autoComplete="off" spellCheck={false} aria-describedby={hint}
          onChange={(event) => setKey(event.target.value)} onBlur={commit}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); commit(); } }} />
        <button type="button" className="icon-button" title={t(reveal ? 'hideKey' : 'showKey')}
          aria-label={t(reveal ? 'hideKey' : 'showKey')} disabled={state.busy} onClick={() => setReveal(!reveal)}>
          {reveal ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
        </button>
      </div>
    </div>
    <div className="setting-row">
      <label htmlFor="settings-mineru-language">{t('mineruLanguage')}</label>
      <select id="settings-mineru-language" value={state.preferences.mineruLanguage} disabled={state.busy}
        onChange={(event) => void state.update({ mineruLanguage: event.target.value })}>
        {ocrLanguages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    <label className="setting-check">
      <input type="checkbox" checked={state.preferences.mineruEnabled}
        disabled={state.busy || (!saved && !state.preferences.mineruEnabled)}
        onChange={(event) => void state.update({ mineruEnabled: event.target.checked })} />
      <span>{t('mineruEnabled')}</span>
    </label>
    {!saved && <p className="settings-note">{t('mineruKeyRequired')}</p>}
    <p className="settings-note" id={hint}>{t('mineruKeyHint')}</p>
    <button type="button" className="settings-link" onClick={() => {
      void invoke('open_external', { url: 'https://mineru.net/apiManage/docs' }).catch(() => {});
    }}><ExternalLink size={14} aria-hidden="true" />{t('mineruDocs')}</button>
  </section>;
}
