import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { navigate } from '../../app/router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Select } from '../../components/Select';
import { plural, t, tn } from '../../i18n';
import { CatalogForm, deleteMessage, deleteTitle, type DeleteState, type FormState } from './CatalogForm';
import { SidePanelToggle } from '../../components/SidePanelToggle';
import { usePanelCollapsed } from '../../lib/panel-state';
import { ProjectDetail } from './ProjectDetail';
import { ProjectList } from './ProjectList';
import { resolveTab, type ProjectTab } from './projects-model';
import { useProjectList } from './use-project-list';

/** Cuánto queda a la vista un aviso de «guardado» (los errores quedan hasta cerrarlos). */
export const NOTICE_MS = 4_000;

export type Notice = { tipo: 'ok' | 'error'; texto: string };

/**
 * Proyectos: a la izquierda la lista (buscador, dominios plegables), a la derecha el detalle del proyecto elegido con
 * pestañas. El proyecto y la pestaña viven en la URL (`#/proyectos?p=<id>&tab=historial`): se pueden enlazar y el
 * botón Atrás del navegador vuelve a lo anterior.
 */
export function ProjectsPage({ seleccion = null, pestana = null }: { seleccion?: string | null; pestana?: string | null } = {}) {
  const queryClient = useQueryClient();
  const catalog = useQuery({ queryKey: ['catalog'], queryFn: api.catalog });
  const activityQuery = useQuery({ queryKey: ['project-activity'], queryFn: api.projectActivity });
  const activity = useMemo(() => new Map((activityQuery.data ?? []).map((a) => [a.projectId, a])), [activityQuery.data]);
  const [form, setForm] = useState<FormState | null>(null);
  const [deleting, setDeleting] = useState<DeleteState | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [listCollapsed, toggleList] = usePanelCollapsed('aisd.proyectos.listaPlegada');

  // Los avisos de éxito se van solos; los de error quedan hasta que se cierran.
  useEffect(() => {
    if (notice?.tipo !== 'ok') return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  /** Todo lo que depende del catálogo se refresca: pantallas de tareas, selectores y la propia lista. */
  const refresh = (): void => {
    for (const key of ['catalog', 'projects', 'board', 'sessions', 'project-summary', 'project-sessions']) void queryClient.invalidateQueries({ queryKey: [key] });
  };

  const dominios = useMemo(() => catalog.data?.dominios ?? [], [catalog.data]);
  const { filter, setFilter, collapsed, toggleDomain, shown, selected } = useProjectList(dominios, activity, seleccion);
  const tab = resolveTab(pestana);
  const select = (id: string, nextTab: ProjectTab = tab): void => navigate('proyectos', { p: id, ...(nextTab === 'resumen' ? {} : { tab: nextTab }) });

  const remove = useMutation({
    mutationFn: async (target: DeleteState) => {
      if (target.kind === 'domain') await api.deleteDomain(target.domain.id);
      else if (target.kind === 'project') return api.deleteProject(target.project.id);
      else return api.deleteComponent(target.component.id);
      return undefined;
    },
    onSuccess: (result, target) => {
      refresh();
      if (target.kind === 'project') {
        const tareas = result && 'tareas' in result ? result.tareas : 0;
        setNotice({ tipo: 'ok', texto: tareas > 0 ? plural(tareas, 'Proyecto borrado, junto con {n} tarea.', 'Proyecto borrado, junto con {n} tareas.') : t('Proyecto borrado.') });
        navigate('proyectos');
      } else if (target.kind === 'component') {
        const limpiadas = result && 'tareasLimpiadas' in result ? result.tareasLimpiadas : 0;
        setNotice({ tipo: 'ok', texto: limpiadas > 0 ? plural(limpiadas, 'Componente borrado y quitado de {n} tarea.', 'Componente borrado y quitado de {n} tareas.') : t('Componente borrado.') });
      } else setNotice({ tipo: 'ok', texto: t('Dominio borrado.') });
    },
    onError: (error) => setNotice({ tipo: 'error', texto: error.message }),
  });

  const totalProjects = dominios.reduce((n, d) => n + d.proyectos.length, 0);

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className={`flex-wrap items-center gap-3 border-b border-line px-3 py-3 sm:px-5 ${seleccion === null ? 'flex' : 'hidden lg:flex'}`}>
        <div className="min-w-0">
          <h1 className="text-lg font-bold max-md:sr-only">{t('Proyectos')}</h1>
          <p className="font-mono text-[0.6875rem] text-ink-mute">
            {catalog.data?.archivo ? (
              <>
                {tn('dominios, proyectos y componentes · se guardan en {archivo}', { archivo: <span title={catalog.data.archivo.ruta}>{catalog.data.archivo.ruta.split('/').slice(-1)[0]}</span> })}
                {!catalog.data.archivo.existe && ` ${t('(se crea al guardar el primer cambio)')}`}
              </>
            ) : (
              t('dominios, proyectos y componentes')
            )}
          </p>
        </div>
        <span className="grow" />
        {dominios.length === 1 && (
          <button type="button" onClick={() => setForm({ kind: 'project', domain: dominios[0]! })} className="rounded-lg bg-amber px-3.5 py-1.5 text-sm font-bold text-on-amber hover:bg-amber-soft">
            {t('+ Proyecto')}
          </button>
        )}
        {dominios.length > 1 && (
          // Con varios dominios hay que elegir en cuál nace el proyecto.
          <Select
            label={t('Nuevo proyecto en un dominio')}
            placeholder={t('+ Proyecto en…')}
            value=""
            options={dominios.map((domain) => ({ value: domain.id, label: domain.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: domain.color }} aria-hidden="true" /> }))}
            onChange={(id) => {
              const domain = dominios.find((d) => d.id === id);
              if (domain !== undefined) setForm({ kind: 'project', domain });
            }}
            className="rounded-lg border border-amber/60 bg-amber/10 px-3 py-1.5 text-sm font-bold text-amber-soft outline-none"
          />
        )}
        <button type="button" onClick={() => setForm({ kind: 'domain' })} className="rounded-lg border border-line-strong px-3.5 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay">
          {t('+ Dominio')}
        </button>
      </header>

      {catalog.isError && <p role="alert" className="m-5 text-sm text-bad">{t('No se pudo cargar el catálogo: {mensaje}', { mensaje: catalog.error.message })}</p>}

      {catalog.isSuccess && dominios.length === 0 && <Onboarding step={1} onAction={() => setForm({ kind: 'domain' })} />}
      {catalog.isSuccess && dominios.length > 0 && totalProjects === 0 && <Onboarding step={2} onAction={() => setForm({ kind: 'project', domain: dominios[0]! })} />}

      {catalog.isSuccess && totalProjects > 0 && (
        // Mobile-first: en el celular se ve la lista o el detalle (el que diga la URL); desde `lg`, los dos lado a lado.
        <div className={`grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] ${listCollapsed ? 'lg:grid-cols-[3rem_minmax(0,1fr)]' : 'lg:grid-cols-[min(19rem,42%)_minmax(0,1fr)]'}`}>
          {listCollapsed && (
            <div className="hidden justify-center border-r border-line p-2 lg:flex">
              <SidePanelToggle collapsed label={t('Mostrar la lista de proyectos')} onToggle={toggleList} className="grid" />
            </div>
          )}
          <ProjectList
            className={`${seleccion === null ? 'flex' : 'hidden'} ${listCollapsed ? 'lg:hidden' : 'lg:flex'}`}
            onCollapse={toggleList}
            all={dominios}
            dominios={shown}
            filter={filter}
            onFilter={setFilter}
            collapsed={collapsed}
            onToggleDomain={toggleDomain}
            activity={activity}
            selectedId={selected?.project.id ?? null}
            onSelect={(id) => select(id)}
            onNewProject={(domain) => setForm({ kind: 'project', domain })}
            onEditDomain={(domain) => setForm({ kind: 'domain', domain })}
            onDeleteDomain={(domain) => setDeleting({ kind: 'domain', domain })}
          />
          {selected ? (
            <ProjectDetail
              key={selected.project.id}
              className={seleccion === null ? 'hidden lg:flex' : 'flex'}
              project={selected.project}
              domain={selected.domain}
              dominios={dominios}
              activity={activity.get(selected.project.id)}
              tab={tab}
              onTab={(next) => select(selected.project.id, next)}
              onNotice={setNotice}
              onChanged={refresh}
              onAddComponent={() => setForm({ kind: 'component', project: selected.project })}
              onDelete={() => setDeleting({ kind: 'project', project: selected.project })}
              onDeleteComponent={(component) => setDeleting({ kind: 'component', project: selected.project, component })}
            />
          ) : (
            <p className="p-6 text-sm text-ink-mute">{t('Ningún proyecto coincide con el filtro.')}</p>
          )}
        </div>
      )}

      {notice && (
        <div
          role={notice.tipo === 'error' ? 'alert' : 'status'}
          className={`absolute bottom-4 left-4 right-4 z-30 ml-auto flex max-w-md items-start gap-3 rounded-lg border px-4 py-2.5 text-sm shadow-2xl ${notice.tipo === 'error' ? 'border-bad/40 bg-bad-bg text-bad' : 'border-ok/40 bg-ok-bg text-ok'}`}
        >
          <p className="min-w-0 flex-1 break-words">{notice.texto}</p>
          <button type="button" onClick={() => setNotice(null)} className="text-xs underline">
            {t('Cerrar')}
          </button>
        </div>
      )}

      {form && (
        <CatalogForm
          state={form}
          onClose={() => setForm(null)}
          onSaved={(saved) => {
            const created = form.kind === 'project' && form.project === undefined;
            setForm(null);
            refresh();
            setNotice({ tipo: 'ok', texto: savedText(form) });
            if (created) select(saved.id, 'componentes');
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={deleteTitle(deleting)}
          message={deleteMessage(deleting)}
          confirmLabel={t('Borrar')}
          onConfirm={() => {
            remove.mutate(deleting);
            setDeleting(null);
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

function savedText(form: FormState): string {
  if (form.kind === 'domain') return form.domain ? t('Dominio guardado.') : t('Dominio creado.');
  if (form.kind === 'project') return form.project ? t('Proyecto guardado.') : t('Proyecto creado: agregale un componente para poder ejecutar tareas.');
  return form.component ? t('Componente guardado.') : t('Componente agregado.');
}

/** Primeros pasos cuando el catálogo está vacío: dominio → proyecto → componente, con el paso actual resaltado. */
function Onboarding({ step, onAction }: { step: 1 | 2; onAction: () => void }) {
  const steps = [
    [t('Creá un dominio'), t('Agrupa proyectos (p. ej. «Trabajo» o «Personal») y les da un color en el tablero.')],
    [t('Agregá un proyecto'), t('Lo que vas a pedirle a los agentes se organiza por proyecto.')],
    [t('Sumale un componente'), t('La carpeta donde trabaja el agente (una API, un front…).')],
  ] as const;
  return (
    <div className="flex-1 overflow-y-auto p-8">
      <div className="mx-auto max-w-xl space-y-5 rounded-2xl border border-line bg-panel p-6">
        <h2 className="text-base font-bold">{t('Primeros pasos')}</h2>
        <ol className="space-y-3">
          {steps.map(([title, help], index) => {
            const n = index + 1;
            const state = n < step ? 'hecho' : n === step ? 'actual' : 'pendiente';
            return (
              <li key={title} aria-current={state === 'actual' ? 'step' : undefined} className={`flex gap-3 ${state === 'pendiente' ? 'opacity-50' : ''}`}>
                <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${state === 'actual' ? 'bg-amber text-on-amber' : 'border border-line-strong text-ink-soft'}`}>{state === 'hecho' ? '✓' : n}</span>
                <span>
                  <span className="block text-sm font-semibold">{title}</span>
                  <span className="block text-xs text-ink-mute">{help}</span>
                </span>
              </li>
            );
          })}
        </ol>
        <button type="button" onClick={onAction} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft">
          {step === 1 ? t('+ Crear el primer dominio') : t('+ Crear el primer proyecto')}
        </button>
      </div>
    </div>
  );
}
