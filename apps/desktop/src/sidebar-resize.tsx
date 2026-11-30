import { useRef, type PointerEvent } from 'react';

const MIN_WIDTH = 160;
const MAX_WIDTH = 480;
const MIN_DOCUMENT_WIDTH = 336;

export function panelLimit(viewport: number, bothDocked: boolean) {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.floor((viewport - MIN_DOCUMENT_WIDTH) / (bothDocked ? 2 : 1))));
}

export function SidebarResize({ side, label, controls, width, limit, onResize }: {
  side: 'left' | 'right';
  label: string;
  controls: string;
  width: number;
  limit: number;
  onResize: (width: number) => void;
}) {
  const drag = useRef<{ x: number; width: number } | null>(null);
  const direction = side === 'left' ? 1 : -1;
  const resize = (next: number) => onResize(Math.max(MIN_WIDTH, Math.min(limit, Math.round(next))));

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, width };
  }

  return <div className={`sidebar-resize sidebar-resize-${side}`} role="separator" tabIndex={0}
    aria-label={label} aria-controls={controls} aria-orientation="vertical"
    aria-valuemin={MIN_WIDTH} aria-valuemax={limit} aria-valuenow={width}
    onPointerDown={start} onLostPointerCapture={() => { drag.current = null; }}
    onPointerMove={(event) => {
      if (drag.current && event.currentTarget.hasPointerCapture(event.pointerId)) {
        resize(drag.current.width + (event.clientX - drag.current.x) * direction);
      }
    }} onKeyDown={(event) => {
      const next = event.key === 'ArrowLeft' ? width - direction * 16
        : event.key === 'ArrowRight' ? width + direction * 16
        : event.key === 'Home' ? MIN_WIDTH : event.key === 'End' ? limit : null;
      if (next === null) return;
      event.preventDefault();
      resize(next);
    }} />;
}
