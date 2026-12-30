import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SessionView } from '@aisd/core';
import { api } from '../../api/client';
import { navigate } from '../../app/router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { SidePanelToggle } from '../../components/SidePanelToggle';
import { usePanelCollapsed } from '../../lib/panel-state';
import { DispatchForm } from '../dispatch/DispatchForm';
import { useAgents, useProjects, useSessions } from '../../api/hooks';
import { t, tn } from '../../i18n';
import { linkableProjects } from './sessions-model';
import { SessionDetail } from './SessionDetail';
import { SessionList } from './SessionList';
import { filterSessions, findSession, groupSessions, NO_SESSION_FILTER, visibleOrderSessions, type SessionFilter } from './sessions-model';

/**
 * Sesiones: a la izquierda la lista (buscador, filtros, dominios plegables), a la derecha el detalle de la sesión
 * elegida. La sesión vive en la URL (`#/sesiones?s=<ref>`); con `?proyecto=<id>` arranca filtrada por ese proyecto.
 * Mismo patrón que Proyectos.
 */
export function SessionsPage({ seleccion = null, proyecto = null }: { seleccion?: string | null; proyecto?: string | null } = {}) {
  const [listCollapsed, toggleList] = usePanelCollapsed('aisd.sesiones.listaPlegada');
  const queryClient = useQueryClient();
  const agents = useAgents();
  const projects = useProjects();
  const [chosenAgent, setChosenAgent] = useState<string>('');
  const agentId = chosenAgent || agents.data?.[0]?.id || '';
  const agent = agents.data?.find((a) => a.id === agentId);
  const sessions = useSessions(agentId);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<SessionFilter>({ ...NO_SESSION_FILTER, proyecto });
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState<SessionView | null>(null);
  const [deleting, setDeleting] = useState<SessionView | null>(null);
  const [starting, setStarting] = useState(false);

  const all = useMemo(() => sessions.data ?? [], [sessions.data]);
  const proyectoNombre = projects.data?.find((p) => p.id === filter.proyecto)?.nombre ?? filter.proyecto;
  const filtered = useMemo(() => filterSessions(all, filter, projects.data ?? []), [all, filter, projects.data]);
  const groups = useMemo(() => groupSessions(filtered, projects.data ?? []), [filtered, projects.data]);
  const archivedCount = all.filter((s) => s.archivada).length;
  const busyCount = all.filter((s) => s.ocupada !== undefined).length;

  const selected = findSession(filtered, seleccion) ?? findSession(filtered, visibleOrderSessions(groups, collapsed)[0]?.sessionRef ?? null);
  const select = (ref: string): void => navigate('sesiones', { s: ref, ...(filter.proyecto === null ? {} : { proyecto: filter.proyecto }) });

  // El agente elegido cambia qué sesiones existen: al cambiarlo se suelta la sesión seleccionada de la URL.
  useEffect(() => {
    if (seleccion !== null && sessions.isSuccess && findSession(all, seleccion) === null) navigate('sesiones', filter.proyecto === null ? {} : { proyecto: filter.proyecto });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo cuando llegan las sesiones del agente
  }, [all, sessions.isSuccess]);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['sessions', agentId] });
  const onMutationError = (e: Error) => setError(e.message);
  const bind = useMutation({
    mutationFn: (input: { sessionRef: string; projectId: string }) => api.bind({ agentId, ...input }),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: onMutationError,
  });
  const unbind = useMutation({
    mutationFn: (bindingId: string) => api.unbind(bindingId),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: onMutationError,
  });
  const update = useMutation({
    mutationFn: (input: { sessionRef: string; patch: { titulo?: string; archivada?: boolean } }) => api.updateSession(agentId, input.sessionRef, input.patch),
    onSuccess: () => {
      setError(null);
      setRenaming(null);
      return refresh();
    },
    onError: onMutationError,
  });
  const remove = useMutation({
    mutationFn: (sessionRef: string) => api.deleteSession(agentId, sessionRef),
    onSuccess: () => {
      setError(null);
      return refresh();
    },
    onError: onMutationError,
  });
  const busy = bind.isPending || unbind.isPending || update.isPending || remove.isPending;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <header className={`flex-wrap items-center gap-3 border-b border-line px-3 py-3 sm:px-5 ${seleccion === null ? 'flex' : 'hidden lg:flex'}`}>
        <div className="min-w-0">
          <h1 className="text-lg font-bold max-md:sr-only">{t('Sesiones locales')}</h1>
          <p className="font-mono text-[0.6875rem] text-ink-mute">{t('las sesiones que ya existen en esta Mac')}</p>
        </div>
        <span className="grow" />
        <button type="button" onClick={() => setStarting(true)} className="rounded-lg bg-amber px-3.5 py-1.5 text-sm font-bold text-on-amber hover:bg-amber-soft">
          {t('+ Nueva sesión')}
        </button>
        {filter.proyecto !== null && (
          <span className="flex items-center gap-2 text-xs">
            <span className="rounded-full border border-amber/60 bg-amber/10 px-3 py-1 font-semibold text-amber-soft">{t('Solo las de {proyecto}', { proyecto: proyectoNombre ?? '' })}</span>
            <button type="button" onClick={() => setFilter({ ...filter, proyecto: null })} className="font-semibold text-ink-soft underline hover:text-ink">{t('Ver todas')}</button>
          </span>
        )}
      </header>

      {busyCount > 0 && (
        <div role="note" className="mx-3 mt-3 flex items-start gap-2.5 rounded-xl border border-amber/40 bg-amber/10 px-4 py-2.5 text-[0.78125rem] leading-relaxed text-amber-soft sm:mx-5">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className="mt-0.5 shrink-0">
            <path d="M8 2L14.5 13.5h-13z" strokeLinejoin="round" />
            <path d="M8 6.5v3.2" />
            <circle cx="8" cy="11.8" r="0.4" fill="currentColor" />
          </svg>
          <p>{tn('{n} abiertas en una terminal o el editor: el dashboard no les despacha tareas (se intercalarían turnos). Para usar su contexto, {fork} en la tarea.', { n: busyCount, fork: <strong>{t('ejecutar en una copia (fork)')}</strong> })}</p>
        </div>
      )}
      {error && <p role="alert" className="mx-3 mt-3 rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad sm:mx-5">{error}</p>}
      {sessions.isError && <p role="alert" className="mx-3 mt-3 text-sm text-bad sm:mx-5">{t('No se pudieron listar las sesiones: {mensaje}', { mensaje: sessions.error.message })}</p>}

      <div className={`grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] ${listCollapsed ? 'lg:grid-cols-[3rem_minmax(0,1fr)]' : 'lg:grid-cols-[min(21rem,42%)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_28rem]'}`}>
        {listCollapsed && (
          <div className="hidden justify-center border-r border-line p-2 lg:flex">
            <SidePanelToggle collapsed label={t('Mostrar la lista de sesiones')} onToggle={toggleList} className="grid" />
          </div>
        )}
        <SessionList
          className={`${seleccion === null ? 'flex' : 'hidden'} ${listCollapsed ? 'lg:hidden' : 'lg:flex'}`}
          onCollapse={toggleList}
          agents={agents.data ?? []}
          agentId={agentId}
          onAgent={(id) => {
            setChosenAgent(id);
            navigate('sesiones', filter.proyecto === null ? {} : { proyecto: filter.proyecto });
          }}
          projects={projects.data ?? []}
          groups={groups}
          total={filtered.length}
          filter={filter}
          onFilter={setFilter}
          collapsed={collapsed}
          onToggleDomain={(name) => setCollapsed((current) => {
            const next = new Set(current);
            if (!next.delete(name)) next.add(name);
            return next;
          })}
          selectedRef={selected?.sessionRef ?? null}
          onSelect={select}
          archivedCount={archivedCount}
          fetching={sessions.isFetching}
          onRescan={() => void refresh()}
        />

        {selected ? (
          <SessionDetail
            key={selected.sessionRef}
            className={seleccion === null ? 'hidden lg:flex' : 'flex'}
            session={selected}
            agentTipo={agent?.tipo}
            projects={linkableProjects(selected, projects.data ?? [])}
            busy={busy}
            canRename={agent?.capacidades.renombrarSesion === true}
            canDelete={agent?.capacidades.eliminarSesion === true}
            onBind={(projectId) => bind.mutate({ sessionRef: selected.sessionRef, projectId })}
            onUnbind={(bindingId) => unbind.mutate(bindingId)}
            onRename={() => setRenaming(selected)}
            onToggleArchive={() => update.mutate({ sessionRef: selected.sessionRef, patch: { archivada: !selected.archivada } })}
            onDelete={() => setDeleting(selected)}
          />
        ) : (
          <div className="hidden place-items-center p-6 text-sm text-ink-mute lg:grid">
            {sessions.isSuccess && all.length === 0 ? t('No hay sesiones locales para este agente.') : t('Elegí una sesión de la lista.')}
          </div>
        )}
      </div>

      {starting && (
        <Modal title={t('Nueva sesión')} onClose={() => setStarting(false)}>
          <p className="mb-3 text-xs text-ink-mute">{t('Abre una sesión nueva del agente en la carpeta del proyecto. Cuando termine el primer pedido aparece en esta lista.')}</p>
          <DispatchForm
            nueva
            proyectoInicial={filter.proyecto ?? ''}
            onStarted={(runId) => {
              setStarting(false);
              for (const key of ['sessions', 'tasks', 'board', 'queue']) void queryClient.invalidateQueries({ queryKey: [key] });
              navigate('ejecuciones', { run: runId });
            }}
          />
        </Modal>
      )}
      {renaming && (
        <RenameDialog
          session={renaming}
          saving={update.isPending}
          onSave={(titulo) => update.mutate({ sessionRef: renaming.sessionRef, patch: { titulo } })}
          onClose={() => setRenaming(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={t('Eliminar sesión')}
          message={t('Se elimina «{titulo}» del almacén del agente, con todo su historial. No se puede deshacer.', { titulo: deleting.titulo ?? deleting.sessionRef })}
          confirmLabel={t('Eliminar')}
          onConfirm={() => {
            remove.mutate(deleting.sessionRef);
            setDeleting(null);
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  );
}

/** Renombrar en el almacén del agente (en Claude equivale a /rename). */
function RenameDialog({ session, saving, onSave, onClose }: { session: SessionView; saving: boolean; onSave: (titulo: string) => void; onClose: () => void }) {
  const [titulo, setTitulo] = useState(session.titulo ?? '');
  const valid = titulo.trim() !== '';
  return (
    <Modal
      title={t('Renombrar sesión')}
      onClose={onClose}
      widthClass="max-w-md"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay">
            {t('Cancelar')}
          </button>
          <button
            type="button"
            disabled={!valid || saving}
            onClick={() => onSave(titulo.trim())}
            className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50"
          >
            {saving ? t('Guardando…') : t('Guardar')}
          </button>
        </>
      }
    >
      <label htmlFor="rename-titulo" className="mb-1 block text-xs font-semibold text-ink-soft">
        {t('Nuevo título')}
      </label>
      <input
        id="rename-titulo"
        data-autofocus
        value={titulo}
        maxLength={200}
        onChange={(e) => setTitulo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && valid && !saving) onSave(titulo.trim());
        }}
        className="w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber"
      />
      <p className="mt-2 text-xs text-ink-mute">{t('El nombre se guarda en la sesión del agente: también se ve desde su CLI.')}</p>
    </Modal>
  );
}
