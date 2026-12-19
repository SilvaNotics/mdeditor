// @vitest-environment jsdom
import { act } from 'react';
import type { Root } from 'react-dom/client';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { defaultEditorPreferences } from './preferences';

vi.setConfig({ testTimeout: 15_000 });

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

test('adds an enabled third-party transform to the file menu and applies its result as one undoable edit', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'plugin_manage') return { configured: true, errors: [], plugins: [{ enabled: true, manifest: {
      id: 'org.example.transform', name: 'Test fixture', version: '1.0.0', actions: [{ id: 'apply', kind: 'transform', title: 'Fixture transform' }],
    } }] };
    if (command === 'plugin_open') return 0;
    if (command === 'plugin_execute') return { text: 'Changed by plugin' };
    return original(command, args);
  });
  await start();
  await act(async () => { view().dispatch({ changes: { from: 0, insert: 'Original' } }); });
  const byText = (text: string) => [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === text);
  const file = document.querySelector<HTMLElement>('.file-menu summary');
  expect(file).toBeTruthy();
  await act(async () => { file!.click(); });
  await until(() => !!byText('Fixture transform'));
  await act(async () => { byText('Fixture transform')!.click(); });
  await until(() => !!byText('Run plugin'));
  await act(async () => { byText('Run plugin')!.click(); });
  await until(() => !!byText('Apply changes'));
  expect(view().state.doc.toString()).toBe('Original');
  await act(async () => { byText('Apply changes')!.click(); });
  expect(view().state.doc.toString()).toBe('Changed by plugin');
  const { undo } = await import('@codemirror/commands');
  await act(async () => { undo(view()); });
  expect(view().state.doc.toString()).toBe('Original');
});

test('renders localized plugin option groups and keeps ungrouped options accessible', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_settings') return { ...settings(), language: 'zh' };
    if (command === 'plugin_manage') return { errors: [], plugins: [{ enabled: true, manifest: {
      id: 'org.example.groups', name: 'Fixture', version: '0.1.0', actions: [{
        id: 'apply', kind: 'transform', title: 'Grouped fixture',
        optionGroups: [{ label: 'Page', labels: { zh: '页面' }, fields: ['layout'] }],
        options: [
          { id: 'layout', label: 'Layout', labels: { zh: '版式' }, type: 'choice', default: 'one',
            choices: [{ value: 'one', label: 'Single column', labels: { zh: '单栏' } }] },
          { id: 'ungrouped', label: 'Other option', type: 'string' },
        ],
      }],
    } }] };
    if (command === 'plugin_open') return 0;
    return original(command, args);
  });
  await start();
  await act(async () => { view().dispatch({ changes: { from: 0, insert: 'Original' } }); });
  await act(async () => { document.querySelector<HTMLElement>('.file-menu summary')!.click(); });
  const action = () => [...document.querySelectorAll('button')].find((button) => button.textContent === 'Grouped fixture');
  await until(() => !!action());
  await act(async () => { action()!.click(); });
  await until(() => !!document.querySelector('.plugin-options select'));
  const options = document.querySelector('.plugin-options')!;
  expect(options.querySelector('fieldset legend')?.textContent).toBe('页面');
  expect(options.querySelector('fieldset label > span')?.textContent).toBe('版式');
  expect(options.querySelector('fieldset option')?.textContent).toBe('单栏');
  expect(options.querySelector('input')?.labels?.[0]?.textContent).toBe('Other option');
});

test('opens a rendered Reading link on a plain click', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  const opened: string[] = [];
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_settings') return settings(false, 'reading');
    if (command === 'load_session') return JSON.stringify({ version: 1, folder: null, tabs: ['/notes/remembered.md'], active: 0, expanded: [], folds: {} });
    if (command === 'open_path') return { file: { id: 2, name: 'remembered.md', path: '/notes/remembered.md' }, text: '[link](https://example.com)' };
    if (command === 'render_markdown') return '<p><a href="https://example.com">link</a></p>';
    if (command === 'open_external') { opened.push((args as { url: string }).url); return; }
    return original(command, args);
  });
  await start();
  await until(() => !!document.querySelector('article.reading a[data-href]'));
  const link = document.querySelector<HTMLAnchorElement>('article.reading a[data-href]')!;
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  await act(async () => { link.dispatchEvent(event); });
  expect(event.defaultPrevented).toBe(true);
  expect(opened).toEqual(['https://example.com']);
});

test('opens a rendered Live preview link on a plain click and keeps the modifier while editing', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  const opened: string[] = [];
  const text = '# Heading\n\nSee [link](https://example.com) here.\n\nEnd';
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'load_settings') return settings(false, 'live');
    if (command === 'load_session') return JSON.stringify({ version: 1, folder: null, tabs: ['/notes/remembered.md'], active: 0, expanded: [], folds: {} });
    if (command === 'open_path') return { file: { id: 2, name: 'remembered.md', path: '/notes/remembered.md' }, text };
    if (command === 'render_markdown') return '<p>See <a href="https://example.com">link</a> here.</p>';
    if (command === 'open_external') { opened.push((args as { url: string }).url); return; }
    return original(command, args);
  });
  await start();
  await until(() => !!document.querySelector('.cm-content .live-link[data-rendered="true"][data-href]'));
  const rendered = document.querySelector<HTMLElement>('.cm-content .live-link[data-rendered="true"][data-href]')!;
  const before = view().state.selection.main.head;
  const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
  await act(async () => { rendered.dispatchEvent(down); });
  expect(down.defaultPrevented).toBe(true);
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  await act(async () => { rendered.dispatchEvent(click); });
  expect(opened).toEqual(['https://example.com']);
  expect(view().state.selection.main.head).toBe(before);

  const linkAt = text.indexOf('link');
  await act(async () => { view().dispatch({ selection: { anchor: linkAt } }); });
  await settle();
  let editing: HTMLElement | null = null;
  await until(() => {
    editing = document.querySelector<HTMLElement>('.cm-content .live-link[data-href]');
    return !!editing && editing.dataset.rendered === undefined;
  });
  const plain = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
  await act(async () => { editing!.dispatchEvent(plain); });
  expect(opened).toEqual(['https://example.com']);
  const modified = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ctrlKey: true });
  await act(async () => { editing!.dispatchEvent(modified); });
  expect(opened).toEqual(['https://example.com', 'https://example.com']);
});

test('lists plugin PDF exports in File Export and the editor context Export with disabled state', async () => {
  const original = vi.mocked(invoke).getMockImplementation()!;
  vi.mocked(invoke).mockImplementation(async (command, args) => {
    if (command === 'plugin_manage') return { errors: [], plugins: [{ enabled: true, manifest: {
      id: 'io.mdeditor.paper-pdf', name: 'Paper PDF', version: '1.0.0',
      actions: [{ id: 'export', kind: 'export', extension: 'pdf', title: 'Paper PDF' }],
    } }] };
    if (command === 'plugin_open') return 0;
    return original(command, args);
  });
  await start();
  const file = document.querySelector<HTMLElement>('.file-menu summary')!;
  await act(async () => { file.click(); });
  await until(() => [...document.querySelectorAll('.file-menu .submenu-panel button')].some((button) => button.textContent?.trim() === 'Paper PDF'));
  const submenu = document.querySelector<HTMLElement>('.file-menu .menu-submenu')!;
  const pluginButton = () => [...submenu.querySelectorAll<HTMLButtonElement>('.submenu-panel button')]
    .find((button) => button.textContent?.trim() === 'Paper PDF')!;
  expect(pluginButton().disabled).toBe(true);
  // Plugin exports keep their label aligned with the built-in icons without drawing an icon.
  expect(pluginButton().querySelector('svg')).toBeNull();
  expect(pluginButton().querySelector('.menu-icon')).not.toBeNull();

  const content = document.querySelector('.cm-content')!;
  await act(async () => { content.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 })); });
  await until(() => !!document.querySelector('.editor-context-menu'));
  const welcomeExport = [...document.querySelectorAll<HTMLButtonElement>('.editor-context-menu .context-submenu-trigger')]
    .find((button) => button.textContent?.includes('Export'))!;
  expect(welcomeExport.disabled).toBe(true);
  await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  await until(() => !document.querySelector('.editor-context-menu'));

  await act(async () => { view().dispatch({ changes: { from: 0, insert: 'Text' } }); });
  await settle();
  expect(pluginButton().disabled).toBe(false);

  const contextEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 });
  await act(async () => { content.dispatchEvent(contextEvent); });
  await until(() => !!document.querySelector('.editor-context-menu'));
  const exportTrigger = [...document.querySelectorAll<HTMLButtonElement>('.editor-context-menu .context-submenu-trigger')]
    .find((button) => button.textContent?.includes('Export'))!;
  expect(exportTrigger).toBeTruthy();
  await act(async () => { exportTrigger.click(); });
  await until(() => !!document.querySelector('.editor-context-menu .context-panel'));
  const contextButtons = [...document.querySelectorAll<HTMLButtonElement>('.editor-context-menu .context-panel button')];
  expect(contextButtons.map((button) => button.textContent?.trim()))
    .toEqual(['PDF', 'EPUB', 'Word', 'Paper PDF']);
  expect(contextButtons.every((button) => !button.disabled)).toBe(true);
  const contextPlugin = contextButtons.find((button) => button.textContent?.trim() === 'Paper PDF')!;
  expect(contextPlugin.querySelector('svg')).toBeNull();
  expect(contextPlugin.querySelector('.context-icon')).not.toBeNull();
  await act(async () => { contextPlugin.click(); });
  await until(() => !!document.querySelector('dialog.plugin-dialog'));
});

test('file export stays closed without a document and edit commands follow selection', async () => {
  await start();
  const file = document.querySelector<HTMLElement>('.file-menu summary')!;
  await act(async () => { file.click(); });
  const submenu = document.querySelector<HTMLElement>('.file-menu .menu-submenu')!;
  const exportTrigger = submenu.querySelector<HTMLButtonElement>(':scope > button')!;
  expect(exportTrigger.disabled).toBe(true);
  expect(submenu.dataset.disabled).toBe('true');
  expect(submenu.dataset.open).toBe('false');
  // The panel's own buttons must be inert as well, not just hidden by the stylesheet.
  expect([...submenu.querySelectorAll<HTMLButtonElement>('.submenu-panel button')].every((button) => button.disabled)).toBe(true);

  const edit = document.querySelector<HTMLElement>('.edit-menu summary')!;
  await act(async () => { edit.click(); });
  const command = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('.edit-menu .command-list button')]
    .find((button) => button.textContent?.includes(label));
  expect(command('Copy')?.disabled).toBe(true);
  expect(command('Cut')?.disabled).toBe(true);
  expect(command('Undo')?.disabled).toBe(true);
  expect(command('Redo')?.disabled).toBe(true);

  await act(async () => {
    view().dispatch({ changes: { from: 0, insert: 'selected text' }, selection: { anchor: 0, head: 8 } });
  });
  await settle();
  expect(command('Copy')?.disabled).toBe(false);
  expect(command('Cut')?.disabled).toBe(false);
  expect(command('Undo')?.disabled).toBe(false);
  expect(command('Redo')?.disabled).toBe(true);
});
