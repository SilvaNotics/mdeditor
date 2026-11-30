// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { WindowControls, WindowResizers, windowDrag } from './window-chrome';

const api = vi.hoisted(() => ({
  startDragging: vi.fn(() => Promise.resolve()),
  startResizeDragging: vi.fn((_direction: string) => Promise.resolve()),
  toggleMaximize: vi.fn(() => Promise.resolve()),
  minimize: vi.fn(() => Promise.resolve()),
  close: vi.fn(() => Promise.resolve()),
  isMaximized: vi.fn(() => Promise.resolve(false)),
  onResized: vi.fn((handler: () => void) => Promise.resolve(() => handler)),
}));

vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => api }));

declare global {
  // React only wraps updates in `act` when this flag is set.
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const labels = { minimize: 'Minimize', maximize: 'Maximize', restore: 'Restore', close: 'Close' };

const mounted: Array<() => void> = [];

function mount(element: ReactNode) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() => { root.render(element); });
  const unmount = () => {
    act(() => root.unmount());
    host.remove();
  };
  mounted.push(unmount);
  return host;
}

const settle = () => act(async () => { await Promise.resolve(); });

/** The bar is a plain element here; the handlers only look at the event button and target. */
function pointer(target: Element, button = 0) {
  return { button, target } as unknown as ReactPointerEvent<HTMLElement>;
}
function doubleClick(target: Element) {
  return { target } as unknown as ReactMouseEvent<HTMLElement>;
}

afterEach(() => {
  while (mounted.length) mounted.pop()!();
  vi.clearAllMocks();
  api.isMaximized.mockResolvedValue(false);
});

test('draws the window controls in the app theme and mirrors the maximized state', async () => {
  const host = mount(<WindowControls labels={labels} />);
  await settle();
  const controls = [...host.querySelectorAll('.window-control')];
  expect(controls.map((button) => button.getAttribute('aria-label'))).toEqual(['Minimize', 'Maximize', 'Close']);
  expect(api.isMaximized).toHaveBeenCalledTimes(1);
  expect(api.onResized).toHaveBeenCalledTimes(1);

  api.isMaximized.mockResolvedValue(true);
  api.onResized.mock.calls[0]![0]();
  await settle();
  expect(controls[1]!.getAttribute('aria-label')).toBe('Restore');
});

test('the controls minimize, maximize and close the window', async () => {
  const host = mount(<WindowControls labels={labels} />);
  await settle();
  const [minimize, maximize, close] = [...host.querySelectorAll<HTMLButtonElement>('.window-control')];
  act(() => minimize!.click());
  act(() => maximize!.click());
  act(() => close!.click());
  expect(api.minimize).toHaveBeenCalledTimes(1);
  expect(api.toggleMaximize).toHaveBeenCalledTimes(1);
  expect(api.close).toHaveBeenCalledTimes(1);
});

test('empty space in the bar drags the window, controls and tabs do not', () => {
  const bar = document.createElement('div');
  const title = document.createElement('span');
  bar.append(title);
  windowDrag.onPointerDown(pointer(bar));
  windowDrag.onPointerDown(pointer(title));
  expect(api.startDragging).toHaveBeenCalledTimes(2);

  const tab = document.createElement('div');
  tab.className = 'tab';
  windowDrag.onPointerDown(pointer(tab));
  windowDrag.onPointerDown(pointer(bar, 2));
  expect(api.startDragging).toHaveBeenCalledTimes(2);
});

test('double clicking the bar toggles the maximized window', () => {
  const bar = document.createElement('div');
  const button = document.createElement('button');
  bar.append(button);
  windowDrag.onDoubleClick(doubleClick(bar));
  expect(api.toggleMaximize).toHaveBeenCalledTimes(1);
  windowDrag.onDoubleClick(doubleClick(button));
  expect(api.toggleMaximize).toHaveBeenCalledTimes(1);
});

test('offers one resize handle per edge and corner of the frameless window', () => {
  const host = mount(<WindowResizers />);
  const handles = [...host.querySelectorAll('.window-resize')];
  expect(handles.map((handle) => handle.getAttribute('data-edge'))).toEqual(['n', 'e', 's', 'w', 'ne', 'nw', 'se', 'sw']);

  const expected = ['North', 'East', 'South', 'West', 'NorthEast', 'NorthWest', 'SouthEast', 'SouthWest'];
  handles.forEach((handle) => handle.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 })));
  expect(api.startResizeDragging.mock.calls.map((call) => call[0])).toEqual(expected);
});
