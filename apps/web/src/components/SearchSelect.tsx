import { useId, useRef, useState, type ReactNode } from 'react';
import { t } from '../i18n';
import { useCoarsePointer } from '../lib/media';
import { matches } from '../lib/text';

export interface SearchOption {
  id: string;
  label: string;
  /** Contexto a la derecha (p. ej. el dominio del proyecto); también cuenta para la búsqueda. */
  hint?: string;
  /** Color del punto junto al hint (p. ej. el color del dominio). */
  color?: string;
  /** Ícono a la izquierda (p. ej. la bandera de un idioma); en modo selector también se ve en el campo cerrado. */
  icon?: ReactNode;
}

/** Cuántas opciones se muestran como máximo; el resto se anuncia ("… y N más") y se alcanza afinando la búsqueda. */
const MAX_VISIBLE = 50;

interface SearchSelectProps {
  options: readonly SearchOption[];
  /** Etiqueta accesible del campo. Visible solo si no hay un `<label htmlFor={id}>` externo (ver `id`). */
  label: string;
  placeholder: string;
  disabled?: boolean;
  /** Se eligió una opción. En modo selector (ver `value`) la lista se cierra; si no, sigue abierta. */
  onPick: (id: string) => void;
  /**
   * Modo selector de valor único, controlado: el campo muestra el NOMBRE de la opción elegida (no el
   * texto buscado) y la lista se cierra al elegir. Sin este prop, es el combobox de selección múltiple
   * en secuencia que ya usa SessionsPage (vincular varias sesiones sin reabrir la lista).
   */
  value?: string;
  /** Id del `<input>`, para asociarlo a un `<label htmlFor>` externo (modo selector). */
  id?: string;
  /** Mismo criterio de borde en rojo que el resto del formulario. */
  invalid?: boolean;
  /** Reemplaza las clases por defecto del `<input>` (modo selector: el campo suele ocupar todo el ancho de su celda). */
  className?: string;
  /** Id del elemento con el mensaje de error, para `aria-describedby` (modo selector). */
  describedBy?: string;
  /**
   * Posición y ancho de la lista, en lugar de los de siempre (debajo del campo). Para un campo pegado al borde de un
   * contenedor angosto, como el pie del menú: `bottom-full mb-1 left-0 w-full` la abre hacia arriba y sin salirse.
   */
  listClassName?: string;
}

/**
 * Selector con buscador (combobox): escribís y la lista se filtra ignorando mayúsculas y acentos, por nombre
 * y por contexto. Con muchas opciones (45 proyectos…) un `<select>` plano es inusable.
 *
 * Teclado: ↓/↑ recorren, Enter elige la activa, Escape cierra.
 *
 * Dos modos según `value`:
 * - Sin `value` (multi-pick): elegir ejecuta `onPick` y **deja la lista abierta** con el texto buscado,
 *   para poder elegir varias opciones seguidas; solo se cierra con Escape o al salir del campo.
 * - Con `value` (selector): elegir ejecuta `onPick`, limpia la búsqueda y CIERRA la lista; cerrado, el
 *   campo muestra el nombre de la opción cuyo id coincide con `value` (o el placeholder si no hay ninguna).
 */
export function SearchSelect({ options, label, placeholder, disabled = false, onPick, value, id, invalid = false, className, describedBy, listClassName }: SearchSelectProps) {
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const singleSelect = value !== undefined;
  // Con el dedo y pocas opciones no hay nada que buscar: sin teclado (que tapa la lista y mueve la pantalla al tocar el campo).
  const coarse = useCoarsePointer();
  const sinTeclado = coarse && singleSelect && options.length <= 8;

  // Cerrado, en modo selector, se muestra el nombre de la opción elegida en vez del texto buscado.
  const selected = singleSelect ? options.find((option) => option.id === value) : undefined;
  const selectedLabel = selected?.label ?? '';
  const leadingIcon = singleSelect && !open ? selected?.icon : undefined;
  const displayValue = singleSelect && !open ? selectedLabel : query;

  const filtered = options.filter((option) => matches(`${option.label} ${option.hint ?? ''}`, query));
  const visible = filtered.slice(0, MAX_VISIBLE);
  const activeIndex = Math.min(active, Math.max(0, visible.length - 1));

  function openList(): void {
    if (disabled) return;
    // Arranca con la lista completa: el nombre de la opción elegida no debe quedar filtrando la búsqueda.
    if (singleSelect) setQuery('');
    setOpen(true);
  }

  function pick(id: string): void {
    onPick(id);
    if (singleSelect) {
      // Selector de valor único: una vez elegida la opción, no hay nada más que hacer en el campo.
      setQuery('');
      setOpen(false);
      return;
    }
    // La lista y el texto se conservan; el foco vuelve al campo por si el click lo movió.
    inputRef.current?.focus();
  }

  function onKeyDown(event: React.KeyboardEvent): void {
    if (event.key === 'Escape') {
      // Con la lista abierta, Escape solo la cierra: no debe llegar al Modal que la contiene y descartar el formulario.
      if (open) event.stopPropagation();
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) return openList();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      setActive(visible.length === 0 ? 0 : (activeIndex + delta + visible.length) % visible.length);
      return;
    }
    if (event.key === 'Enter') {
      // Enter solo actúa con la lista abierta: un Enter suelto en el campo no debe vincular nada.
      if (open && visible[activeIndex] !== undefined) {
        event.preventDefault();
        pick(visible[activeIndex].id);
      }
    }
  }

  return (
    <div className="relative">
      <input
        id={id}
        ref={inputRef}
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && visible[activeIndex] ? `${listId}-${activeIndex}` : undefined}
        aria-autocomplete="list"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        autoComplete="off"
        {...(sinTeclado ? { inputMode: 'none' as const } : {})}
        disabled={disabled}
        placeholder={placeholder}
        value={displayValue}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onFocus={openList}
        // Tras Escape el campo conserva el foco: un click debe poder reabrir la lista (onFocus no se dispara de nuevo).
        onClick={openList}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        style={singleSelect ? { paddingRight: '2rem', ...(leadingIcon === undefined ? {} : { paddingLeft: '2.25rem' }) } : undefined}
        className={
          className ??
          `w-52 rounded-lg border ${invalid ? 'border-bad' : 'border-line-strong'} bg-panel px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-ink-mute focus:border-amber disabled:opacity-40`
        }
      />
      {leadingIcon !== undefined && (
        <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 flex -translate-y-1/2">
          {leadingIcon}
        </span>
      )}
      {singleSelect && (
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={`pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-mute transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M2.5 4.5L6 8l3.5-3.5" />
        </svg>
      )}
      {/* La lista solo existe mientras está abierta: con una tarjeta por sesión y decenas de proyectos,
          mantener todas las listas cerradas en el DOM serían miles de nodos ocultos. */}
      {open && (
      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        className={`absolute z-20 max-h-72 overflow-y-auto overscroll-contain rounded-lg border border-line-strong bg-raised py-1 shadow-2xl ${listClassName ?? `top-full mt-1 ${singleSelect ? 'left-0 w-full min-w-56' : 'right-0 w-72'}`}`}
      >
        {visible.map((option, index) => (
          <li
            key={option.id}
            id={`${listId}-${index}`}
            role="option"
            aria-selected={index === activeIndex}
            // mousedown y no click: el click llegaría DESPUÉS del blur que cierra la lista.
            onMouseDown={(e) => {
              e.preventDefault();
              pick(option.id);
            }}
            onMouseMove={() => setActive(index)}
            className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs ${index === activeIndex ? 'bg-overlay text-ink' : 'text-ink-soft'}`}
          >
            {option.icon !== undefined && (
              <span aria-hidden="true" className="flex shrink-0">
                {option.icon}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {option.hint && (
              <span className="flex shrink-0 items-center gap-1.5 font-mono text-[0.65625rem] text-ink-mute">
                {option.color && <span aria-hidden="true" className="size-1.5 rounded-full" style={{ backgroundColor: option.color }} />}
                {option.hint}
              </span>
            )}
          </li>
        ))}
        {visible.length === 0 && <li className="px-3 py-1.5 text-xs text-ink-mute">{t('Sin coincidencias.')}</li>}
        {filtered.length > visible.length && <li className="px-3 py-1.5 text-[0.65625rem] text-ink-mute">{t('… y {n} más: afiná la búsqueda.', { n: filtered.length - visible.length })}</li>}
      </ul>
      )}
    </div>
  );
}
