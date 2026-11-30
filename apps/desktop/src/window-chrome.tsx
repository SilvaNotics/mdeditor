import { useEffect, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';

// The package keeps this union private, so it is repeated here.
type ResizeDirection = 'East' | 'North' | 'NorthEast' | 'NorthWest' | 'South' | 'SouthEast' | 'SouthWest' | 'West';

// macOS keeps its native traffic lights; every other platform draws its own controls so the top
// bar can use the app theme instead of the OS accent colour.
export const nativeChrome = navigator.platform.startsWith('Mac');

const directions: Record<string, ResizeDirection> = {
  n: 'North', e: 'East', s: 'South', w: 'West',
  ne: 'NorthEast', nw: 'NorthWest', se: 'SouthEast', sw: 'SouthWest',
};

const edges = Object.keys(directions);

// Menus, tabs and the controls keep their own behaviour; the empty space of the bar is the frame.
const interactive = 'button, .tab, summary, .menu';

/**
 * Drag gestures for the top bar: empty space drags the window, double click maximizes. macOS keeps
 * the system title bar area, so the caller leaves `onDoubleClick` off there and AppKit zooms.
 */
export const windowDrag = {
  onPointerDown(event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || (event.target as Element).closest(interactive)) return;
    void getCurrentWindow().startDragging().catch(() => {});
  },
  onDoubleClick(event: ReactMouseEvent<HTMLElement>) {
    if ((event.target as Element).closest(interactive)) return;
    void getCurrentWindow().toggleMaximize().catch(() => {});
  },
};

/** Invisible strips along the window borders: a frameless window cannot be resized by the OS. */
export function WindowResizers() {
  if (nativeChrome) return null;
  return <>{edges.map((edge) => <div key={edge} className="window-resize" data-edge={edge}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      void getCurrentWindow().startResizeDragging(directions[edge]!).catch(() => {});
    }} />)}</>;
}

/** The minimize/maximize/close cluster of the frameless title bar, drawn in the app theme. */
export function WindowControls({ labels }: {
  labels: { minimize: string; maximize: string; restore: string; close: string };
}) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (nativeChrome) return;
    const window = getCurrentWindow();
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const read = () => void window.isMaximized().then((value) => { if (!disposed) setMaximized(value); }).catch(() => {});
    read();
    void window.onResized(read).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  const run = (action: 'minimize' | 'toggleMaximize' | 'close') => () => {
    const window = getCurrentWindow();
    const call = action === 'minimize' ? window.minimize() : action === 'toggleMaximize' ? window.toggleMaximize() : window.close();
    void call.catch(() => {});
  };

  return <div className="window-controls">
    <button type="button" className="window-control" title={labels.minimize} aria-label={labels.minimize}
      onClick={run('minimize')}>
      <Minus size={14} aria-hidden="true" />
    </button>
    <button type="button" className="window-control" title={maximized ? labels.restore : labels.maximize}
      aria-label={maximized ? labels.restore : labels.maximize} onClick={run('toggleMaximize')}>
      {maximized ? <Copy size={12} aria-hidden="true" /> : <Square size={11} aria-hidden="true" />}
    </button>
    <button type="button" className="window-control window-close" title={labels.close} aria-label={labels.close}
      onClick={run('close')}>
      <X size={15} aria-hidden="true" />
    </button>
  </div>;
}
