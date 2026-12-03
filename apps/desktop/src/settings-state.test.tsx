// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { useSettings, type SettingsState } from './settings-state';
import { defaultEditorPreferences } from './preferences';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => false }));
const payload = () => ({ theme: 'daylight', language: 'en', mineruKey: 'keep-me', mineruEnabled: true, mineruLanguage: 'auto', editor: { ...defaultEditorPreferences }, files: [], directory: '/themes', errors: [] });
let state: SettingsState;
let root: ReturnType<typeof createRoot>;
let host: HTMLDivElement;
function Probe() { state = useSettings(); return null; }
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.mocked(invoke).mockReset().mockImplementation(async (command) => command === 'load_settings' ? payload() : undefined);
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await act(async () => root.render(<Probe />));
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

test('applies code typography without changing the document font or size', async () => {
  await act(async () => { await state.updateEditor({ codeFontFamily: 'consolas', codeFontSize: 20 }); });
  const style = document.documentElement.style;
  expect(style.getPropertyValue('--code-font')).toBe('Consolas, var(--mono)');
  expect(style.getPropertyValue('--code-size')).toBe('20px');
  expect(style.getPropertyValue('--document-size')).toBe('16px');
  expect(style.getPropertyValue('--document-font')).toContain('system-ui');
});

test('applies line number typography independently and can follow the code font', async () => {
  await act(async () => { await state.updateEditor({ codeFontFamily: 'consolas', codeFontSize: 20, lineNumberFontFamily: 'cascadia', lineNumberFontSize: 12 }); });
  const style = document.documentElement.style;
  expect(style.getPropertyValue('--line-number-font')).toBe('"Cascadia Code", var(--mono)');
  expect(style.getPropertyValue('--line-number-size')).toBe('12px');
  expect(style.getPropertyValue('--code-size')).toBe('20px');
  await act(async () => { await state.updateEditor({ lineNumberFontFamily: 'code' }); });
  expect(style.getPropertyValue('--line-number-font')).toBe('var(--code-font)');
});

test('serializes rapid preference changes without dropping import credentials or earlier edits', async () => {
  await act(async () => {
    const font = state.updateEditor({ fontSize: 22 });
    const theme = state.update({ theme: 'mocha' });
    const indent = state.updateEditor({ tabSize: 4 });
    await Promise.all([font, theme, indent]);
  });
  const calls = vi.mocked(invoke).mock.calls.filter(([command]) => command === 'save_settings');
  expect(calls.map(([, args]) => (args as { editor: typeof defaultEditorPreferences }).editor.fontSize)).toEqual([22, 22, 22]);
  expect(calls[2]?.[1]).toMatchObject({ theme: 'mocha', mineruKey: 'keep-me', editor: { fontSize: 22, tabSize: 4 } });
  expect(state.preferences.editor.tabSize).toBe(4);
});

test('a failed-save reload cannot overwrite a newer edit queued while the reload is pending', async () => {
  let reload!: (value: ReturnType<typeof payload>) => void;
  let reloading!: () => void;
  const started = new Promise<void>((resolve) => { reloading = resolve; });
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'save_settings') throw new Error('write failed');
    if (command === 'load_settings') { reloading(); return new Promise((resolve) => { reload = resolve; }); }
  });
  let first!: Promise<void>;
  await act(async () => { first = state.updateEditor({ fontSize: 20 }); await started; });
  vi.mocked(invoke).mockImplementation(async () => undefined);
  let second!: Promise<void>;
  await act(async () => { second = state.updateEditor({ fontSize: 24 }); reload(payload()); await Promise.all([first, second]); });
  expect(state.preferences.editor.fontSize).toBe(24);
  expect(state.errors.join(' ')).toContain('write failed');
});

test('a manual theme reload cannot overwrite newer preferences saved while it is pending', async () => {
  let releaseReload!: (value: ReturnType<typeof payload>) => void;
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === 'load_settings') return new Promise((resolve) => { releaseReload = resolve; });
  });
  let reloading!: Promise<void>;
  await act(async () => { reloading = state.refresh(); });
  await act(async () => {
    await Promise.all([state.update({ theme: 'mocha' }), state.updateEditor({ fontSize: 24 })]);
  });
  await act(async () => { releaseReload(payload()); await reloading; });
  expect(state.preferences).toMatchObject({ theme: 'mocha', editor: { fontSize: 24 } });
});
