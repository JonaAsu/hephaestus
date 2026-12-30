import { useEffect, useId, useRef, useState } from 'react';
import { DIRECT_ROLE, templateUse } from '@aisd/core';
import type { RoleSummary } from '../../api/client';
import { t } from '../../i18n';
import { matches } from '../../lib/text';

interface Choice {
  id: string;
  titulo: string;
  nombre: string | null;
  descripcion: string;
}

type GroupId = 'directo' | 'empezar' | 'continuar' | 'fijo';

/**
 * Las opciones agrupadas por para qué sirven, en el orden en que se muestran: sin plantilla, para empezar una tarea
 * (envuelven tu descripción), para pasos siguientes (trabajan sobre el resultado del paso anterior) y prompts fijos.
 */
export function templateGroups(roles: readonly RoleSummary[]): Array<{ id: GroupId; titulo: string; ayuda: string | null; choices: Choice[] }> {
  const toChoice = (r: RoleSummary): Choice => ({ id: r.rol, titulo: r.titulo || r.rol, nombre: r.rol, descripcion: r.descripcion });
  const of = (uso: ReturnType<typeof templateUse>) => roles.filter((r) => templateUse(r.plantilla) === uso).map(toChoice);
  return [
    { id: 'directo', titulo: t('Sin plantilla'), ayuda: null, choices: [{ id: DIRECT_ROLE, titulo: t('Sin plantilla'), nombre: null, descripcion: t('El agente recibe tu descripción (o el prompt mejorado) tal cual.') }] },
    { id: 'empezar', titulo: t('Para empezar una tarea'), ayuda: t('Envuelven tu descripción con instrucciones.'), choices: of('empezar') },
    { id: 'continuar', titulo: t('Para pasos siguientes'), ayuda: t('Trabajan sobre el resultado del paso anterior: van del paso 2 en adelante.'), choices: of('continuar') },
    { id: 'fijo', titulo: t('Prompts fijos'), ayuda: t('Un texto completo que el agente recibe tal cual.'), choices: of('fijo') },
  ];
}

interface TemplatePickerProps {
  id: string;
  roles: readonly RoleSummary[];
  value: string;
  onChange: (rol: string) => void;
  disabled?: boolean;
  invalid?: boolean;
}

/**
 * Elige el marco del prompt de un paso. A diferencia de una lista plana, agrupa las opciones por lo que hacen (sin
 * plantilla / de paso / prompt fijo) y muestra para qué sirve cada una (el texto de la elegida lo muestra el formulario). Teclado: ↓/↑ recorren, Enter elige, Escape cierra; se puede escribir para filtrar.
 */
export function TemplatePicker({ id, roles, value, onChange, disabled = false, invalid = false }: TemplatePickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const listId = useId();

  const groups = templateGroups(roles)
    .map((g) => ({ ...g, choices: g.choices.filter((c) => matches(`${c.titulo} ${c.nombre ?? ''} ${c.descripcion}`, query)) }))
    .filter((g) => g.choices.length > 0);
  const flat = groups.flatMap((g) => g.choices);
  const current = templateGroups(roles).flatMap((g) => g.choices.map((c) => ({ ...c, grupo: g.id }))).find((c) => c.id === value);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent): void => {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    return () => document.removeEventListener('mousedown', onPointer);
  }, [open]);

  const pick = (rol: string): void => {
    onChange(rol);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'Escape') {
      // Solo cierra la lista: no debe llegar al diálogo y descartar la tarea.
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (flat.length > 0) setActive((i) => (i + (event.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const choice = flat[Math.min(active, flat.length - 1)];
      if (choice) pick(choice.id);
    }
  };

  const kindLabel = current?.grupo === 'empezar' ? t('para empezar') : current?.grupo === 'continuar' ? t('para pasos siguientes') : current?.grupo === 'fijo' ? t('prompt fijo') : null;

  return (
    <div>
    <div ref={root} className="relative">
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-invalid={invalid || undefined}
        onClick={() => {
          setOpen(!open);
          setActive(Math.max(0, flat.findIndex((c) => c.id === value)));
        }}
        className={`flex w-full items-center gap-2 rounded-lg border bg-panel px-3 py-2 text-left text-sm disabled:opacity-40 ${invalid ? 'border-bad' : 'border-line-strong'} focus:border-amber`}
      >
        <span className="min-w-0 flex-1 truncate">{current ? current.titulo : value === '' ? t('Elegí una plantilla…') : value}</span>
        {kindLabel && <span className="shrink-0 rounded-full border border-line-strong px-2 text-[0.65625rem] text-ink-mute">{kindLabel}</span>}
        <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.6" className={`shrink-0 text-ink-mute transition-transform ${open ? 'rotate-180' : ''}`}>
          <path d="M2.5 4.5L6 8l3.5-3.5" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 rounded-xl border border-line-strong bg-raised shadow-2xl">
          <div className="border-b border-line p-2">
            <input
              type="search"
              autoFocus
              aria-label={t('Buscar plantilla')}
              aria-controls={listId}
              aria-activedescendant={flat[active] ? `${listId}-${flat[active].id}` : undefined}
              placeholder={t('Buscar plantilla…')}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              className="w-full rounded-md border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-ink-mute focus:border-amber"
            />
          </div>
          <div id={listId} role="listbox" aria-label={t('Plantilla')} className="max-h-80 overflow-y-auto py-1">
            {groups.map((group) => (
              <div key={group.id} role="group" aria-label={group.titulo}>
                {group.id !== 'directo' && (
                  <div className="px-3 pb-1 pt-2.5">
                    <p className="text-[0.65625rem] font-bold uppercase tracking-wider text-ink-mute">{group.titulo}</p>
                    {group.ayuda !== null && <p className="text-[0.6875rem] text-ink-mute">{group.ayuda}</p>}
                  </div>
                )}
                {group.choices.map((choice) => {
                  const index = flat.indexOf(choice);
                  return (
                    <div
                      key={choice.id}
                      id={`${listId}-${choice.id}`}
                      role="option"
                      aria-selected={choice.id === value}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(choice.id);
                      }}
                      onMouseMove={() => setActive(index)}
                      className={`cursor-pointer px-3 py-2 ${index === active ? 'bg-overlay' : ''}`}
                    >
                      <span className="flex items-baseline gap-2">
                        <span className="text-sm font-semibold text-ink">{choice.titulo}</span>
                        {choice.nombre !== null && choice.nombre !== choice.titulo && <code className="font-mono text-[0.65625rem] text-ink-mute">{choice.nombre}</code>}
                        {choice.id === value && <span className="ml-auto text-xs text-amber-soft" aria-hidden="true">{'✓'}</span>}
                      </span>
                      {choice.descripcion !== '' && <span className="block text-xs text-ink-mute">{choice.descripcion}</span>}
                    </div>
                  );
                })}
              </div>
            ))}
            {flat.length === 0 && <p className="px-3 py-2 text-xs text-ink-mute">{t('Sin coincidencias.')}</p>}
          </div>
        </div>
      )}
    </div>

    </div>
  );
}
