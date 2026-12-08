import { useEffect, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Check, Eye, EyeOff, ExternalLink, FileText, Keyboard, KeyRound, Palette, Puzzle, RotateCw, Search, Settings, Settings2, Type, X } from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { languages, supportedLanguage, useTranslation, type Message } from './locale';
import { builtInThemes } from './themes';
import { codeFonts, defaultEditorPreferences, type CodeFont, type EditorPreferences } from './preferences';
import type { SettingsState } from './settings-state';
import { PluginSettings } from './plugin-settings';
import { emptyInventory, type Inventory } from './plugins';
import './settings.css';

type Category = 'general' | 'editor' | 'appearance' | 'files' | 'import' | 'plugins' | 'keyboard';
type Row = { label: Message; hint?: Message; control: ReactNode };

export default function SettingsDialog({ dialog, state, onClose, plugins = emptyInventory, refreshPlugins = async () => {} }: { dialog: RefObject<HTMLDialogElement | null>; state: SettingsState; onClose: () => void; plugins?: Inventory; refreshPlugins?: () => Promise<void> }) {
  const t = useTranslation();
  const [category, setCategory] = useState<Category>('general');
  const [search, setSearch] = useState('');
  useEffect(() => { dialog.current?.showModal(); }, [dialog]);
  const p = state.preferences.editor;
  const update = (change: Partial<EditorPreferences>) => { void state.updateEditor(change); };
  const categories = [
    { id: 'general', title: 'generalSettings', description: 'generalDescription', icon: Settings2 },
    { id: 'editor', title: 'editorSettings', description: 'editorDescription', icon: Type },
    { id: 'appearance', title: 'appearance', description: 'appearanceDescription', icon: Palette },
    { id: 'files', title: 'filesSettings', description: 'filesDescription', icon: FileText },
    { id: 'import', title: 'mineru', description: 'importDescription', icon: KeyRound },
    { id: 'plugins', title: 'plugins', description: 'pluginDescription', icon: Puzzle },
    { id: 'keyboard', title: 'keyboardSettings', description: 'shortcutsHint', icon: Keyboard },
  ] as const;
  const toggle = (key: keyof EditorPreferences, label: Message) => <input type="checkbox" role="switch" aria-label={t(label)}
    checked={Boolean(p[key])} onChange={(event) => update({ [key]: event.target.checked })} />;
  const range = (key: 'fontSize' | 'codeFontSize' | 'lineNumberFontSize' | 'lineHeight' | 'lineWidth' | 'autosaveDelay', label: Message, min: number, max: number, step: number, unit: string, disabled = false) => <div className="setting-range">
    <input type="range" aria-label={t(label)} min={min} max={max} step={step} value={p[key]} disabled={disabled}
      onChange={(event) => update({ [key]: Number(event.target.value) })} />
    <output>{p[key]}{unit}</output></div>;
  const rows: Partial<Record<Category, Row[]>> = {
    general: [
      { label: 'language', control: <select aria-label={t('language')} value={state.preferences.language} onChange={(event) => void state.update({ language: supportedLanguage(event.target.value) })}>
        {Object.entries(languages).map(([id, name]) => <option key={id} lang={id} value={id}>{name}</option>)}</select> },
      { label: 'defaultMode', hint: 'defaultModeHint', control: <select aria-label={t('defaultMode')} value={p.defaultMode} onChange={(event) => update({ defaultMode: event.target.value as EditorPreferences['defaultMode'] })}>
        {(['live', 'source', 'reading'] as const).map((mode) => <option key={mode} value={mode}>{t(mode)}</option>)}</select> },
      { label: 'restoreSession', hint: 'restoreSessionHint', control: toggle('restoreSession', 'restoreSession') },
      { label: 'showToolbar', control: toggle('showToolbar', 'showToolbar') },
      { label: 'showStatusBar', control: toggle('showStatusBar', 'showStatusBar') },
    ],
    editor: [
      ...(['lineNumbers', 'activeLine', 'lineWrapping', 'autoCloseBrackets', 'spellcheck'] as const).map((key) => ({ label: key, control: toggle(key, key) })),
      { label: 'tabSize', control: <select aria-label={t('tabSize')} value={p.tabSize} onChange={(event) => update({ tabSize: Number(event.target.value) as EditorPreferences['tabSize'] })}>
        {[2, 4, 8].map((size) => <option key={size} value={size}>{size}</option>)}</select> },
      { label: 'insertSpaces', control: toggle('insertSpaces', 'insertSpaces') },
    ],
    appearance: [
      { label: 'fontFamily', control: <select aria-label={t('fontFamily')} value={p.fontFamily} onChange={(event) => update({ fontFamily: event.target.value as EditorPreferences['fontFamily'] })}>
        <option value="system">{t('fontSystem')}</option><option value="serif">{t('fontSerif')}</option><option value="mono">{t('fontMono')}</option></select> },
      { label: 'fontSize', control: range('fontSize', 'fontSize', 12, 32, 1, ' px') },
      { label: 'codeFontFamily', hint: 'codeFontHint', control: <select aria-label={t('codeFontFamily')} value={p.codeFontFamily} onChange={(event) => update({ codeFontFamily: event.target.value as CodeFont })}>
        {Object.entries(codeFonts).map(([id, font]) => <option key={id} value={id}>{id === 'mono' ? t('fontMono') : font.label}</option>)}</select> },
      { label: 'codeFontSize', control: range('codeFontSize', 'codeFontSize', 10, 32, 1, ' px') },
      { label: 'lineNumberFontFamily', control: <select aria-label={t('lineNumberFontFamily')} value={p.lineNumberFontFamily} onChange={(event) => update({ lineNumberFontFamily: event.target.value as EditorPreferences['lineNumberFontFamily'] })}>
        <option value="code">{t('followCodeFont')}</option>
        {Object.entries(codeFonts).map(([id, font]) => <option key={id} value={id}>{id === 'mono' ? t('fontMono') : font.label}</option>)}</select> },
      { label: 'lineNumberFontSize', control: range('lineNumberFontSize', 'lineNumberFontSize', 10, 32, 1, ' px') },
      { label: 'lineHeight', control: range('lineHeight', 'lineHeight', 1.2, 2.4, .05, '') },
      { label: 'readableWidth', control: toggle('readableWidth', 'readableWidth') },
      { label: 'lineWidth', control: range('lineWidth', 'lineWidth', 480, 1200, 40, ' px', !p.readableWidth) },
    ],
    files: [
      { label: 'autosaveSetting', hint: 'autosaveHint', control: toggle('autosave', 'autosaveSetting') },
      { label: 'autosaveDelay', control: range('autosaveDelay', 'autosaveDelay', 250, 5000, 250, ' ms', !p.autosave) },
    ],
  };
  const query = search.trim().toLocaleLowerCase();
  const matches = (...values: string[]) => !query || values.some((value) => value.toLocaleLowerCase().includes(query));
  const current = categories.find(({ id }) => id === category)!;
  const visible = query ? categories : [current];
  let results = 0;
  return <dialog ref={dialog} className="settings-dialog" aria-labelledby="settings-title" onClose={onClose}>
    <div className="settings-frame">
      <aside className="settings-sidebar">
        <div className="settings-brand"><span className="settings-brand-icon"><Settings size={20} /></span><div><h2 id="settings-title">{t('settings')}</h2><small>MDEditor</small></div></div>
        <div className="settings-search"><Search size={15} aria-hidden="true" /><input aria-label={t('searchSettings')} placeholder={t('searchSettings')} value={search} onChange={(event) => setSearch(event.target.value)} />
          {search && <button className="icon-button" aria-label={t('close')} onClick={() => setSearch('')}><X size={13} /></button>}</div>
        <nav aria-label={t('settings')}>{categories.map(({ id, title, icon: Icon }) => <button key={id} type="button" aria-current={category === id && !query ? 'page' : undefined}
          onClick={() => { setCategory(id); setSearch(''); }}><Icon size={17} aria-hidden="true" />{t(title)}</button>)}</nav>
      </aside>
      <div className="settings-main">
        <header className="settings-header"><div><h3>{query ? t('searchSettings').replace('…', '') : t(current.title)}</h3></div>
          <button className="icon-button settings-close" type="button" title={t('close')} aria-label={t('close')} autoFocus onClick={() => dialog.current?.close()}><X size={19} aria-hidden="true" /></button></header>
        <fieldset className="settings-content" disabled={!state.ready}>
          {visible.map(({ id, title, description }) => {
            const pageMatch = matches(t(title), t(description));
            const filtered = (rows[id] ?? []).filter(({ label, hint }) => pageMatch || matches(t(label), hint ? t(hint) : ''));
            const showTheme = id === 'appearance' && (pageMatch || matches(t('theme'), t('nativeThemes'), ...builtInThemes.map(({ name }) => name), ...state.custom.map(({ name }) => name)));
            const showImport = id === 'import' && (pageMatch || matches(t('pdfWordImport'), t('mineruKey'), t('mineruLanguage'), t('mineruKeyHint')));
            const showEpub = id === 'import' && (pageMatch || matches(t('epubImport'), t('epubImportHint'), t('pandocInstallHint')));
            const showKeyboard = id === 'keyboard' && (pageMatch || matches(t('save'), t('findReplace'), t('bold'), t('italic')));
            const showPlugins = id === 'plugins' && (pageMatch || matches(t('pluginInstall'), t('pluginManagedEnvironment')));
            if (!showPlugins && !filtered.length && !showTheme && !showImport && !showEpub && !showKeyboard) return null;
            results++;
            return <section className="settings-section" key={id}>
              {query && <h3>{t(title)}</h3>}<p className="settings-description">{t(description)}</p>
              {showTheme && <><ThemeGallery state={state} /><div className="settings-subheading">{t('typography')}</div></>}
              {filtered.map(({ label, hint, control }) => <div className="setting-row" key={label}><div className="setting-label"><span>{t(label)}</span>{hint && <small>{t(hint)}</small>}</div><div className="setting-control">{control}</div></div>)}
              {id === 'appearance' && filtered.length > 0 && <div className="typography-preview"><strong>{t('typographyPreview')}</strong><p>{t('previewSentence')}</p><code>const words = "Hello, world";</code></div>}
              {id === 'files' && <p className="settings-note">{t('manualSaveHint')}</p>}
              {showImport && <MineruSection state={state} />}
              {showEpub && <section className="epub-settings" aria-labelledby="epub-import-title">
                <h3 id="epub-import-title">{t('epubImport')}</h3>
                <p className="settings-note">{t('epubImportHint')}</p>
                <p className="settings-note">{t('pandocInstallHint')}</p>
                <button type="button" className="settings-link" onClick={() => {
                  void invoke('open_external', { url: 'https://pandoc.org/installing.html' }).catch(() => {});
                }}><ExternalLink size={14} aria-hidden="true" />{t('pandocDocs')}</button>
              </section>}
              {showPlugins && <PluginSettings inventory={plugins} refresh={refreshPlugins} />}
              {showKeyboard && <ShortcutList />}
            </section>;
          })}
          {results === 0 && <p className="settings-empty">{t('noSettingsResults')}</p>}
          {state.errors.length > 0 && <ul className="theme-errors" role="alert">{state.errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
          {!query && ['general', 'editor', 'appearance', 'files'].includes(category) && <button type="button" className="reset-preferences" onClick={() => void state.update({ editor: { ...defaultEditorPreferences } })}><RotateCw size={13} />{t('resetEditorPreferences')}</button>}
        </fieldset>
      </div>
    </div>
  </dialog>;
}

function ThemeGallery({ state }: { state: SettingsState }) {
  const t = useTranslation();
  return <div className="theme-settings"><div className="theme-gallery" role="radiogroup" aria-label={t('theme')}>
    {[...builtInThemes, ...state.custom].map((theme) => {
      const base = 'base' in theme ? builtInThemes.find(({ id }) => id === theme.base) : theme;
      const preview = 'preview' in theme ? theme.preview : { ...base?.preview, ...theme.colors };
      const selected = state.preferences.theme === theme.id;
      return <label className="theme-card" key={theme.id} data-selected={selected}>
        <input type="radio" name="theme" aria-label={theme.id === 'system' ? t('systemTheme') : theme.name} checked={selected} onChange={() => void state.update({ theme: theme.id })} />
        <span className="theme-swatch" style={{ '--swatch-background': preview.background, '--swatch-surface': preview.surface, '--swatch-text': preview.text, '--swatch-accent': preview.accent } as CSSProperties}>
          <span className="swatch-sidebar" /><span className="swatch-document"><i /><i /><i /><b /></span>
          {selected && <span className="swatch-check"><Check size={12} /></span>}
        </span><span className="theme-name">{theme.id === 'system' ? t('systemTheme') : theme.name}</span></label>;
    })}
  </div><details className="theme-details"><summary>{t('custom')} · JSON v1</summary><p className="settings-note">{t('nativeThemesHint')}</p><p className="settings-note">{t('customThemesHint')}</p>
    <div className="theme-directory"><code>{state.directory}</code></div><button type="button" className="reload-themes" disabled={state.busy} onClick={() => void state.refresh()}><RotateCw size={13} />{t('reloadThemes')}</button>
  </details></div>;
}

function ShortcutList() {
  const t = useTranslation();
  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl';
  return <dl className="shortcut-list">{([
    ['newNote', 'N'], ['openFile', 'O'], ['save', 'S'], ['saveAs', 'Shift + S'], ['bold', 'B'], ['italic', 'I'], ['findReplace', 'F'], ['settings', ','],
  ] as const).map(([label, key]) => <div key={label}><dt>{t(label)}</dt><dd><kbd>{mod} + {key}</kbd></dd></div>)}</dl>;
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
    <h3 id="import-title"><KeyRound size={16} aria-hidden="true" />{t('pdfWordImport')}</h3>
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
