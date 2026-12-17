// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, test, vi } from 'vitest';
import { FileTree, type Folder, type MutationResult } from './workspace';

const api = vi.hoisted(() => ({
  invoke: vi.fn((command: string): Promise<unknown> => {
    if (command === 'workspace_rename' || command === 'workspace_delete' || command === 'workspace_move') {
      return Promise.resolve({ affectedTabs: [], closedIds: [] } satisfies MutationResult);
    }
    return Promise.resolve(command === 'workspace_create_file' ? '/notes/new.md' : null);
  }),
}));

const dragApi = vi.hoisted(() => ({
  tauri: false,
  handler: undefined as ((event: { payload: unknown }) => void) | undefined,
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: api.invoke, isTauri: () => dragApi.tauri, Channel: class { onmessage: unknown } }));
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    onDragDropEvent: (handler: (event: { payload: unknown }) => void) => {
      dragApi.handler = handler;
      return Promise.resolve(() => { dragApi.handler = undefined; });
    },
  }),
}));

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const mounted: Array<() => void> = [];

function mount(element: ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => { root.render(element); });
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  api.invoke.mockClear();
  dragApi.tauri = false;
  dragApi.handler = undefined;
});

const folder: Folder = {
  name: 'notes',
  path: '/notes',
  entries: [
    { name: 'sub', directory: true },
    { name: 'a.md', directory: false },
  ],
};

const tree = (overrides: Record<string, unknown> = {}) => <FileTree
  folder={folder} hidden={false} refresh={0} footer={null} resize={null}
  onNew={() => {}} onPick={() => {}} onRefresh={() => Promise.resolve()} onClose={() => {}}
  onMutated={() => {}} onError={() => {}} disabled={false} activeParts={null}
  expanded={new Set()} onToggleFolder={() => {}} onOpen={() => {}} onFocusFolder={() => {}} {...overrides} />;

function row(host: HTMLElement, name: string) {
  const button = host.querySelector<HTMLButtonElement>(`button[title="${name}"]`);
  if (!button) throw new Error(`no row for ${name}`);
  return button;
}

function type(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

test('every level of the tree is a list, so the indentation rule can match', () => {
  const host = mount(tree());
  // `.tree-list .tree-list` is what indents a branch; the root has to be a list as well or the
  // first level of children lines up with its parent.
  expect(host.querySelector('.tree-scroll > ul.tree-list')).toBeTruthy();
  expect(host.querySelectorAll('ul.tree-list').length).toBeGreaterThan(0);
});

test('the tree label leaves the Markdown extension out', () => {
  const host = mount(tree());
  expect(row(host, 'a.md').textContent).toBe('a');
});

test('clicking the empty area targets the workspace root again', async () => {
  const host = mount(tree());
  act(() => { row(host, 'sub').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  act(() => {
    host.querySelector('.tree-scroll')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  const add = host.querySelector<HTMLButtonElement>('button[title="New file"]');
  act(() => add!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  type(input!, 'root.md');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).toHaveBeenCalledWith('workspace_create_file', { folderParts: [], name: 'root.md' });
});

test('renaming a file from its context menu calls the bridge with the new name', async () => {
  const host = mount(tree());
  act(() => {
    row(host, 'a.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
  });
  const rename = [...host.querySelectorAll<HTMLButtonElement>('.context-menu button')]
    .find((button) => button.textContent === 'Rename');
  expect(rename).toBeTruthy();
  act(() => rename!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  expect(input).toBeTruthy();
  type(input!, 'b.md');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).toHaveBeenCalledWith('workspace_rename', { parts: ['a.md'], newName: 'b.md' });
});

test('clicking the inline name field keeps it open for editing', () => {
  const host = mount(tree());
  act(() => { host.querySelector<HTMLButtonElement>('button[title="New file"]')!.click(); });
  const input = host.querySelector<HTMLInputElement>('.tree-editor input')!;
  expect(input).toBeTruthy();

  act(() => { input.click(); });

  expect(input.isConnected).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(api.invoke).not.toHaveBeenCalled();
});

test('the header button creates a file in the selected folder', async () => {
  const host = mount(tree());
  // Selecting the branch is what the header's new-file button acts on.
  act(() => { row(host, 'sub').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const add = host.querySelector<HTMLButtonElement>('button[title="New file"]');
  expect(add).toBeTruthy();
  act(() => add!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  expect(input).toBeTruthy();
  type(input!, 'new.md');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).toHaveBeenCalledWith('workspace_create_file', { folderParts: ['sub'], name: 'new.md' });
});

test('an empty name is not sent to the bridge', async () => {
  const host = mount(tree());
  act(() => { row(host, 'sub').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true })); });
  const create = [...host.querySelectorAll<HTMLButtonElement>('.context-menu button')]
    .find((button) => button.textContent === 'New folder');
  act(() => create!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  type(input!, '   ');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).not.toHaveBeenCalled();
});

test('a folder owns the drop target for the rows inside it', async () => {
  const host = mount(tree({ expanded: new Set(['sub']) }));
  await settle();
  // Without this attribute on the nested list, a drop on `sub/a.md` would climb to the root's
  // `.tree-scroll` target and move the file to the top level.
  expect(host.querySelector('ul.tree-list[data-drop-parts=\'["sub"]\']')).toBeTruthy();
});

test('renaming a folder keeps its folder kind and does not append an extension', async () => {
  const host = mount(tree());
  act(() => {
    row(host, 'sub').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
  });
  const rename = [...host.querySelectorAll<HTMLButtonElement>('.context-menu button')]
    .find((button) => button.textContent === 'Rename');
  act(() => rename!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  type(input!, 'renamed');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).toHaveBeenCalledWith('workspace_rename', { parts: ['sub'], newName: 'renamed' });
});

test('a renamed file keeps a Markdown extension', async () => {
  const host = mount(tree());
  act(() => {
    row(host, 'a.md').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 20, clientY: 20 }));
  });
  const rename = [...host.querySelectorAll<HTMLButtonElement>('.context-menu button')]
    .find((button) => button.textContent === 'Rename');
  act(() => rename!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  type(input!, 'renamed');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).toHaveBeenCalledWith('workspace_rename', { parts: ['a.md'], newName: 'renamed.md' });
});

test('a new file gets the default Markdown extension when the name has none', async () => {
  const host = mount(tree());
  act(() => { row(host, 'sub').dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  const add = host.querySelector<HTMLButtonElement>('button[title="New file"]');
  act(() => add!.click());

  const input = host.querySelector<HTMLInputElement>('.tree-editor input');
  type(input!, 'notes');
  act(() => { input!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  await settle();

  expect(api.invoke).toHaveBeenCalledWith('workspace_create_file', { folderParts: ['sub'], name: 'notes.md' });
});

test('a drop that returns from an OS drag uses the newest move handler', async () => {
  dragApi.tauri = true;
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const first = vi.fn();
  const second = vi.fn();
  act(() => root.render(tree({ onMutated: first })));
  act(() => root.render(tree({ onMutated: second })));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: undefined });
  });
  await settle();

  const scroll = host.querySelector('.tree-scroll')!;
  // jsdom has no layout, so point the hit test at the droppable tree area.
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => scroll });

  // Drag the row out of the window: the pointer handler arms the native drag for the OS.
  const button = row(host, 'a.md');
  act(() => {
    button.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: 10 }));
    button.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: 3000, clientY: 10 }));
  });
  await settle();
  expect(dragApi.handler).toBeTruthy();
  expect(api.invoke).toHaveBeenCalledWith('plugin:drag|start_drag', expect.anything());

  // Dropping the same path back into the tree is a move, not a copy. It must use the callback
  // from the latest render: the effect that owns this listener is never re-created for tabs.
  act(() => {
    dragApi.handler!({ payload: { type: 'drop', paths: ['/notes/a.md'], position: { x: 20, y: 20 } } });
  });
  await settle();
  await settle();
  expect(api.invoke).toHaveBeenCalledWith('workspace_move', { fromParts: ['a.md'], toFolderParts: [] });
  expect(second).toHaveBeenCalledTimes(1);
  expect(first).not.toHaveBeenCalled();
});
