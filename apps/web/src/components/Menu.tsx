import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
}

/**
 * Menú desplegable accesible: aria-haspopup, flechas para moverse, Escape y click fuera para cerrar.
 * `trigger`: botón con texto (su contenido y sus clases) en vez del ícono «⋯».
 */
export function Menu({ label, items, trigger }: { label: string; items: MenuItem[]; trigger?: { content: ReactNode; className: string } }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
    const onPointer = (event: MouseEvent): void => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  // Se abre hacia la izquierda del botón; si ahí no entra (un botón pegado al borde en el celular), hacia la derecha.
  useLayoutEffect(() => {
    if (!open) return;
    const panel = root.current?.querySelector<HTMLElement>('[role="menu"]');
    if (panel && panel.getBoundingClientRect().left < 0) {
      panel.style.left = '0';
      panel.style.right = 'auto';
    }
  }, [open]);

  function onKeyDown(event: React.KeyboardEvent): void {
    if (event.key === 'Escape' && open) {
      event.stopPropagation();
      setOpen(false);
      root.current?.querySelector<HTMLElement>('button[aria-haspopup]')?.focus();
      return;
    }
    if (!open || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
    event.preventDefault();
    const enabled = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    if (enabled.length === 0) return;
    const index = enabled.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? (index + 1) % enabled.length : (index - 1 + enabled.length) % enabled.length;
    enabled[next]?.focus();
  }

  if (items.length === 0) return null;

  return (
    <div ref={root} className="relative" onKeyDown={onKeyDown}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={trigger?.className ?? 'inline-flex size-7 items-center justify-center rounded-md text-ink-mute hover:bg-overlay hover:text-ink focus-visible:outline-2 focus-visible:outline-amber'}
      >
        {trigger?.content ?? (
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <circle cx="3.5" cy="8" r="1.3" />
            <circle cx="8" cy="8" r="1.3" />
            <circle cx="12.5" cy="8" r="1.3" />
          </svg>
        )}
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={label} className="absolute right-0 z-20 mt-1 min-w-48 rounded-lg border border-line-strong bg-raised py-1 shadow-xl">
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              className="block w-full px-3 py-2 text-left text-sm text-ink hover:bg-overlay disabled:opacity-40"
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
