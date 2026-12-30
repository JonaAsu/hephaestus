import { formatDateTime } from '../../lib/dates';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { CatalogComponent, CatalogDomain, CatalogProject, ProjectActivity } from '@aisd/core';
import { api } from '../../api/client';
import { buildHash } from '../../app/router';
import { Menu } from '../../components/Menu';
import { Select } from '../../components/Select';
import { plural, t } from '../../i18n';
import { formatRelative } from '../../lib/format';
import { NewTaskModal } from '../board/NewTaskModal';
import { ConsoleDrawer } from './ConsoleDrawer';
import { TasksPanel } from './ProjectHistory';
import { BudgetPanel, ComponentsPanel, LessonsPanel, OverviewPanel, PoliciesPanel, SessionsPanel, ProjectMcpPanel } from './ProjectPanels';
import type { Notice } from './ProjectsPage';
import { PROJECT_TABS, type ProjectTab } from './projects-model';

interface ProjectDetailProps {
  /** Clases de visibilidad (en el celular el detalle reemplaza a la lista). */
  className?: string;
  project: CatalogProject;
  domain: CatalogDomain;
  dominios: readonly CatalogDomain[];
  activity: ProjectActivity | undefined;
  tab: ProjectTab;
  onTab: (tab: ProjectTab) => void;
  onNotice: (notice: Notice) => void;
  /** Algo del catálogo cambió: refrescar la lista y lo que depende de ella. */
  onChanged: () => void;
  onAddComponent: () => void;
  onDelete: () => void;
  onDeleteComponent: (component: CatalogComponent) => void;
}

/** Detalle de un proyecto: encabezado editable en el lugar, accesos a lo relacionado y pestañas. */
export function ProjectDetail({ className = 'flex', project, domain, dominios, activity, tab, onTab, onNotice, onChanged, onAddComponent, onDelete, onDeleteComponent }: ProjectDetailProps) {
  const [creatingTask, setCreatingTask] = useState(false);
  const [consoleRun, setConsoleRun] = useState<string | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const update = useMutation({
    mutationFn: (patch: { nombre?: string; descripcion?: string | null; domainId?: string }) => api.updateProject(project.id, patch),
    onSuccess: (_saved, patch) => {
      onChanged();
      onNotice({ tipo: 'ok', texto: patch.domainId !== undefined ? t('Proyecto movido a {dominio}.', { dominio: dominios.find((d) => d.id === patch.domainId)?.nombre ?? '' }) : t('Proyecto guardado.') });
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });

  const bloqueado = project.tareasActivas > 0;

  // Tablist accesible: ←/→ (y Inicio/Fin) cambian de pestaña y mueven el foco.
  const onTabKey = (event: KeyboardEvent, index: number): void => {
    const last = PROJECT_TABS.length - 1;
    const next = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (next === null) return;
    event.preventDefault();
    onTab(PROJECT_TABS[next]!.id);
    tabRefs.current[next]?.focus();
  };

  return (
    <section aria-label={project.nombre} className={`${className} min-h-0 flex-col`}>
      <header className="space-y-3 border-b border-line px-4 pb-0 pt-3 sm:px-6 sm:pt-4">
        <a href={buildHash('proyectos')} className="inline-flex items-center gap-1 text-xs font-semibold text-ink-soft hover:text-ink lg:hidden">
          {t('← Proyectos')}
        </a>
        <div className="flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <InlineText
              label={t('Nombre del proyecto')}
              value={project.nombre}
              className="text-xl font-bold"
              onSave={(nombre) => update.mutate({ nombre })}
              required
            />
            <InlineText
              label={t('Descripción del proyecto')}
              value={project.descripcion ?? ''}
              placeholder={t('Agregar una descripción…')}
              className="text-sm text-ink-soft"
              multiline
              onSave={(descripcion) => update.mutate({ descripcion: descripcion.trim() === '' ? null : descripcion })}
            />
          </div>
          <div className="w-full sm:w-44">
            <Select
              label={t('Dominio del proyecto')}
              value={domain.id}
              onChange={(domainId) => {
                if (domainId !== domain.id) update.mutate({ domainId });
              }}
              disabled={update.isPending}
              className="w-full rounded-lg border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber"
              options={dominios.map((d) => ({ value: d.id, label: d.nombre, color: d.color, hint: d.id === domain.id ? t('actual') : '' }))}
            />
          </div>
          <button type="button" onClick={() => setCreatingTask(true)} className="rounded-lg bg-amber px-3.5 py-1.5 text-sm font-bold text-on-amber hover:bg-amber-soft">
            {t('+ Nueva tarea')}
          </button>
          <Menu
            label={t('Más acciones de {nombre}', { nombre: project.nombre })}
            items={[
              { label: t('+ Componente'), onSelect: onAddComponent },
              { label: bloqueado ? t('Borrar (tiene tareas en cola o ejecutándose)') : t('Borrar proyecto'), onSelect: onDelete, disabled: bloqueado },
            ]}
          />
        </div>

        <nav aria-label={t('Relacionado con {nombre}', { nombre: project.nombre })} className="flex flex-wrap items-center gap-2 text-[0.6875rem]">
          <a href={buildHash('tablero', { proyecto: project.id })} className="rounded-full border border-line-strong px-2.5 py-0.5 font-mono text-ink-soft hover:border-amber hover:text-amber-soft">
            {plural(project.tareas, '{n} tarea en el tablero →', '{n} tareas en el tablero →')}
          </a>
          <a href={buildHash('sesiones', { proyecto: project.id })} className="rounded-full border border-line-strong px-2.5 py-0.5 font-mono text-ink-soft hover:border-amber hover:text-amber-soft">
            {plural(project.vinculos, '{n} sesión vinculada →', '{n} sesiones vinculadas →')}
          </a>
          <a href={buildHash('archivo', { proyecto: project.id })} className="rounded-full border border-line-strong px-2.5 py-0.5 font-mono text-ink-soft hover:border-amber hover:text-amber-soft">
            {t('Archivo →')}
          </a>
          <span className="font-mono text-ink-mute" title={activity ? formatDateTime(activity.ultimaAt) : undefined}>
            {activity
              ? t('última ejecución {cuando} · {ejecuciones}', { cuando: formatRelative(activity.ultimaAt), ejecuciones: plural(activity.runs, '{n} ejecución', '{n} ejecuciones') })
              : t('sin ejecuciones todavía')}
          </span>
        </nav>

        <div role="tablist" aria-label={t('Secciones del proyecto')} className="-mb-px flex gap-1 overflow-x-auto">
          {PROJECT_TABS.map((item, index) => {
            const active = item.id === tab;
            return (
              <button
                key={item.id}
                ref={(node) => {
                  tabRefs.current[index] = node;
                }}
                type="button"
                role="tab"
                id={`ptab-${item.id}`}
                aria-selected={active}
                aria-controls={`ppanel-${item.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => onTab(item.id)}
                onKeyDown={(e) => onTabKey(e, index)}
                className={`shrink-0 border-b-2 px-3 py-2 text-[0.8125rem] font-semibold ${active ? 'border-amber text-ink' : 'border-transparent text-ink-mute hover:text-ink'}`}
              >
                {t(item.titulo)}
                {item.id === 'componentes' && project.componentes.length === 0 && <span className="ml-1 text-amber-soft" aria-label={t('sin componentes')}>{'⚠'}</span>}
              </button>
            );
          })}
        </div>
      </header>

      <div role="tabpanel" id={`ppanel-${tab}`} aria-labelledby={`ptab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
        {tab === 'resumen' && <OverviewPanel project={project} onTab={onTab} onOpenRun={setConsoleRun} />}
        {tab === 'tareas' && <TasksPanel projectId={project.id} onOpenRun={setConsoleRun} />}
        {tab === 'sesiones' && (
          // Las dos listas son cortas: lado a lado si el panel da el ancho (depende también de lo que esté plegado).
          <div className="@container">
            <div className="grid gap-6 @2xl:grid-cols-2">
              <section aria-label={t('Sesiones')} className="@container min-w-0 space-y-3">
                <h3 className="text-sm font-bold">{t('Sesiones')}</h3>
                <SessionsPanel projectId={project.id} onNotice={onNotice} onChanged={onChanged} />
              </section>
              <section aria-label={t('Políticas')} className="@container min-w-0 space-y-3">
                <h3 className="text-sm font-bold">{t('Políticas')}</h3>
                <PoliciesPanel projectId={project.id} onNotice={onNotice} />
              </section>
            </div>
            <section aria-label={t('Presupuesto')} className="mt-6 min-w-0 space-y-3">
              <h3 className="text-sm font-bold">{t('Presupuesto')}</h3>
              <BudgetPanel projectId={project.id} onNotice={onNotice} />
            </section>
            <section aria-label={t('Lecciones')} className="mt-6 min-w-0 space-y-3">
              <h3 className="text-sm font-bold">{t('Lecciones')}</h3>
              <LessonsPanel projectId={project.id} onNotice={onNotice} />
            </section>
            <section aria-label={t('Conexiones')} className="mt-6 min-w-0 space-y-3">
              <h3 className="text-sm font-bold">{t('Conexiones')}</h3>
              <ProjectMcpPanel projectId={project.id} />
            </section>
          </div>
        )}
        {tab === 'componentes' && <ComponentsPanel project={project} onAdd={onAddComponent} onDelete={onDeleteComponent} onNotice={onNotice} onChanged={onChanged} />}
      </div>

      {creatingTask && (
        <NewTaskModal
          defaultProjectId={project.id}
          onClose={() => setCreatingTask(false)}
          onSaved={() => {
            setCreatingTask(false);
            onChanged();
            onNotice({ tipo: 'ok', texto: t('Tarea creada en {nombre}.', { nombre: project.nombre }) });
          }}
        />
      )}
      {consoleRun !== null && <ConsoleDrawer runId={consoleRun} onClose={() => setConsoleRun(null)} />}
    </section>
  );
}

/**
 * Texto editable en el lugar: se ve como texto; un click (o Enter con el foco) lo vuelve un campo. Enter guarda (en
 * uno de varias líneas, ⌘/Ctrl+Enter), Escape descarta y salir del campo guarda si cambió.
 */
export function InlineText({ label, value, onSave, className = '', placeholder, multiline = false, required = false }: { label: string; value: string; onSave: (value: string) => void; className?: string; placeholder?: string; multiline?: boolean; required?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const finish = (save: boolean): void => {
    if (save && draft !== null && draft.trim() !== value.trim() && !(required && draft.trim() === '')) onSave(draft.trim());
    setDraft(null);
  };
  if (draft === null) {
    return (
      <button type="button" aria-label={t('Editar: {campo}', { campo: label })} onClick={() => setDraft(value)} className={`block max-w-full rounded-md px-1 -mx-1 text-left hover:bg-overlay ${className} ${value === '' ? 'italic text-ink-mute' : ''}`}>
        {value === '' ? placeholder : value}
      </button>
    );
  }
  const common = {
    'aria-label': label,
    autoFocus: true,
    value: draft,
    onBlur: () => finish(true),
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(false);
      } else if (e.key === 'Enter' && (!multiline || e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        finish(true);
      }
    },
    className: `w-full rounded-md border border-amber bg-card px-2 py-1 outline-none ${className}`,
  };
  return multiline ? (
    <textarea {...common} rows={3} maxLength={2000} onChange={(e) => setDraft(e.target.value)} />
  ) : (
    <input {...common} maxLength={100} onChange={(e) => setDraft(e.target.value)} />
  );
}
