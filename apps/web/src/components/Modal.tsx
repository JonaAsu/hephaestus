import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { t } from '../i18n';
import { isCoarsePointer } from '../lib/media';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

interface ModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** `drawer` ancla el panel a la derecha (detalle de tarea); `dialog` lo centra (formularios). */
  variant?: 'dialog' | 'drawer';
  /** Ancho máximo del panel (clase de Tailwind). */
  widthClass?: string;
  /** Acciones principales: quedan FIJAS al pie, fuera del área con scroll, para no tener que desplazarse hasta guardar. */
  footer?: ReactNode;
  /**
   * Click fuera del panel lo cierra (por defecto). `false` solo para las confirmaciones finales (borrar, descartar,
   * responder un permiso): ahí un click torpe no debe decidir nada.
   */
  closeOnOutsideClick?: boolean;
}

/**
 * Diálogo modal accesible: role="dialog" + aria-modal, foco atrapado dentro, Escape cierra y el foco
 * vuelve al elemento que lo abrió. Un click fuera del panel también lo cierra, salvo en las confirmaciones
 * finales (`closeOnOutsideClick={false}`).
 */
export function Modal({ title, onClose, children, variant = 'dialog', widthClass = 'max-w-2xl', footer, closeOnOutsideClick = true }: ModalProps) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // El click cuenta como «fuera» solo si EMPIEZA y termina en el fondo: seleccionar texto de un campo y soltar el
  // mouse fuera del panel no debe cerrar nada.
  const pressedOnBackdrop = useRef(false);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = panel.current;
    if (node === null) return;
    // Foco inicial: el primer campo del cuerpo (no el botón de cerrar), o el propio panel.
    // Con el dedo, enfocar un campo abre el teclado al instante y tapa medio formulario: el foco va al panel.
    const target = isCoarsePointer() ? node : (node.querySelector<HTMLElement>('[data-autofocus]') ?? node.querySelector<HTMLElement>(FOCUSABLE) ?? node);
    target.focus();

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) return event.preventDefault();
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !node.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !node.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus();
    };
  }, []);

  // Mobile-first: en el celular el panel ocupa toda la pantalla (sin márgenes ni bordes redondeados); desde `sm`, centrado
  // (diálogo) o pegado a la derecha (cajón).
  const position = variant === 'drawer' ? 'items-stretch justify-end' : 'items-stretch justify-center sm:items-start sm:pt-12';
  const panelShape = variant === 'drawer' ? 'h-full sm:rounded-l-2xl' : 'h-full sm:h-auto sm:max-h-[calc(100dvh-6rem)] sm:rounded-2xl';

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex bg-black/60 sm:p-4 ${position}`}
      data-testid="modal-fondo"
      onMouseDown={(event) => {
        pressedOnBackdrop.current = event.target === event.currentTarget;
      }}
      onClick={(event) => {
        const outside = pressedOnBackdrop.current && event.target === event.currentTarget;
        pressedOnBackdrop.current = false;
        if (outside && closeOnOutsideClick) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`flex w-full ${widthClass} flex-col overflow-hidden border border-line-strong bg-raised shadow-2xl outline-none ${panelShape}`}
      >
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-6 sm:py-4">
          <h2 id={titleId} className="text-lg font-bold">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('Cerrar')} className="grid size-9 place-items-center rounded-md text-ink-mute hover:bg-overlay hover:text-ink">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
            </svg>
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-line bg-raised px-4 py-3 sm:px-6 sm:py-4">{footer}</footer>}
      </div>
    </div>,
    document.body,
  );
}
