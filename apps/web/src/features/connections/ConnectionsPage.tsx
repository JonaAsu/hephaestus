import { legible } from '../../lib/agent-style';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DB_ENTORNOS, type ComponentConnection, type ConnectionsSyncResult, type ConnectionsView, type DbEntorno, type DbHost, type DbPermiso, type ProjectMcpServer } from '@aisd/core';
import { api } from '../../api/client';
import { useProjects } from '../../api/hooks';
import { buildHash, navigate } from '../../app/router';
import { Select } from '../../components/Select';
import { msg, plural, t } from '../../i18n';
import { domainsOf } from '../../lib/domains';
import { formatRelative } from '../../lib/format';
import { ConnectionsGuide } from './ConnectionsGuide';
import { filterAndGroup, NO_CONNECTION_FILTER, projectRows, type ConnectionEstado, type ConnectionFilter, type ProjectRowData } from './connections-model';
import { ENTORNO_LABEL, EntornoBadge } from './EntornoBadge';
import { PERMISO_AYUDA, PERMISO_LABEL, PERMISOS_ORDEN } from './permissions';

const FIELD = 'w-full rounded-md border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-ink-mute focus:border-amber';
const SMALL_BTN = 'rounded-md border border-line-strong px-2.5 py-1 text-xs font-semibold text-ink-soft hover:bg-overlay hover:text-ink disabled:cursor-not-allowed disabled:opacity-40';
const PRIMARY_BTN = 'rounded-md bg-amber px-3 py-1.5 text-xs font-bold text-on-amber hover:bg-amber-soft disabled:opacity-40';

const ENTORNO_OPTIONS = () => DB_ENTORNOS.map((e) => ({ value: e, label: t(ENTORNO_LABEL[e]) }));

const QUERY_KEY = ['conexiones'];
const SIN_DOMINIO = '∅';

/** La clave vive bajo QUERY_KEY: lo que cambia una conexión también refresca lo que recibe el proyecto. */
export const projectMcpKey = (projectId: string) => [...QUERY_KEY, 'proyecto', projectId];

const ESTADOS: ReadonlyArray<{ id: ConnectionEstado; label: string }> = [
  { id: 'todos', label: msg('Todos los estados') },
  { id: 'con-mcp', label: msg('Reciben MCP') },
  { id: 'sin-mcp', label: msg('Sin MCP') },
  { id: 'con-avisos', label: msg('Con avisos') },
];

/**
 * Hosts y conexiones. A la izquierda la tabla de hosts y los proyectos por dominio, con filtros; a la derecha, la configuración del proyecto
 * elegido (`#/conexiones?p=<id>`). Mismo patrón que Sesiones. Lo guardado solo cambia al sincronizar o a mano: el `.env` se
 * puede tocar para una prueba.
 */
export function ConnectionsPage({ seleccion = null }: { seleccion?: string | null } = {}) {
  const view = useQuery({ queryKey: QUERY_KEY, queryFn: api.connections });
  const projects = useProjects();
  const [filter, setFilter] = useState<ConnectionFilter>(NO_CONNECTION_FILTER);
  const [plegados, setPlegados] = useState<ReadonlySet<string>>(new Set());
  const [draft, setDraft] = useState<HostDraft | null>(null);
  const [verSinClasificar, setVerSinClasificar] = useState(false);
  const search = useRef<HTMLInputElement>(null);

  const dominios = useMemo(() => domainsOf(projects.data ?? []), [projects.data]);
  const filas = useMemo(() => (view.data === undefined ? [] : projectRows(view.data)), [view.data]);
  const grupos = useMemo(() => filterAndGroup(filas, filter, projects.data ?? []), [filas, filter, projects.data]);
  const visibles = grupos.flatMap((g) => g.proyectos);
  const elegido = visibles.find((g) => g.id === seleccion) ?? filas.find((g) => g.id === seleccion) ?? grupos.find((g) => !plegados.has(g.dominio?.nombre ?? SIN_DOMINIO))?.proyectos[0] ?? null;
  const conFiltro = filter.texto !== '' || filter.dominio !== null || filter.entorno !== null || filter.estado !== 'todos';

  // La misma tecla que en Proyectos y Sesiones para ir al buscador.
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

  const toggleDomain = (key: string): void => {
    const next = new Set(plegados);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setPlegados(next);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-b border-line px-3 py-3 sm:px-5">
        <h1 className="text-lg font-bold max-md:sr-only">{t('Conexiones')}</h1>
        <p className="font-mono text-[0.6875rem] text-ink-mute">{t('qué base usa cada proyecto y qué MCP la atiende')}</p>
      </header>
      {view.isError && <p role="alert" className="p-3 text-sm text-bad sm:px-5">{view.error.message}</p>}
      {view.isPending && <p className="p-3 text-sm text-ink-mute sm:px-5">{t('Cargando…')}</p>}
      {view.data && (
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-4 p-3 sm:p-5 lg:grid-cols-[minmax(0,1fr)_minmax(26rem,40rem)]">
          <div className={`min-h-0 space-y-6 overflow-y-auto ${seleccion === null ? '' : 'max-lg:hidden'}`}>
            <ConnectionsGuide abierta={view.data.hosts.length === 0} />
            <section aria-label={t('Hosts')} className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-bold">{t('Hosts')}</h2>
                <span className="grow" />
                {view.data.sinClasificar.length > 0 && (
                  <button type="button" aria-expanded={verSinClasificar} className={SMALL_BTN} onClick={() => setVerSinClasificar(!verSinClasificar)}>
                    {t('Sin clasificar ({n})', { n: view.data.sinClasificar.length })}
                  </button>
                )}
                {draft === null && (
                  <button type="button" className={SMALL_BTN} onClick={() => setDraft({ host: '', entorno: 'testing', mcp: '', descripcion: '' })}>
                    {t('+ Host')}
                  </button>
                )}
              </div>
              {verSinClasificar && view.data.sinClasificar.length > 0 && (
                <ul aria-label={t('Hosts sin clasificar')} className="space-y-1.5 rounded-xl border border-line bg-panel p-3">
                  {view.data.sinClasificar.map((item) => (
                    <li key={item.host} className="flex flex-wrap items-center gap-2 text-sm">
                      <code className="font-mono text-xs">{item.host}</code>
                      {item.sugerido !== null && <EntornoBadge entorno={item.sugerido} sugerido />}
                      <span className="min-w-0 flex-1 truncate text-xs text-ink-soft" title={item.componentes.join(', ')}>{plural(item.componentes.length, '{n} componente', '{n} componentes')}: {item.componentes.join(', ')}</span>
                      <button type="button" className={SMALL_BTN} aria-label={t('Clasificar {host}', { host: item.host })} onClick={() => setDraft({ host: item.host, entorno: item.sugerido ?? 'otro', mcp: '', descripcion: '' })}>
                        {t('Clasificar')}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {draft !== null && <HostForm draft={draft} onChange={setDraft} onClose={() => setDraft(null)} />}
              {view.data.hosts.length === 0 && draft === null && <p className="text-sm text-ink-mute">{t('Todavía no hay hosts: ningún proyecto recibe MCP.')}</p>}
              {view.data.hosts.length > 0 && (
                <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
                  {view.data.hosts.map((host) => (
                    <HostRow key={host.id} host={host} />
                  ))}
                </ul>
              )}
            </section>

            <section aria-label={t('Proyectos')} className="space-y-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-sm font-bold">{t('Proyectos')}</h2>
                <span className="grow" />
                <label className="flex items-center gap-2 text-xs text-ink-soft">
                  <input type="checkbox" className="accent-amber" checked={filter.sinBase} onChange={(e) => setFilter({ ...filter, sinBase: e.target.checked })} />
                  {t('Ver también los proyectos sin base')}
                </label>
              </div>
              <div className="@container">
                <div className="grid grid-cols-2 gap-2 @md:grid-cols-3 @4xl:grid-cols-[minmax(0,1fr)_9rem_9rem_9rem]">
                  <label className="col-span-full flex items-center gap-2 rounded-lg border border-line-strong bg-card px-3 py-1.5 focus-within:border-amber @4xl:col-span-1">
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--color-ink-mute)" strokeWidth="1.5" aria-hidden="true">
                      <circle cx="7" cy="7" r="4.2" />
                      <path d="M10.2 10.2L14 14" />
                    </svg>
                    <span className="sr-only">{t('Buscar conexiones')}</span>
                    <input ref={search} type="search" value={filter.texto} onChange={(e) => setFilter({ ...filter, texto: e.target.value })} placeholder={t('Proyecto, base o host…')} className="w-full bg-transparent text-sm outline-none placeholder:text-ink-mute" />
                  </label>
                  {dominios.length > 1 && (
                    <Select
                      label={t('Filtrar por dominio')}
                      placeholder={t('Todos los dominios')}
                      value={filter.dominio ?? ''}
                      onChange={(value) => setFilter({ ...filter, dominio: value === '' ? null : value })}
                      className={FIELD}
                      options={[{ value: '', label: t('Todos los dominios') }, ...dominios.map((d) => ({ value: d.nombre, label: d.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: d.color }} aria-hidden="true" /> }))]}
                    />
                  )}
                  <Select
                    label={t('Filtrar por entorno')}
                    placeholder={t('Todos los entornos')}
                    value={filter.entorno ?? ''}
                    onChange={(value) => setFilter({ ...filter, entorno: value === '' ? null : (value as DbEntorno) })}
                    className={FIELD}
                    options={[{ value: '', label: t('Todos los entornos') }, ...ENTORNO_OPTIONS()]}
                  />
                  <Select label={t('Filtrar por estado')} value={filter.estado} onChange={(value) => setFilter({ ...filter, estado: value as ConnectionEstado })} className={FIELD} options={ESTADOS.map((e) => ({ value: e.id, label: t(e.label) }))} />
                </div>
              </div>
              {visibles.length === 0 && <p className="text-sm text-ink-mute">{conFiltro ? t('Ninguna conexión coincide.') : t('Ningún proyecto declara una base. Podés ver los demás con la opción de arriba.')}</p>}
              <div className="space-y-2">
                {grupos.map((grupo) => {
                  const key = grupo.dominio?.nombre ?? SIN_DOMINIO;
                  const plegado = plegados.has(key);
                  const nombre = grupo.dominio?.nombre ?? t('General');
                  return (
                    <section key={key} aria-label={nombre}>
                      <button type="button" aria-expanded={!plegado} onClick={() => toggleDomain(key)} className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs font-bold uppercase tracking-wider hover:bg-overlay" style={{ color: legible(grupo.dominio?.color ?? 'var(--color-ink-mute)') }}>
                        <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={`shrink-0 transition-transform ${plegado ? '-rotate-90' : ''}`}>
                          <path d="M2.5 4.5L6 8l3.5-3.5" />
                        </svg>
                        <span className="truncate">{nombre}</span>
                        <span className="font-mono text-[0.65625rem] font-normal normal-case text-ink-mute">{grupo.proyectos.length}</span>
                      </button>
                      {!plegado && (
                        <ul className="mt-1 space-y-0.5">
                          {grupo.proyectos.map((fila) => (
                            <li key={fila.id}>
                              <ProjectRow fila={fila} selected={fila.id === elegido?.id} />
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            </section>
          </div>

          <div className={`min-h-0 space-y-2 overflow-y-auto ${seleccion === null ? 'max-lg:hidden' : ''}`}>
            <a href={buildHash('conexiones')} className="text-xs font-semibold text-ink-soft hover:text-ink lg:hidden">
              {t('← Conexiones')}
            </a>
            {elegido === null ? (
              <p className="p-4 text-sm text-ink-mute">{t('Elegí un proyecto para configurarlo.')}</p>
            ) : (
              <ProjectConnections
                key={elegido.id}
                projectId={elegido.id}
                nombre={elegido.nombre}
                items={elegido.items}
                hosts={view.data.hosts}
                adicionales={view.data.adicionales.filter((a) => a.projectId === elegido.id)}
                servidores={view.data.servidoresCompletos.filter((a) => a.projectId === elegido.id)}
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** Una línea por proyecto: lo justo para encontrarlo. La configuración va en el panel. */
function ProjectRow({ fila, selected }: { fila: ProjectRowData; selected: boolean }) {
  return (
    <button
      type="button"
      aria-current={selected ? 'true' : undefined}
      onClick={() => navigate('conexiones', { p: fila.id })}
      className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg px-2.5 py-2 text-left ${selected ? 'bg-overlay text-ink' : 'text-ink-soft hover:bg-overlay hover:text-ink'}`}
    >
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${fila.tieneMcp ? 'bg-ok' : 'bg-line-strong'}`} title={fila.tieneMcp ? t('Recibe MCP') : t('Sin MCP')} />
      <span className="min-w-0 flex-1 truncate text-[0.8125rem] font-semibold">{fila.nombre}</span>
      <span className="max-w-[45%] truncate font-mono text-[0.6875rem] text-ink-mute">
        {fila.bases.slice(0, 2).join(', ')}
        {fila.bases.length > 2 ? ` +${fila.bases.length - 2}` : ''}
        {fila.consultas > 0 ? ` ${t('+{n} consulta', { n: fila.consultas })}` : ''}
      </span>
      {fila.completos > 0 && <span className="rounded-full border border-run/50 px-2 py-px text-[0.65625rem] font-semibold text-run">{t('servidor completo')}</span>}
      {fila.entornos.map((entorno) => (
        <EntornoBadge key={entorno} entorno={entorno} />
      ))}
      {fila.avisos > 0 && <span className="rounded-full border border-amber/50 px-1.5 py-px font-mono text-[0.65625rem] text-amber-soft" title={t('Tiene avisos')}>{fila.avisos}</span>}
    </button>
  );
}

interface HostDraft {
  id?: string;
  host: string;
  entorno: DbEntorno;
  mcp: string;
  descripcion: string;
}

function HostForm({ draft, onChange, onClose }: { draft: HostDraft; onChange: (draft: HostDraft) => void; onClose: () => void }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const body = { host: draft.host.trim(), entorno: draft.entorno, mcp: draft.mcp.trim() === '' ? null : draft.mcp.trim(), descripcion: draft.descripcion.trim() === '' ? null : draft.descripcion.trim() };
      return draft.id === undefined ? api.addDbHost(body) : api.updateDbHost(draft.id, body);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
      onClose();
    },
  });
  return (
    <form
      aria-label={t('Host')}
      className="grid items-end gap-2 rounded-xl border border-line bg-panel p-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)_minmax(0,1fr)_auto]"
      onSubmit={(e) => {
        e.preventDefault();
        if (draft.host.trim() !== '') save.mutate();
      }}
    >
      <label className="block text-xs font-semibold text-ink-soft">
        {t('Host')}
        <input autoFocus className={`${FIELD} mt-1 font-mono`} value={draft.host} onChange={(e) => onChange({ ...draft, host: e.target.value })} />
      </label>
      <div className="text-xs font-semibold text-ink-soft">
        <span className="mb-1 block">{t('Entorno')}</span>
        <Select label={t('Entorno')} className={FIELD} value={draft.entorno} onChange={(value) => onChange({ ...draft, entorno: value as DbEntorno })} options={ENTORNO_OPTIONS()} />
      </div>
      <label className="block text-xs font-semibold text-ink-soft">
        {t('Contenedor MCP')}
        <input className={`${FIELD} mt-1 font-mono`} placeholder={t('vacío = sin MCP')} value={draft.mcp} onChange={(e) => onChange({ ...draft, mcp: e.target.value })} />
      </label>
      <label className="block text-xs font-semibold text-ink-soft">
        {t('Descripción')}
        <input className={`${FIELD} mt-1`} value={draft.descripcion} onChange={(e) => onChange({ ...draft, descripcion: e.target.value })} />
      </label>
      <div className="flex gap-1.5">
        <button type="submit" className={PRIMARY_BTN} disabled={draft.host.trim() === '' || save.isPending}>{save.isPending ? t('Guardando…') : t('Guardar')}</button>
        <button type="button" className={SMALL_BTN} onClick={onClose}>{t('Cancelar')}</button>
      </div>
      {save.isError && <p role="alert" className="text-xs text-bad sm:col-span-full">{save.error.message}</p>}
    </form>
  );
}

function HostRow({ host }: { host: DbHost }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<HostDraft | null>(null);
  const [confirming, setConfirming] = useState(false);
  const remove = useMutation({ mutationFn: () => api.removeDbHost(host.id), onSuccess: () => queryClient.invalidateQueries({ queryKey: QUERY_KEY }) });
  if (draft !== null) {
    return (
      <li className="p-2">
        <HostForm draft={draft} onChange={setDraft} onClose={() => setDraft(null)} />
      </li>
    );
  }
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
      <code className="font-mono text-xs font-semibold">{host.host}</code>
      <EntornoBadge entorno={host.entorno} />
      <span className={`font-mono text-[0.6875rem] ${host.mcp === null ? 'text-ink-mute' : 'text-run'}`}>{host.mcp ?? t('sin MCP')}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-ink-mute" title={host.descripcion ?? undefined}>{host.descripcion}</span>
      <button type="button" className={SMALL_BTN} aria-label={t('Editar {host}', { host: host.host })} onClick={() => setDraft({ id: host.id, host: host.host, entorno: host.entorno, mcp: host.mcp ?? '', descripcion: host.descripcion ?? '' })}>
        {t('Editar')}
      </button>
      {confirming ? (
        <span className="flex items-center gap-1.5">
          <button type="button" className={`${SMALL_BTN} border-bad/50 text-bad`} disabled={remove.isPending} onClick={() => remove.mutate()}>{t('Confirmar')}</button>
          <button type="button" className={SMALL_BTN} onClick={() => setConfirming(false)}>{t('Cancelar')}</button>
        </span>
      ) : (
        <button type="button" className={SMALL_BTN} aria-label={t('Borrar {host}', { host: host.host })} onClick={() => setConfirming(true)}>{t('Borrar')}</button>
      )}
      {remove.isError && <p role="alert" className="w-full text-xs text-bad">{remove.error.message}</p>}
    </li>
  );
}

function ProjectConnections({ projectId, nombre, items, hosts, adicionales, servidores }: { projectId: string; nombre: string; items: readonly ComponentConnection[]; hosts: readonly DbHost[]; adicionales: ConnectionsView['adicionales']; servidores: ConnectionsView['servidoresCompletos'] }) {
  const queryClient = useQueryClient();
  const [result, setResult] = useState<ConnectionsSyncResult | null>(null);
  const sync = useMutation({
    mutationFn: () => api.syncConnections(projectId),
    onSuccess: async (data) => {
      setResult(data);
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  return (
    <section aria-label={t('Proyecto {nombre}', { nombre })} className="rounded-xl border border-line bg-panel">
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2">
        <h3 className="text-sm font-semibold">{nombre}</h3>
        <span className="grow" />
        <button type="button" className={SMALL_BTN} disabled={sync.isPending} aria-label={t('Sincronizar {nombre}', { nombre })} onClick={() => sync.mutate()} title={t('Lee el .env y deja al día el .mcp.json de cada componente')}>
          {sync.isPending ? t('Sincronizando…') : t('Sincronizar')}
        </button>
      </header>
      {sync.isError && <p role="alert" className="px-4 py-2 text-xs text-bad">{sync.error.message}</p>}
      {result !== null && (
        <p role="status" className="border-b border-line px-4 py-2 text-xs text-ink-soft">
          {result.escritos.length === 0 ? t('Los .mcp.json ya estaban al día.') : plural(result.escritos.length, '{n} .mcp.json actualizado', '{n} .mcp.json actualizados')}
          {result.avisos.map((aviso) => <span key={aviso} className="block text-amber-soft">{aviso}</span>)}
        </p>
      )}
      <ul className="divide-y divide-line">
        {items.map((conexion) => (
          <ConnectionRow key={conexion.componentId} conexion={conexion} />
        ))}
      </ul>
      <HostPermissions projectId={projectId} onSaved={setResult} />
      <ExtraBases projectId={projectId} nombre={nombre} hosts={hosts} adicionales={adicionales} onSaved={setResult} />
      <WholeServers projectId={projectId} nombre={nombre} hosts={hosts} servidores={servidores} onSaved={setResult} />
    </section>
  );
}

/** Qué puede hacer el agente en cada host. Lectura va siempre; el MCP ofrece o rechaza los comandos según esto. */
function HostPermissions({ projectId, onSaved }: { projectId: string; onSaved: (result: ConnectionsSyncResult) => void }) {
  const servers = useQuery({ queryKey: projectMcpKey(projectId), queryFn: () => api.projectMcp(projectId) });
  const hosts = (servers.data ?? []).flatMap((server: ProjectMcpServer) => server.hosts.map((host) => ({ ...host, entorno: server.entorno })));
  if (servers.isError) return <p role="alert" className="border-t border-line px-4 py-2.5 text-xs text-bad">{servers.error.message}</p>;
  if (hosts.length === 0) return null;
  return (
    <div className="space-y-2 border-t border-line px-4 py-2.5 text-sm">
      <h4 className="text-xs font-semibold text-ink-soft">{t('Permisos del agente')}</h4>
      {hosts.map((host) => (
        <PermissionChips key={host.host} projectId={projectId} host={host.host} permisos={host.permisos} produccion={host.entorno === 'produccion'} onSaved={onSaved} />
      ))}
    </div>
  );
}

function PermissionChips({ projectId, host, permisos, produccion, onSaved }: { projectId: string; host: string; permisos: readonly DbPermiso[]; produccion: boolean; onSaved: (result: ConnectionsSyncResult) => void }) {
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: (next: DbPermiso[]) => api.setDbPermissions(projectId, host, next),
    onSuccess: async (data) => {
      onSaved(data);
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const activo = 'border-amber/60 bg-amber/15 text-amber-soft';
  const chip = 'rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-semibold disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <div role="group" aria-label={t('Permisos en {host}', { host })} className="space-y-1.5">
      <code className="block font-mono text-xs text-ink-soft">{host}</code>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className={`${chip} ${activo}`} title={t('Siempre activa: consultar datos y ver la estructura de las bases.')}>{t('Lectura')}</span>
        {PERMISOS_ORDEN.map((permiso) => {
          const on = permisos.includes(permiso);
          const bloqueado = produccion && (permiso === 'escritura' || permiso === 'linked');
          return (
            <button
              key={permiso}
              type="button"
              aria-pressed={on}
              disabled={bloqueado || save.isPending}
              title={bloqueado ? (permiso === 'escritura' ? t('Producción no admite escritura directa.') : t('Producción no admite linked servers: el contenedor los ignora.')) : t(PERMISO_AYUDA[permiso])}
              className={`${chip} ${on ? activo : 'border-line-strong text-ink-mute hover:text-ink'}`}
              onClick={() => save.mutate(on ? permisos.filter((p) => p !== permiso) : [...permisos, permiso])}
            >
              {t(PERMISO_LABEL[permiso])}
            </button>
          );
        })}
      </div>
      {permisos.includes('sp') && <p className="text-xs text-amber-soft">{t(PERMISO_AYUDA.sp)}</p>}
      {permisos.includes('linked') && <p className="text-xs text-amber-soft">{t(PERMISO_AYUDA.linked)}</p>}
      {save.isError && <p role="alert" className="text-xs text-bad">{save.error.message}</p>}
    </div>
  );
}

/** Bases que el proyecto suma para consultar: se distinguen por host porque el mismo nombre puede estar en varios servidores. */
function ExtraBases({ projectId, nombre, hosts, adicionales, onSaved }: { projectId: string; nombre: string; hosts: readonly DbHost[]; adicionales: ConnectionsView['adicionales']; onSaved: (result: ConnectionsSyncResult) => void }) {
  const queryClient = useQueryClient();
  const conMcp = hosts.filter((h) => h.mcp !== null);
  const [draft, setDraft] = useState<{ host: string; base: string } | null>(null);
  const save = useMutation({
    mutationFn: (next: Array<{ host: string; base: string }>) => api.setExtraBases(projectId, next),
    onSuccess: async (data) => {
      setDraft(null);
      onSaved(data);
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  const actuales = adicionales.map(({ host, base }) => ({ host, base }));
  return (
    <div className="space-y-1.5 border-t border-line px-4 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold text-ink-soft">{t('Bases de consulta')}</h4>
        <span className="grow text-[0.6875rem] text-ink-mute">{t('El agente las puede leer, no modificar. No hace falta tocar el contenedor.')}</span>
        {draft === null && conMcp.length > 0 && (
          <button type="button" className={SMALL_BTN} aria-label={t('Agregar una base de consulta a {nombre}', { nombre })} onClick={() => setDraft({ host: conMcp[0]!.host, base: '' })}>
            {t('+ Base')}
          </button>
        )}
      </div>
      {adicionales.length > 0 && (
        <ul className="space-y-1">
          {adicionales.map((item, index) => (
            <li key={`${item.host}/${item.base}`} className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft">{item.base} <span className="text-ink-mute">@ {item.host}</span></span>
              {item.mcp === null && <span className="text-xs text-amber-soft">{t('Su host no tiene MCP: no llega al agente.')}</span>}
              <button type="button" className={SMALL_BTN} disabled={save.isPending} aria-label={t('Quitar {base} de {host}', { base: item.base, host: item.host })} onClick={() => save.mutate(actuales.filter((_, i) => i !== index))}>
                {t('Quitar')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {draft !== null && (
        <form
          aria-label={t('Agregar una base de consulta a {nombre}', { nombre })}
          className="grid items-end gap-2 rounded-lg border border-line p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.base.trim() !== '') save.mutate([...actuales, draft]);
          }}
        >
          <div className="text-xs font-semibold text-ink-soft">
            <span className="mb-1 block">{t('Host')}</span>
            <Select label={t('Host')} className={FIELD} value={draft.host} onChange={(host) => setDraft({ ...draft, host })} options={conMcp.map((h) => ({ value: h.host, label: `${h.host} · ${t(ENTORNO_LABEL[h.entorno])}` }))} />
          </div>
          <label className="block text-xs font-semibold text-ink-soft">
            {t('Base')}
            <input autoFocus className={`${FIELD} mt-1 font-mono`} value={draft.base} onChange={(e) => setDraft({ ...draft, base: e.target.value })} />
          </label>
          <div className="flex gap-1.5">
            <button type="submit" className={PRIMARY_BTN} disabled={draft.base.trim() === '' || save.isPending}>{t('Agregar')}</button>
            <button type="button" className={SMALL_BTN} onClick={() => setDraft(null)}>{t('Cancelar')}</button>
          </div>
        </form>
      )}
      {save.isError && <p role="alert" className="text-xs text-bad">{save.error.message}</p>}
    </div>
  );
}

/** Un host entero en solo lectura, para requerimientos que cruzan bases. */
function WholeServers({ projectId, nombre, hosts, servidores, onSaved }: { projectId: string; nombre: string; hosts: readonly DbHost[]; servidores: ConnectionsView['servidoresCompletos']; onSaved: (result: ConnectionsSyncResult) => void }) {
  const queryClient = useQueryClient();
  const actuales = servidores.map(({ host }) => ({ host }));
  const disponibles = hosts.filter((h) => h.mcp !== null && !servidores.some((s) => s.host === h.host));
  const [draft, setDraft] = useState<{ host: string } | null>(null);
  const save = useMutation({
    mutationFn: (next: Array<{ host: string }>) => api.setWholeServers(projectId, next),
    onSuccess: async (data) => {
      setDraft(null);
      onSaved(data);
      await queryClient.invalidateQueries({ queryKey: QUERY_KEY });
    },
  });
  return (
    <div className="space-y-1.5 border-t border-line px-4 py-2.5 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-xs font-semibold text-ink-soft">{t('Servidor completo')}</h4>
        <span className="grow text-[0.6875rem] text-ink-mute">{t('Todas las bases del host, en solo lectura, sin cargarlas una por una.')}</span>
        {draft === null && disponibles.length > 0 && (
          <button type="button" className={SMALL_BTN} aria-label={t('Agregar un servidor completo a {nombre}', { nombre })} onClick={() => setDraft({ host: disponibles[0]!.host })}>
            {t('+ Servidor')}
          </button>
        )}
      </div>
      {servidores.length > 0 && (
        <ul className="space-y-1">
          {servidores.map((item, index) => (
            <li key={item.host} className="flex flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft">{item.host}</code>
              {item.mcp === null && <span className="text-xs text-amber-soft">{t('Su host no tiene MCP: no llega al agente.')}</span>}
              <button type="button" className={SMALL_BTN} disabled={save.isPending} aria-label={t('Quitar el servidor completo {host}', { host: item.host })} onClick={() => save.mutate(actuales.filter((_, i) => i !== index))}>
                {t('Quitar')}
              </button>
            </li>
          ))}
        </ul>
      )}
      {draft !== null && (
        <form
          aria-label={t('Agregar un servidor completo a {nombre}', { nombre })}
          className="grid items-end gap-2 rounded-lg border border-line p-2 sm:grid-cols-[minmax(0,1fr)_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate([...actuales, draft]);
          }}
        >
          <div className="text-xs font-semibold text-ink-soft">
            <span className="mb-1 block">{t('Host')}</span>
            <Select label={t('Host')} className={FIELD} value={draft.host} onChange={(host) => setDraft({ ...draft, host })} options={disponibles.map((h) => ({ value: h.host, label: `${h.host} · ${t(ENTORNO_LABEL[h.entorno])}` }))} />
          </div>
          <div className="flex gap-1.5">
            <button type="submit" className={PRIMARY_BTN} disabled={save.isPending}>{t('Agregar')}</button>
            <button type="button" className={SMALL_BTN} onClick={() => setDraft(null)}>{t('Cancelar')}</button>
          </div>
        </form>
      )}
      {save.isError && <p role="alert" className="text-xs text-bad">{save.error.message}</p>}
    </div>
  );
}

function ConnectionRow({ conexion }: { conexion: ComponentConnection }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<{ host: string; base: string } | null>(null);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: QUERY_KEY });
  const save = useMutation({
    mutationFn: (input: { host: string; base: string }) => api.setConnection(conexion.componentId, input),
    onSuccess: async () => {
      setDraft(null);
      await invalidate();
    },
  });
  const reset = useMutation({ mutationFn: () => api.resetConnection(conexion.componentId), onSuccess: invalidate });
  const { guardada, detectada } = conexion;
  const host = guardada?.host ?? detectada?.host ?? null;
  const base = guardada?.base ?? detectada?.base ?? null;

  return (
    <li className="space-y-1.5 px-4 py-2.5 text-sm">
      <div className="flex items-baseline gap-3">
        <span className="min-w-0 max-w-[50%] shrink-0 truncate font-semibold" title={conexion.cwd}>{conexion.componente}</span>
        {host === null ? (
          <span className="min-w-0 flex-1 text-xs text-ink-mute">{t('sin base')}</span>
        ) : (
          <span data-conexion-base className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft" title={`${host} · ${base ?? ''}`}>{base ?? '—'} <span className="text-ink-mute">@ {host}</span></span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {host !== null && <EntornoBadge entorno={conexion.entorno} sugerido={conexion.entornoOrigen === 'app_env'} />}
        {conexion.mcp !== null && <span className="font-mono text-[0.6875rem] text-run">{conexion.mcp}</span>}
        {(guardada?.appEnv ?? detectada?.appEnv) != null && <span className="font-mono text-[0.6875rem] text-ink-mute" title={t('APP_ENV del .env')}>{guardada?.appEnv ?? detectada?.appEnv}</span>}
        {guardada === null && host !== null && <span className="text-[0.6875rem] text-ink-mute">{t('sin sincronizar')}</span>}
        {guardada?.manual === true && <span className="rounded-full border border-line-strong px-2 py-px text-[0.65625rem] text-ink-soft">{t('fijada a mano')}</span>}
        {guardada !== null && <span className="font-mono text-[0.6875rem] text-ink-mute">{formatRelative(guardada.actualizadaAt)}</span>}
        <span className="grow" />
        <button type="button" className={SMALL_BTN} aria-label={t('Editar la conexión de {componente}', { componente: conexion.componente })} onClick={() => setDraft({ host: host ?? '', base: base ?? '' })}>
          {t('Editar')}
        </button>
        {guardada !== null && (guardada.manual || conexion.difiere) && (
          <button type="button" className={SMALL_BTN} disabled={reset.isPending} aria-label={t('Usar el .env de {componente}', { componente: conexion.componente })} onClick={() => reset.mutate()}>
            {t('Usar el .env')}
          </button>
        )}
      </div>
      {conexion.difiere && detectada !== null && (
        <p className="text-xs text-amber-soft">{t('El .env dice ahora {base} @ {host}: se toma al sincronizar.', { base: detectada.base ?? '—', host: detectada.host ?? '—' })}</p>
      )}
      {conexion.avisos.map((aviso) => <p key={aviso} className="text-xs text-amber-soft">{aviso}</p>)}
      {reset.isError && <p role="alert" className="text-xs text-bad">{reset.error.message}</p>}
      {draft !== null && (
        <form
          aria-label={t('Editar la conexión de {componente}', { componente: conexion.componente })}
          className="grid items-end gap-2 rounded-lg border border-line p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft.host.trim() !== '' && draft.base.trim() !== '') save.mutate(draft);
          }}
        >
          <label className="block text-xs font-semibold text-ink-soft">
            {t('Host')}
            <input autoFocus className={`${FIELD} mt-1 font-mono`} value={draft.host} onChange={(e) => setDraft({ ...draft, host: e.target.value })} />
          </label>
          <label className="block text-xs font-semibold text-ink-soft">
            {t('Base')}
            <input className={`${FIELD} mt-1 font-mono`} value={draft.base} onChange={(e) => setDraft({ ...draft, base: e.target.value })} />
          </label>
          <div className="flex gap-1.5">
            <button type="submit" className={PRIMARY_BTN} disabled={draft.host.trim() === '' || draft.base.trim() === '' || save.isPending}>{t('Fijar')}</button>
            <button type="button" className={SMALL_BTN} onClick={() => setDraft(null)}>{t('Cancelar')}</button>
          </div>
          {save.isError && <p role="alert" className="text-xs text-bad sm:col-span-full">{save.error.message}</p>}
        </form>
      )}
    </li>
  );
}
