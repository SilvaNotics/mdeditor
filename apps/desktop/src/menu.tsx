import { useEffect, useRef, type ReactNode } from 'react';

export function Menu({ className, label, children, onOpenChange }: {
  className: string;
  label: ReactNode;
  children: (close: () => void) => ReactNode;
  onOpenChange?: (open: boolean) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);

  useEffect(() => {
    function dismiss(event: PointerEvent) {
      if (menu.current?.open && !event.composedPath().includes(menu.current)) menu.current.open = false;
    }
    window.addEventListener('pointerdown', dismiss);
    return () => window.removeEventListener('pointerdown', dismiss);
  }, []);

  function close() {
    if (!menu.current) return;
    menu.current.open = false;
    trigger.current?.focus();
  }

  return <details ref={menu} className={`menu ${className}`} onToggle={(event) => onOpenChange?.(event.currentTarget.open)} onKeyDown={(event) => {
    if (event.key === 'Escape' && menu.current?.open) {
      event.stopPropagation();
      close();
    }
  }}>
    <summary ref={trigger}>{label}</summary>
    {children(close)}
  </details>;
}
