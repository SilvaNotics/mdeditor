import { useEffect, useState } from 'react';
import { Settings2 } from 'lucide-react';
import { Menu } from './menu';
import { invoke } from '@tauri-apps/api/core';
import { builtInThemes, parseTheme, type Theme, type ThemeSettings } from './themes';

function loadThemes() { return invoke<ThemeSettings>('load_themes'); }

export function ThemeMenu() {
  const [selected, setSelected] = useState('system');
  const [custom, setCustom] = useState<Theme[]>([]);
  const [directory, setDirectory] = useState('');
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(true);

  function accept(settings: ThemeSettings) {
    const themes: Theme[] = [];
    const issues = [...settings.errors];
    for (const file of settings.files) {
      const theme = parseTheme(file);
      if (theme) themes.push(theme);
      else issues.push(`${file.id.slice('user:'.length)}.json: invalid theme`);
    }
    const available = [...builtInThemes, ...themes].some(({ id }) => id === settings.theme);
    if (!available) issues.push(`Theme unavailable: ${settings.theme}`);
    setDirectory(settings.directory);
    setCustom(themes);
    setSelected(available ? settings.theme : 'system');
    setErrors(issues);
  }

  useEffect(() => {
    let mounted = true;
    void loadThemes().then((settings) => {
      if (mounted) accept(settings);
    }).catch((error) => {
      if (mounted) setErrors([String(error)]);
    }).finally(() => {
      if (mounted) setBusy(false);
    });
    return () => { mounted = false; };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const preference = window.matchMedia('(prefers-color-scheme: dark)');
    const theme = custom.find(({ id }) => id === selected);
    const apply = () => {
      root.dataset.theme = selected === 'system' ? (preference.matches ? 'midnight' : 'daylight')
        : theme ? (theme.appearance === 'dark' ? 'midnight' : 'daylight') : selected;
    };
    const names = Object.entries(theme?.colors ?? {}).map(([name, value]) => {
      const property = `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      root.style.setProperty(property, value);
      return property;
    });
    apply();
    preference.addEventListener('change', apply);
    return () => {
      preference.removeEventListener('change', apply);
      for (const property of names) root.style.removeProperty(property);
    };
  }, [selected, custom]);

  async function refresh() {
    setBusy(true);
    try { accept(await loadThemes()); }
    catch (error) { setErrors([String(error)]); }
    finally { setBusy(false); }
  }

  async function select(theme: string) {
    setBusy(true);
    try {
      await invoke('select_theme', { theme });
      setSelected(theme);
    } catch (error) {
      setErrors((previous) => [...previous, String(error)]);
    } finally { setBusy(false); }
  }

  return <Menu className="theme-menu" label={<><Settings2 size={16} aria-hidden="true" />Appearance</>}>
    {() => <section className="menu-panel theme-panel" aria-label="Theme settings">
      <label htmlFor="theme">Appearance</label>
      <select id="theme" value={selected} disabled={busy} onChange={(event) => void select(event.target.value)}>
        <optgroup label="Built-in">{builtInThemes.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>
        {custom.length > 0 && <optgroup label="Custom">{custom.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}</optgroup>}
      </select>
      {directory && <p>Custom theme directory <code>{directory}</code></p>}
      <button type="button" disabled={busy} onClick={() => void refresh()}>Reload themes</button>
      {errors.length > 0 && <ul className="theme-errors" role="alert">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    </section>}
  </Menu>;
}
