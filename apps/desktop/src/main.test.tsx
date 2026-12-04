// @vitest-environment jsdom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { defaultEditorPreferences } from './preferences';

const mounted = vi.hoisted(() => ({ root: undefined as Root | undefined }));
const geometry = vi.hoisted(() => ({ width: 1200, height: 800, maximized: false }));
vi.mock('react-dom/client', async (original) => {
  const client = await original<typeof import('react-dom/client')>();
  return { ...client, createRoot: (...args: Parameters<typeof client.createRoot>) => {
    mounted.root = client.createRoot(...args);
    return mounted.root;
  } };
});
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(), isTauri: () => true, Channel: class {} }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({
  show: async () => {}, setDecorations: async () => {},
  isMaximized: async () => geometry.maximized, innerSize: async () => ({ width: geometry.width, height: geometry.height }),
  onResized: async () => () => {}, onCloseRequested: async () => () => {},
}) }));

const file = { id: 1, name: 'tasks.md', path: '/notes/tasks.md' };
const remembered = { file: { id: 2, name: 'remembered.md', path: '/notes/remembered.md' }, text: '# Remembered' };
const session = JSON.stringify({ version: 1, folder: null, tabs: [remembered.file.path], active: 0, expanded: [], folds: {} });
const settings = (autosave = true, defaultMode = 'source') => ({
  theme: 'daylight', language: 'en', mineruKey: '', mineruEnabled: false, mineruLanguage: 'auto',
  editor: { ...defaultEditorPreferences, autosave, defaultMode }, files: [], errors: [], directory: '/themes',
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => { resolve = finish; });
  return { promise, resolve };
}
async function settle() {
  await act(async () => { await vi.advanceTimersByTimeAsync(40); await vi.dynamicImportSettled(); });
}
async function until(ready: () => boolean) {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (ready()) return;
    await settle();
  }
  throw new Error('The interface did not reach the expected state');
}
async function start() { await act(async () => { await import('./main'); }); await settle(); }
function view() { return EditorView.findFromDOM(document.querySelector<HTMLElement>('.cm-content')!)!; }
async function shortcut(key: string) {
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true })); });
}

beforeEach(() => {
  Object.assign(geometry, { width: 1200, height: 800, maximized: false });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.resetModules();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  // jsdom has no layout; these tests inspect document state, not geometry.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function (value = '') {
    this.returnValue = value; this.removeAttribute('open'); this.dispatchEvent(new Event('close'));
  };
  document.body.innerHTML = '<div id="root"></div>';
  vi.mocked(invoke).mockReset().mockImplementation(async (command, args) => {
    if (command === 'load_settings') return settings();
    if (command === 'load_session' || command === 'open_startup_file') return null;
    if (command === 'take_pending_files') return [];
    if (command === 'open_document') return { file, text: '- [ ] task' };
    if (command === 'render_markdown') return `<ul><li class="task-list-item"><input class="task-list-item-checkbox" type="checkbox" disabled${(args as { text: string }).text.includes('[x]') ? ' checked' : ''}> task</li></ul>`;
  });
});

test('saves the normal window size while maximized instead of replacing it with screen dimensions', async () => {
  await start();
  await until(() => vi.mocked(invoke).mock.calls.some(([command]) => command === 'save_session'));
  Object.assign(geometry, { width: 2560, height: 1440, maximized: true });
  await shortcut('o');
  await until(() => vi.mocked(invoke).mock.calls.some(([command, args]) => command === 'save_session' && JSON.parse((args as { state: string }).state).window.maximized));
  const saved = vi.mocked(invoke).mock.calls.filter(([command]) => command === 'save_session').at(-1)!;
  expect(JSON.parse((saved[1] as { state: string }).state).window).toMatchObject({ width: 1200, height: 800, maximized: true });
});

test('keeps the remembered normal size when the application starts maximized', async () => {
  Object.assign(geometry, { width: 2560, height: 1440, maximized: true });
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_session') return JSON.stringify({ version: 1, tabs: [], window: { width: 1000, height: 700, maximized: true, normal: true } });
    return original(command, args);
  });
  await start();
  await until(() => vi.mocked(invoke).mock.calls.some(([command]) => command === 'save_session'));
  const saved = vi.mocked(invoke).mock.calls.filter(([command]) => command === 'save_session').at(-1)!;
  expect(JSON.parse((saved[1] as { state: string }).state).window).toMatchObject({ width: 1000, height: 700, maximized: true });
});

test('keeps a footnote reference mounted on mouse press so its click can jump instead of editing', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_settings') return settings(false, 'live');
    return original(command, args);
  });
  await start();
  await act(async () => { view().dispatch({ changes: { from: 0, to: view().state.doc.length, insert: 'Opening[^a]\n\n[^a]: Note\n\nEnd' } }); });
  await until(() => !!document.querySelector('a[data-footnote-target="fn-1"]'));
  const anchor = document.querySelector('a[data-footnote-target="fn-1"]')!;
  const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
  await act(async () => { anchor.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
  expect(anchor.isConnected).toBe(true);
});
afterEach(async () => {
  await act(async () => { mounted.root?.unmount(); });
  document.body.replaceChildren();
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test.each(['settings', 'documents'])('keeps a draft typed while startup %s are loading', async (stage) => {
  const loadingSettings = deferred<ReturnType<typeof settings>>();
  const loadingDocument = deferred<typeof remembered>();
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_settings') return stage === 'settings' ? loadingSettings.promise : settings();
    if (command === 'load_session') return session;
    if (command === 'open_path') return stage === 'documents' ? loadingDocument.promise : remembered;
    return original(command, args);
  });
  await start();
  await act(async () => { view().dispatch({ changes: { from: 0, insert: 'Keep my draft' } }); });
  await act(async () => { loadingSettings.resolve(settings()); loadingDocument.resolve(remembered); });
  await settle();
  expect(view().state.doc.toString()).toBe('Keep my draft');
  expect([...document.querySelectorAll('.tab-name')].map((tab) => tab.textContent)).toEqual(['Untitled', 'remembered']);
  await act(async () => { document.querySelectorAll<HTMLButtonElement>('.tab-name')[1]!.click(); });
  expect(view().state.doc.toString()).toBe('# Remembered');
});

test('replaces an untouched welcome tab with the remembered document', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_session') return session;
    if (command === 'open_path') return remembered;
    return original(command, args);
  });
  await start();
  expect(view().state.doc.toString()).toBe('# Remembered');
  expect([...document.querySelectorAll('.tab-name')].map((tab) => tab.textContent)).toEqual(['remembered']);
});

test('opens every pending startup file in its own permanent tab', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'take_pending_files') return [{ file, text: 'First document' }, remembered];
    return original(command, args);
  });

  await start();

  expect([...document.querySelectorAll('.tab-name')].map((tab) => tab.textContent)).toEqual(['tasks', 'remembered']);
  expect(document.querySelector('.tab[data-preview="true"]')).toBeNull();
  expect(view().state.doc.toString()).toBe('# Remembered');
});

test('restores the active file when an earlier session file is missing', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_session') return JSON.stringify({
      version: 1, tabs: ['/notes/missing.md', file.path, remembered.file.path], active: 1,
    });
    if (command === 'open_path') {
      const { path } = args as { path: string };
      if (path === '/notes/missing.md') throw new Error('File no longer exists');
      return path === file.path ? { file, text: 'Active document' } : remembered;
    }
    return original(command, args);
  });

  await start();

  expect([...document.querySelectorAll('.tab-name')].map((tab) => tab.textContent)).toEqual(['tasks', 'remembered']);
  expect(view().state.doc.toString()).toBe('Active document');
});

test('keeps an already opened document and its edits instead of restoring a duplicate', async () => {
  const loadingDocument = deferred<typeof remembered>();
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_session') return session;
    if (command === 'open_path') return loadingDocument.promise;
    if (command === 'open_document') return remembered;
    return original(command, args);
  });
  await start();
  await shortcut('o');
  await act(async () => { view().dispatch({ changes: { from: 0, insert: 'New edit ' } }); });
  await act(async () => { loadingDocument.resolve(remembered); });
  expect(view().state.doc.toString()).toBe('New edit # Remembered');
  expect(document.querySelectorAll('.tab-name')).toHaveLength(1);
});

test.each([false, true])('closing with autosave=%s saves edits made during the pending write', async (autosave) => {
  const firstWrite = deferred<typeof file>();
  const secondWrite = deferred<typeof file>();
  const saved: string[] = [];
  let closed = false;
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_settings') return settings(autosave, 'reading');
    if (command === 'save_document') {
      saved.push((args as { text: string }).text);
      return saved.length === 1 ? firstWrite.promise : secondWrite.promise;
    }
    if (command === 'close_document') { closed = true; return; }
    return original(command, args);
  });
  await start();
  await shortcut('o');
  const checkbox = () => document.querySelector<HTMLInputElement>('article input[type="checkbox"]')!;
  await until(() => checkbox() !== null);
  await act(async () => { checkbox().click(); });
  await settle();
  await shortcut('w');
  if (!autosave) {
    await act(async () => { document.querySelector<HTMLDialogElement>('dialog[open]')!.close('save'); });
  }
  expect(saved).toEqual(['- [x] task']);
  await act(async () => { checkbox().click(); });
  await settle();
  await act(async () => { firstWrite.resolve(file); });
  expect(closed).toBe(false);
  expect(saved).toEqual(['- [x] task', '- [ ] task']);
  await act(async () => { secondWrite.resolve(file); });
  expect(closed).toBe(true);
  expect(document.querySelector('.tab-name')?.textContent).toBe('Untitled');
});
