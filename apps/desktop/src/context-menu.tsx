import { Check, ChevronRight, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export type MenuRow =
  | {
      kind?: 'item';
      label: string;
      icon?: LucideIcon;
      shortcut?: string;
      checked?: boolean;
      disabled?: boolean;
      danger?: boolean;
      onSelect?: () => void;
    }
  | {
      kind: 'submenu';
      label: string;
      icon?: LucideIcon;
      disabled?: boolean;
      items: MenuRow[];
    }
  | { kind: 'separator' }
  | { kind: 'table'; label: string; onPick: (rows: number, cols: number) => void }
  | {
      kind: 'table-custom';
      label: string;
      confirm: string;
      rowsLabel?: string;
      columnsLabel?: string;
      onPick: (rows: number, cols: number) => void;
    }
  | { kind: 'custom'; label: string; content: ReactNode };

type Props = {
  x: number;
  y: number;
  label: string;
  items: MenuRow[];
  onClose: () => void;
};

/** A right-click menu in the file tree's style: fixed, keyboard-dismissable, and portal-mounted so
 * the editor pane's scroll containers cannot clip it. */
export function ContextMenu({ x, y, label, items, onClose }: Props) {
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLElement | null>(null);
  const [position, setPosition] = useState({ x, y });

  // Focus moves into the menu so Arrow keys and Enter work, and returns to the editor on close.
  useEffect(() => {
    previous.current = window.document.activeElement instanceof HTMLElement
      ? window.document.activeElement : null;
    panel.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    return () => previous.current?.focus();
  }, []);

  useLayoutEffect(() => {
    const box = panel.current?.getBoundingClientRect();
    if (!box) return;
    setPosition({
      x: Math.max(8, Math.min(x, window.innerWidth - box.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - box.height - 8)),
    });
  }, [x, y]);

  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (!panel.current?.contains(event.target)) onClose();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (!panel.current) return;
      const buttons = Array.from(panel.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
        .filter((button) => button.getClientRects().length > 0);
      if (!buttons.length) return;
      const active = window.document.activeElement as HTMLElement | null;
      const index = active instanceof HTMLButtonElement ? buttons.indexOf(active) : -1;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const next = index < 0 ? 0 : (index + step + buttons.length) % buttons.length;
        buttons[next]?.focus();
      } else if (event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        buttons[event.key === 'Home' ? 0 : buttons.length - 1]?.focus();
      } else if (event.key === 'ArrowRight' && active?.getAttribute('aria-haspopup') === 'menu') {
        event.preventDefault();
        if (active.getAttribute('aria-expanded') !== 'true') active.click();
        requestAnimationFrame(() => {
          active.parentElement?.querySelector<HTMLButtonElement>('.context-panel button:not([disabled])')?.focus();
        });
      } else if (event.key === 'ArrowLeft' && active?.closest('.context-panel')) {
        event.preventDefault();
        const trigger = active.closest('.context-panel')?.parentElement
          ?.querySelector<HTMLButtonElement>(':scope > button');
        trigger?.focus();
      }
    };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  return createPortal(
    <div className="context-menu editor-context-menu" role="menu" aria-label={label}
      ref={panel} style={{ left: position.x, top: position.y }} onContextMenu={(event) => event.preventDefault()}>
      {items.map((row, index) => <Row key={index} row={row} onClose={onClose} />)}
    </div>,
    window.document.body,
  );
}

function Row({ row, onClose }: { row: MenuRow; onClose: () => void }) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);

  // A fixed-position flyout sits outside the trigger row's box. Closing on the first pointerleave
  // made the flyout impossible to enter with a real mouse; waiting a moment lets the pointer cross
  // the gap, and entering the panel cancels the close.
  const show = () => {
    window.clearTimeout(timer.current);
    setOpen(true);
  };
  const hide = () => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(false), 220);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null);
      return;
    }
    const anchor = trigger.current?.getBoundingClientRect();
    if (!anchor) return;
    const box = panel.current?.getBoundingClientRect();
    const width = box?.width ?? 184;
    const height = box?.height ?? 0;
    // Open to the right of the panel that holds the trigger (the root menu, or a nested flyout), so
    // a second-level flyout does not cover the items of its parent. Flip left near the screen edge.
    const container = trigger.current?.closest('.context-panel')?.getBoundingClientRect()
      ?? trigger.current?.closest('.editor-context-menu')?.getBoundingClientRect();
    const right = container?.right ?? anchor.right;
    const left = right + width <= window.innerWidth - 8 ? right : Math.max(8, anchor.left - width);
    const top = Math.max(8, Math.min(anchor.top - 4, window.innerHeight - height - 8));
    setPosition({ left, top });
  }, [open]);

  if (row.kind === 'separator') return <hr />;
  if (row.kind === 'table') return <TablePicker label={row.label} onPick={(rows, cols) => { onClose(); row.onPick(rows, cols); }} />;
  if (row.kind === 'table-custom') return <CustomTable label={row.label} confirm={row.confirm}
    rowsLabel={row.rowsLabel} columnsLabel={row.columnsLabel}
    onPick={(rows, cols) => { onClose(); row.onPick(rows, cols); }} />;
  if (row.kind === 'custom') return <div className="context-custom">{row.content}</div>;
  if (row.kind === 'submenu') {
    return <div className="context-submenu" data-open={open}
      onPointerEnter={() => !row.disabled && show()} onPointerLeave={hide}>
      <button ref={trigger} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={open}
        disabled={row.disabled} className="context-submenu-trigger"
        onClick={() => {
          if (row.disabled) return;
          if (open) {
            setOpen(false);
            return;
          }
          show();
          requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus());
        }}>
        {row.icon ? <row.icon size={15} aria-hidden="true" /> : <span className="context-icon" />}
        {row.label}<ChevronRight size={14} aria-hidden="true" className="context-arrow" />
      </button>
      {open && <div ref={panel} className="context-panel" role="menu" aria-label={row.label}
        onPointerEnter={show} onPointerLeave={hide}
        style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}>
        {row.items.map((item, index) => <Row key={index} row={item} onClose={onClose} />)}
      </div>}
    </div>;
  }
  return <button type="button" role="menuitem" data-danger={row.danger || undefined}
    disabled={row.disabled} className="context-item" onClick={() => {
      onClose();
      row.onSelect?.();
    }}>
    {row.icon ? <row.icon size={15} aria-hidden="true" /> : <span className="context-icon" />}
    {row.label}
    {row.checked && <Check size={15} aria-hidden="true" className="context-check" />}
    {row.shortcut && <kbd>{row.shortcut}</kbd>}
  </button>;
}

/** The size picker from a mail client's table button: hovering previews the size, the badge names
 * it, and a click inserts exactly that many rows and columns. */
function TablePicker({ label, onPick }: { label: string; onPick: (rows: number, cols: number) => void }) {
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  const rows = 6;
  const cols = 8;
  return <div className="table-picker">
    <div className="table-picker-head">
      <span className="table-picker-label">{label}</span>
      <span className="table-picker-size">{size.rows} × {size.cols}</span>
    </div>
    <div className="table-picker-grid" role="grid" onPointerLeave={() => setSize({ rows: 3, cols: 3 })}>
      {Array.from({ length: rows }, (_, row) => Array.from({ length: cols }, (_, col) => <button
        key={`${row}-${col}`} type="button" role="gridcell" aria-label={`${row + 1} × ${col + 1}`}
        className="table-picker-cell"
        data-on={row < size.rows && col < size.cols}
        data-hot={row === size.rows - 1 && col === size.cols - 1}
        onPointerEnter={() => setSize({ rows: row + 1, cols: col + 1 })}
        onClick={() => onPick(row + 1, col + 1)} />))}
    </div>
  </div>;
}

/** "Custom table": two bounded number fields for a size the grid cannot offer. */
function CustomTable({ label, confirm, rowsLabel, columnsLabel, onPick }: {
  label: string;
  confirm: string;
  rowsLabel?: string;
  columnsLabel?: string;
  onPick: (rows: number, cols: number) => void;
}) {
  const [rows, setRows] = useState('3');
  const [cols, setCols] = useState('3');
  // Keep the field text as typed: clearing it must not snap back to 1 before the next digit.
  const within = (value: string, min: number, max: number) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : null;
  };
  const rowCount = within(rows, 1, 20);
  const colCount = within(cols, 1, 10);
  const create = () => {
    if (rowCount !== null && colCount !== null) onPick(rowCount, colCount);
  };
  return <div className="table-custom">
    <div className="table-custom-head">{label}</div>
    <div className="table-custom-fields">
      <label><span>{rowsLabel ?? 'Rows'}</span>
        <input type="number" min={1} max={20} value={rows} aria-label={rowsLabel ?? 'Rows'}
          onChange={(event) => setRows(event.target.value)}
          onBlur={() => setRows(String(rowCount ?? 3))}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); create(); } }} />
      </label>
      <label><span>{columnsLabel ?? 'Columns'}</span>
        <input type="number" min={1} max={10} value={cols} aria-label={columnsLabel ?? 'Columns'}
          onChange={(event) => setCols(event.target.value)}
          onBlur={() => setCols(String(colCount ?? 3))}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); create(); } }} />
      </label>
    </div>
    <button type="button" className="primary" disabled={rowCount === null || colCount === null}
      onClick={create}>{confirm}</button>
  </div>;
}
