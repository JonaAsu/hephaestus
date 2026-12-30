import { legible } from '../../lib/agent-style';
import { useEffect, useRef, type ReactNode } from 'react';
import type { CatalogDomain, CatalogProject, ProjectActivity } from '@aisd/core';
import { Menu } from '../../components/Menu';
import { Select } from '../../components/Select';
import { SidePanelToggle } from '../../components/SidePanelToggle';
import { plural, t } from '../../i18n';
import { formatRelative } from '../../lib/format';
import { projectWarnings, visibleOrder, type ListFilter } from './projects-model';

interface ProjectListProps {
  /** Clases de visibilidad (en el celular la lista se oculta mientras se ve un proyecto). */
  className?: string;
  /** Todos los dominios (para los chips de filtro). */
  all: readonly CatalogDomain[];
  /** Los dominios ya filtrados y ordenados (ver `filterCatalog`). */
  dominios: readonly CatalogDomain[];
  filter: ListFilter;
  onFilter: (filter: ListFilter) => void;
  collapsed: ReadonlySet<string>;
  onToggleDomain: (id: string) => void;
  activity: ReadonlyMap<string, ProjectActivity>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /**
   * Las acciones sobre los dominios (agregar un proyecto, editar, borrar) son de Proyectos: las otras pantallas que
   * reusan la lista no las pasan y el dominio queda sin menú.
   */
  onNewProject?: (domain: CatalogDomain) => void;
  onEditDomain?: (domain: CatalogDomain) => void;
  onDeleteDomain?: (domain: CatalogDomain) => void;
  /** Qué se muestra debajo del nombre y a la derecha de cada proyecto; por defecto, su última ejecución y las tareas activas. */
  rowInfo?: (project: CatalogProject) => RowInfo;
  /** Pliega la lista (desde `lg`: en el celular la lista ocupa toda la pantalla). */
  onCollapse?: () => void;
}

export interface RowInfo {
  detalle: ReactNode;
  insignia?: ReactNode;
}

/**
 * Lista de proyectos agrupada por dominio: buscador (atajo «/»), chips por dominio, dominios plegables y una fila por
 * proyecto con lo justo (tareas activas, última ejecución y un ⚠ si algo falta). ↑/↓ recorren los proyectos visibles.
 */
export function ProjectList({ className = 'flex', all, dominios, filter, onFilter, collapsed, onToggleDomain, activity, selectedId, onSelect, onNewProject, onEditDomain, onDeleteDomain, rowInfo, onCollapse }: ProjectListProps) {
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const order = visibleOrder(dominios, collapsed);

  // «/» en cualquier lugar de la pantalla (fuera de un campo) enfoca el buscador.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const typing = target !== null && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && document.querySelector('[role="dialog"]') === null) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const move = (delta: number): void => {
    if (order.length === 0) return;
    const index = order.findIndex((p) => p.id === selectedId);
    const next = order[index === -1 ? 0 : Math.min(order.length - 1, Math.max(0, index + delta))]!;
    onSelect(next.id);
    // El foco acompaña a la fila elegida (así ↑/↓ siguen funcionando y el lector anuncia el proyecto).
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-project="${next.id}"]`)?.focus());
  };

  return (
    <div className={`${className} min-h-0 flex-col border-line lg:border-r`}>
      <div className="space-y-2.5 border-b border-line p-3">
        <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line-strong bg-card px-3 py-1.5 focus-within:border-amber">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--color-ink-mute)" strokeWidth="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.2" />
            <path d="M10.2 10.2L14 14" />
          </svg>
          <span className="sr-only">{t('Buscar proyectos')}</span>
          <input
            ref={search}
            type="search"
            value={filter.texto}
            onChange={(e) => onFilter({ ...filter, texto: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                // Desde el buscador, ↓ va al proyecto elegido (o al primero); de ahí en más, ↑/↓ recorren.
                move(0);
              }
            }}
            placeholder={t('Buscar proyectos…')}
            className="w-full bg-transparent text-sm outline-none placeholder:text-ink-mute"
          />
          <kbd className="rounded border border-line-strong px-1 font-mono text-[0.625rem] text-ink-mute" aria-hidden="true">
            {'/'}
          </kbd>
        </label>
          {onCollapse !== undefined && <SidePanelToggle collapsed={false} label={t('Ocultar la lista de proyectos')} onToggle={onCollapse} className="hidden lg:grid" />}
        </div>
        {all.length > 1 && (
          <Select
            label={t('Filtrar por dominio')}
            placeholder={t('Todos los dominios')}
            value={filter.dominioId ?? ''}
            options={[
              { value: '', label: t('Todos los dominios') },
              ...all.map((domain) => ({ value: domain.id, label: domain.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: domain.color }} aria-hidden="true" /> })),
            ]}
            onChange={(value) => onFilter({ ...filter, dominioId: value === '' ? null : value })}
            className="w-full rounded-lg border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-ink-mute focus:border-amber"
          />
        )}
      </div>

      <div
        ref={list}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(e.key === 'ArrowDown' ? 1 : -1);
          }
        }}
      >
        {dominios.length === 0 && filter.texto !== '' && <p className="px-1 text-sm text-ink-mute">{t('Ningún proyecto coincide con «{texto}».', { texto: filter.texto })}</p>}
        {dominios.map((domain) => {
          const isCollapsed = collapsed.has(domain.id);
          return (
            <section key={domain.id} aria-label={domain.nombre}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-expanded={!isCollapsed}
                  onClick={() => onToggleDomain(domain.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs font-bold uppercase tracking-wider hover:bg-overlay"
                  style={{ color: legible(domain.color) }}
                >
                  <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={`shrink-0 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}>
                    <path d="M2.5 4.5L6 8l3.5-3.5" />
                  </svg>
                  <span className="truncate">{domain.nombre}</span>
                  <span className="font-mono text-[0.65625rem] font-normal normal-case text-ink-mute">{domain.proyectos.length}</span>
                </button>
                {onNewProject !== undefined && onEditDomain !== undefined && onDeleteDomain !== undefined && (
                  <Menu
                    label={t('Acciones del dominio {nombre}', { nombre: domain.nombre })}
                    items={[
                      { label: t('+ Proyecto'), onSelect: () => onNewProject(domain) },
                      { label: t('Editar nombre y color'), onSelect: () => onEditDomain(domain) },
                      { label: domain.proyectos.length > 0 ? t('Borrar (primero mové o borrá sus proyectos)') : t('Borrar'), onSelect: () => onDeleteDomain(domain), disabled: domain.proyectos.length > 0 },
                    ]}
                  />
                )}
              </div>
              {!isCollapsed && (
                <ul className="mt-1 space-y-0.5">
                  {domain.proyectos.length === 0 && (
                    <li>
                      {onNewProject === undefined ? (
                        <p className="px-3 py-1.5 text-xs text-ink-mute">{t('Sin proyectos.')}</p>
                      ) : (
                        <button type="button" onClick={() => onNewProject(domain)} className="w-full rounded-md px-3 py-1.5 text-left text-xs text-ink-mute hover:bg-overlay hover:text-ink">
                          {t('Sin proyectos. + Agregar uno')}
                        </button>
                      )}
                    </li>
                  )}
                  {domain.proyectos.map((project) => (
                    <li key={project.id}>
                      <ProjectRow project={project} color={domain.color} info={rowInfo === undefined ? activityInfo(project, activity.get(project.id)) : rowInfo(project)} selected={project.id === selectedId} onSelect={() => onSelect(project.id)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** Lo de siempre en Proyectos: cuándo se ejecutó por última vez y cuántas tareas tiene activas. */
function activityInfo(project: CatalogProject, activity: ProjectActivity | undefined): RowInfo {
  return {
    detalle: activity ? t('ejecutado {cuando}', { cuando: formatRelative(activity.ultimaAt) }) : t('sin ejecuciones'),
    insignia:
      project.tareasActivas > 0 ? (
        <span className="rounded-full border border-run/40 px-1.5 font-mono text-[0.625rem] text-run" title={plural(project.tareasActivas, '{n} tarea en cola o ejecutándose', '{n} tareas en cola o ejecutándose')}>
          {project.tareasActivas}
        </span>
      ) : undefined,
  };
}

function ProjectRow({ project, color, info, selected, onSelect }: { project: CatalogProject; color: string; info: RowInfo; selected: boolean; onSelect: () => void }) {
  const warnings = projectWarnings(project);
  const warning =
    warnings[0] === 'sinComponentes' ? t('Sin componentes: sus tareas no tienen dónde ejecutarse') : warnings[0] === 'cwdInexistente' ? t('Alguna carpeta de sus componentes no existe en esta máquina') : null;
  return (
    <button
      type="button"
      data-project={project.id}
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left ${selected ? 'bg-overlay text-ink' : 'text-ink-soft hover:bg-overlay hover:text-ink'}`}
    >
      <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.8125rem] font-semibold">{project.nombre}</span>{' '}
        <span className="block truncate font-mono text-[0.65625rem] text-ink-mute">{info.detalle}</span>
      </span>
      {info.insignia}
      {warning !== null && (
        <span className="text-amber-soft" title={warning} role="img" aria-label={warning}>
          {'⚠'}
        </span>
      )}
    </button>
  );
}
