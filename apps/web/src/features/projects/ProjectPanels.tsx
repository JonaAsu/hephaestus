import { formatDateTime } from '../../lib/dates';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CatalogComponent, CatalogProject, ProjectMapState, ProjectUsage } from '@aisd/core';
import { api } from '../../api/client';
import { useAgents, usePolicies } from '../../api/hooks';
import { buildHash } from '../../app/router';
import { Select } from '../../components/Select';
import { msg, plural, t } from '../../i18n';
import { agentColor } from '../../lib/agent-style';
import { formatCost, formatDuration, formatNewTokens, formatRelative, formatTokens, formatUsdPair, shortId } from '../../lib/format';
import { COLUMNS, estadoLabel } from '../board/board-model';
import { projectMcpKey } from '../connections/ConnectionsPage';
import { EntornoBadge } from '../connections/EntornoBadge';
import { PERMISO_LABEL } from '../connections/permissions';
import { COMPONENT_TIPOS } from './CatalogForm';
import { ComponentFiles } from './ComponentFiles';
import { MapViewerDialog } from './MapViewerDialog';
import type { Notice } from './ProjectsPage';
import { usageTotals, type ProjectTab } from './projects-model';

const CARD = 'rounded-xl border border-line bg-panel p-4';
const LINK = 'text-xs font-semibold text-run hover:underline';
const SMALL_BTN = 'rounded-md border border-line-strong px-2.5 py-1 text-xs font-semibold text-ink-soft hover:bg-overlay hover:text-ink disabled:cursor-not-allowed disabled:opacity-40';
const FIELD = 'w-full rounded-md border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber';

const Loading = () => <p className="text-sm text-ink-mute">{t('Cargando…')}</p>;
const Failed = ({ error }: { error: Error }) => <p role="alert" className="text-sm text-bad">{error.message}</p>;

const TOOLS_EXAMPLE = 'Read, Edit, Bash(npm test:*)';

// --- Resumen ------------------------------------------------------------------------------------------

const USAGE_RANGES = [
  { dias: 7, label: msg('7 días') },
  { dias: 30, label: msg('30 días') },
  { dias: 90, label: msg('90 días') },
] as const;

/**
 * El tablero del proyecto: alertas, tarjetas, tareas por estado, último run y el consumo (gráfico y detalle por agente).
 * El período elegido manda sobre todo lo que habla de consumo, tarjetas incluidas, para que nunca se contradigan.
 */
export function OverviewPanel({ project, onTab, onOpenRun }: { project: CatalogProject; onTab: (tab: ProjectTab) => void; onOpenRun: (runId: string) => void }) {
  const summary = useQuery({ queryKey: ['project-summary', project.id], queryFn: () => api.projectSummary(project.id) });
  const [dias, setDias] = useState<number>(30);
  const [metric, setMetric] = useState<'runs' | 'costo'>('runs');
  // El rango se fija al elegirlo (no en cada render): si no, la consulta cambiaría de clave cada milisegundo.
  const [desde, setDesde] = useState(() => Date.now() - 30 * 86_400_000);
  const usage = useQuery({ queryKey: ['project-usage', project.id, desde], queryFn: () => api.projectUsage(project.id, { desde }), placeholderData: (previous) => previous });
  if (summary.isError) return <Failed error={summary.error} />;
  if (!summary.data) return <Loading />;
  const s = summary.data;
  const activas = COLUMNS.reduce((n, c) => n + (s.tareas[c.estado] ?? 0), 0);
  const totals = usage.data === undefined ? null : usageTotals(usage.data);
  const okRate = s.runs.total - s.runs.corriendo > 0 ? Math.round((s.runs.ok / (s.runs.total - s.runs.corriendo)) * 100) : null;

  return (
    <div className="space-y-5">
      {s.alertas.length > 0 && (
        <ul aria-label={t('Alertas')} className="space-y-2">
          {s.alertas.map((alerta) => (
            <li key={`${alerta.tipo}-${alerta.detalle}`} className="flex flex-wrap items-center gap-3 rounded-lg border border-amber/40 bg-amber/10 px-4 py-2.5 text-sm text-amber-soft">
              <span aria-hidden="true">{'⚠'}</span>
              <span className="min-w-0 flex-1">{alerta.detalle}</span>
              {alerta.tipo !== 'sinDominio' && (
                <button type="button" onClick={() => onTab('componentes')} className="text-xs font-semibold underline">
                  {t('Ir a Componentes')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-semibold text-ink-mute">{t('Período')}</span>
        <div role="group" aria-label={t('Rango de fechas')} className="flex gap-1">
          {USAGE_RANGES.map((r) => (
            <button
              key={r.dias}
              type="button"
              aria-pressed={dias === r.dias}
              onClick={() => {
                setDias(r.dias);
                setDesde(Date.now() - r.dias * 86_400_000);
              }}
              className={`rounded-full border px-2.5 py-1 text-[0.6875rem] font-semibold ${dias === r.dias ? 'border-amber bg-amber/10 text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-overlay'}`}
            >
              {t(r.label)}
            </button>
          ))}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-2 sm:gap-3 xl:grid-cols-4">
        <Kpi label={t('Tareas en el tablero')} value={`${activas}`} hint={plural(s.archivadas, '{n} archivada', '{n} archivadas')} />
        <Kpi label={t('Ejecuciones')} value={`${s.runs.total}`} hint={okRate === null ? t('sin terminadas todavía') : t('{pct}% ok · {fallidos} sin éxito', { pct: okRate, fallidos: s.runs.fallidos })} />
        <Kpi label={t('Tokens · {n} días', { n: dias })} value={totals === null ? '…' : formatNewTokens(totals)} hint={totals === null ? '' : t('entrada nueva → salida · {cache} de caché', { cache: formatTokens(totals.tokensCache) })} />
        <Kpi label={t('Valor en USD · {n} días', { n: dias })} value={totals === null ? '…' : formatUsdPair(totals.costoUsd, totals.equivalenteUsd)} hint={t('$ pagado por uso · ≈ equivalente de suscripción')} />
      </dl>

      <div className={CARD}>
        <div className="mb-3 flex items-center gap-2">
          <h3 className="text-sm font-bold">{t('Tareas por estado')}</h3>
          <span className="grow" />
          <a href={buildHash('tablero', { proyecto: project.id })} className={LINK}>
            {t('Abrir en el tablero →')}
          </a>
        </div>
        {activas === 0 ? (
          <p className="text-sm text-ink-mute">{t('No hay tareas en el tablero.')}</p>
        ) : (
          <>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-overlay" aria-hidden="true">
              {COLUMNS.map((c) => (s.tareas[c.estado] ?? 0) > 0 && <span key={c.estado} style={{ width: `${((s.tareas[c.estado] ?? 0) / activas) * 100}%`, backgroundColor: c.color }} />)}
            </div>
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
              {COLUMNS.map((c) => (
                <li key={c.estado} className="flex items-center gap-1.5 text-ink-soft">
                  <span className="size-2 rounded-full" style={{ backgroundColor: c.color }} aria-hidden="true" />
                  {t(c.titulo)} <span className="font-mono text-ink">{s.tareas[c.estado] ?? 0}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className={CARD}>
        <h3 className="mb-2 text-sm font-bold">{t('Última ejecución')}</h3>
        {s.ultimoRun === null ? (
          <p className="text-sm text-ink-mute">{t('Este proyecto todavía no tiene ejecuciones.')}</p>
        ) : (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="font-semibold">{s.ultimoRun.tareaTitulo}</span>
            <span className="rounded-full border border-line-strong px-2 py-px font-mono text-[0.65625rem] text-ink-soft">{estadoLabel(s.ultimoRun.estado)}</span>
            <span className="font-mono text-xs" style={{ color: agentColor(s.ultimoRun.agentId) }}>{s.ultimoRun.agentId}</span>
            <span className="font-mono text-xs text-ink-mute" title={formatDateTime(s.ultimoRun.startedAt)}>{formatRelative(s.ultimoRun.startedAt)}</span>
            <span className="grow" />
            <button type="button" onClick={() => onOpenRun(s.ultimoRun!.id)} className={LINK}>
              {t('Ver consola →')}
            </button>
            <button type="button" onClick={() => onTab('tareas')} className={LINK}>
              {t('Ver tareas →')}
            </button>
          </div>
        )}
      </div>

      <section aria-label={t('Consumo')} className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-bold">{t('Consumo')}</h3>
          <span className="grow" />
          <div role="group" aria-label={t('Qué graficar')} className="flex gap-1">
            {(['runs', 'costo'] as const).map((m) => (
              <button key={m} type="button" aria-pressed={metric === m} onClick={() => setMetric(m)} className={`rounded-full border px-2.5 py-1 text-[0.6875rem] font-semibold ${metric === m ? 'border-amber bg-amber/10 text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-overlay'}`}>
                {m === 'runs' ? t('Ejecuciones') : t('Valor en USD')}
              </button>
            ))}
          </div>
        </div>
        {usage.isError && <Failed error={usage.error} />}
        {!usage.data && !usage.isError && <Loading />}
        {usage.data && <UsageView usage={usage.data} metric={metric} />}
      </section>
    </div>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <dt className="text-xs font-semibold text-ink-mute">{label}</dt>
      <dd className="mt-1 text-xl font-bold">{value}</dd>
      <p className="mt-1 text-[0.6875rem] text-ink-mute">{hint}</p>
    </div>
  );
}

// --- Sesiones -----------------------------------------------------------------------------------------

/** Las sesiones de agente vinculadas al proyecto; las activas se pueden desvincular. */
export function SessionsPanel({ projectId, onNotice, onChanged }: { projectId: string; onNotice: (notice: Notice) => void; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const sessions = useQuery({ queryKey: ['project-sessions', projectId], queryFn: () => api.projectSessions(projectId) });
  const unbind = useMutation({
    mutationFn: (id: string) => api.unbind(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['project-sessions', projectId] });
      onChanged();
      onNotice({ tipo: 'ok', texto: t('Sesión desvinculada.') });
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  if (sessions.isError) return <Failed error={sessions.error} />;
  if (!sessions.data) return <Loading />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-ink-soft">{t('Las tareas de un agente siguen en la sesión vinculada a su proyecto (sin vínculo, cada tarea arranca una nueva).')}</p>
        <span className="grow" />
        <a href={buildHash('sesiones', { proyecto: projectId })} className={LINK}>
          {t('Vincular o ver en Sesiones →')}
        </a>
      </div>
      {sessions.data.length === 0 ? (
        <p className="text-sm text-ink-mute">{t('No hay sesiones vinculadas a este proyecto.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
          {sessions.data.map((s) => (
            <li key={s.id} className={`flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm ${s.activo ? '' : 'opacity-60'}`}>
              <span className="font-mono text-xs font-semibold" style={{ color: agentColor(s.agentId) }}>{s.agentId}</span>
              <span className="min-w-0 flex-1 truncate">{s.titulo ?? shortId(s.sessionRef)}</span>
              <span className="max-w-xs truncate font-mono text-[0.6875rem] text-ink-mute" title={s.cwd}>{s.cwd}</span>
              <span className={`rounded-full border px-2 py-px text-[0.65625rem] ${s.activo ? 'border-ok/40 text-ok' : 'border-line-strong text-ink-mute'}`}>{s.activo ? t('activa') : t('anterior')}</span>
              {s.activo && (
                <button type="button" disabled={unbind.isPending} onClick={() => unbind.mutate(s.id)} className={SMALL_BTN} aria-label={t('Desvincular la sesión {titulo}', { titulo: s.titulo ?? shortId(s.sessionRef) })}>
                  {t('Desvincular')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// --- Conexiones ---------------------------------------------------------------------------------------

/** Lo que el proyecto recibe por MCP. Se configura en Conexiones. */
export function ProjectMcpPanel({ projectId }: { projectId: string }) {
  const servers = useQuery({ queryKey: projectMcpKey(projectId), queryFn: () => api.projectMcp(projectId) });
  if (servers.isError) return <Failed error={servers.error} />;
  if (!servers.data) return <Loading />;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-ink-soft">{t('Las bases que el agente de este proyecto puede usar por MCP.')}</p>
        <span className="grow" />
        <a href={buildHash('conexiones', { p: projectId })} className={LINK}>
          {t('Configurar en Conexiones →')}
        </a>
      </div>
      {servers.data.length === 0 ? (
        <p className="text-sm text-ink-mute">{t('Este proyecto no recibe ningún MCP.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
          {servers.data.flatMap((server) =>
            server.hosts.map((host) => (
              <li key={`${server.nombre}/${host.host}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-2.5 text-sm">
                <span className="font-mono text-xs font-semibold text-run">{server.nombre}</span>
                <EntornoBadge entorno={server.entorno} />
                <code className="font-mono text-xs text-ink-soft">{host.host}</code>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-soft" title={[...host.bases, ...host.consulta].join(', ')}>{host.bases.join(', ')}</span>
                {host.consulta.length > 0 && <span className="font-mono text-[0.6875rem] text-ink-mute" title={t('Solo consulta')}>{t('consulta: {bases}', { bases: host.consulta.join(', ') })}</span>}
                {host.completo && <span className="rounded-full border border-run/50 px-2 py-px text-[0.65625rem] font-semibold text-run">{t('servidor completo')}</span>}
                <span className="rounded-full border border-line-strong px-2 py-px text-[0.65625rem] text-ink-soft">{t('Lectura')}</span>
                {host.permisos.map((permiso) => (
                  <span key={permiso} className="rounded-full border border-amber/50 px-2 py-px text-[0.65625rem] font-semibold text-amber-soft">{t(PERMISO_LABEL[permiso])}</span>
                ))}
              </li>
            )),
          )}
        </ul>
      )}
    </div>
  );
}

// --- Componentes --------------------------------------------------------------------------------------

/** Los componentes (carpetas donde trabaja el agente), editables en la misma fila. */
export function ComponentsPanel({ project, onAdd, onDelete, onNotice, onChanged }: { project: CatalogProject; onAdd: () => void; onDelete: (component: CatalogComponent) => void; onNotice: (notice: Notice) => void; onChanged: () => void }) {
  const maps = useQuery({ queryKey: ['project-map', project.id], queryFn: () => api.projectMapState(project.id), enabled: project.componentes.length > 0 });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <p className="text-sm text-ink-soft">{t('Donde se ejecuta el agente. El primer componente de una tarea define el directorio de una sesión nueva.')}</p>
        <span className="grow" />
        <button type="button" onClick={onAdd} className="rounded-lg bg-amber px-3 py-1.5 text-xs font-bold text-on-amber hover:bg-amber-soft">
          {t('+ Componente')}
        </button>
      </div>
      {project.componentes.length === 0 ? (
        <p className="rounded-lg border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber-soft">{t('Sin componentes: las tareas de este proyecto no tienen dónde ejecutarse. Agregá uno con «+ Componente».')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
          {project.componentes.map((c) => (
            <ComponentRow key={c.id} projectId={project.id} component={c} mapState={maps.data?.componentes.find((m) => m.componentId === c.id)} onDelete={() => onDelete(c)} onNotice={onNotice} onChanged={onChanged} />
          ))}
        </ul>
      )}
    </div>
  );
}

function ComponentRow({ projectId, component, mapState, onDelete, onNotice, onChanged }: { projectId: string; component: CatalogComponent; mapState: ProjectMapState | undefined; onDelete: () => void; onNotice: (notice: Notice) => void; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const generate = useMutation({
    mutationFn: () => api.generateProjectMap(projectId, component.id),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['project-map', projectId] });
      const error = result.errores[0];
      const aviso = result.avisos[0];
      onNotice(
        error !== undefined
          ? { tipo: 'error', texto: error.mensaje }
          : aviso !== undefined
            ? { tipo: 'error', texto: t('Mapa de {nombre} generado, pero: {aviso}', { nombre: component.nombre, aviso }) }
            : { tipo: 'ok', texto: t('Mapa de {nombre} generado.', { nombre: component.nombre }) },
      );
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  const [viewingMap, setViewingMap] = useState(false);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<{ nombre: string; tipo: string; cwd: string; url: string; verificacion: string } | null>(null);
  const save = useMutation({
    mutationFn: (patch: { nombre: string; tipo: string; cwd: string; url: string; verificacion: string }) =>
      api.updateComponent(component.id, { ...patch, url: patch.url.trim() === '' ? null : patch.url.trim(), verificacion: patch.verificacion.trim() === '' ? null : patch.verificacion.trim() }),
    onSuccess: () => {
      setDraft(null);
      onChanged();
      onNotice({ tipo: 'ok', texto: t('Componente guardado.') });
    },
  });

  if (draft !== null) {
    const valid = draft.nombre.trim() !== '' && draft.cwd.trim() !== '';
    return (
      <li className="space-y-2 px-4 py-3">
        <form
          aria-label={t('Editar componente {nombre}', { nombre: component.nombre })}
          className="grid items-end gap-2 sm:grid-cols-[10rem_7rem_minmax(0,1fr)_minmax(0,1fr)_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) save.mutate(draft);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setDraft(null);
            }
          }}
        >
          <input aria-label={t('Nombre')} autoFocus className={FIELD} value={draft.nombre} maxLength={100} onChange={(e) => setDraft({ ...draft, nombre: e.target.value })} />
          <Select label={t('Tipo')} className={FIELD} value={draft.tipo} onChange={(tipo) => setDraft({ ...draft, tipo })} options={COMPONENT_TIPOS.map((tipo) => ({ value: tipo.id, label: t(tipo.nombre) }))} />
          <input aria-label={t('Carpeta (ruta absoluta)')} className={`${FIELD} font-mono`} value={draft.cwd} onChange={(e) => setDraft({ ...draft, cwd: e.target.value })} />
          <input aria-label={t('URL de la app (opcional)')} className={`${FIELD} font-mono`} placeholder={t('http://localhost:8313')} value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} />
          <input aria-label={t('Comando de verificación (opcional)')} title={t('Tests, lint o build del componente: lo ejecutan los pasos de verificación de un pipeline.')} className={`${FIELD} font-mono sm:col-span-4 sm:row-start-2`} placeholder={t('Comando de verificación, ej. pnpm test')} maxLength={500} value={draft.verificacion} onChange={(e) => setDraft({ ...draft, verificacion: e.target.value })} />
          <div className="flex gap-1.5">
            <button type="submit" disabled={!valid || save.isPending} className="rounded-md bg-amber px-3 py-1.5 text-xs font-bold text-on-amber disabled:opacity-40">
              {save.isPending ? t('Guardando…') : t('Guardar')}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={SMALL_BTN}>
              {t('Cancelar')}
            </button>
          </div>
        </form>
        {save.isError && <p role="alert" className="text-xs text-bad">{save.error.message}</p>}
      </li>
    );
  }

  const bodyId = `componente-${component.id}-cuerpo`;
  return (
    <li>
      {/* La cabecera solo pliega: las acciones van adentro. */}
      <h3>
        <button
          type="button"
          className="flex w-full flex-wrap items-center gap-3 px-4 py-2.5 text-left text-sm font-normal hover:bg-overlay/50"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={bodyId}
          aria-describedby={`${bodyId}-estado`}
          aria-label={t('Detalle de {nombre}', { nombre: component.nombre })}
        >
          <span aria-hidden="true" className={`inline-block text-xs text-ink-mute transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          <span className="rounded border border-line-strong px-1.5 py-px font-mono text-[0.65625rem] uppercase text-ink-mute">{component.tipo}</span>
          <span className="font-semibold">{component.nombre}</span>
          <span id={`${bodyId}-estado`} className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-mute" title={component.cwd}>{component.cwd}</span>
            {component.url !== null && <span className="shrink-0 font-mono text-[0.6875rem] text-run" title={t('URL de la app')}>{component.url}</span>}
            {component.verificacion !== null && <span className="max-w-[16rem] shrink-0 truncate font-mono text-[0.6875rem] text-ok" title={t('Comando de verificación: {comando}', { comando: component.verificacion })}>✓ {component.verificacion}</span>}
            {!component.cwdExiste && (
              <span className="text-xs text-amber-soft" title={t('La carpeta no existe ahora mismo en esta máquina (¿un volumen desmontado?)')}>
                {t('⚠ no existe')}
              </span>
            )}
            {mapState !== undefined && (
              <span className={`text-xs ${mapState.map === null ? 'text-ink-mute' : mapState.vigente ? 'text-ok' : 'text-amber-soft'}`} title={mapState.map?.commit ?? undefined}>
                {mapState.map === null
                  ? t('sin mapa')
                  : t(mapState.vigente ? 'mapa al día · {archivos} archivos · {cuando}' : 'mapa desactualizado · {archivos} archivos · {cuando}', { archivos: mapState.map.archivos, cuando: formatRelative(mapState.map.generadaAt) }) +
                    (mapState.map.descritos > 0 ? ` · ${plural(mapState.map.descritos, '{n} descripto', '{n} descriptos')}` : '')}
              </span>
            )}
          </span>
        </button>
      </h3>
      <div id={bodyId} hidden={!open} className="space-y-3 border-t border-line px-4 py-3">
        {/* Se monta al abrir: un componente cerrado no lee su carpeta. */}
        {open && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={SMALL_BTN} disabled={generate.isPending} aria-label={t('Generar el mapa de {nombre}', { nombre: component.nombre })} onClick={() => generate.mutate()}>
                {generate.isPending ? t('Escaneando…') : mapState?.map == null ? t('Generar mapa') : t('Actualizar mapa')}
              </button>
              {mapState?.map != null && (
                <button type="button" className={SMALL_BTN} aria-label={t('Ver el mapa de {nombre}', { nombre: component.nombre })} onClick={() => setViewingMap(true)}>
                  {t('Ver mapa')}
                </button>
              )}
              <button type="button" className={SMALL_BTN} aria-label={t('Editar componente {nombre}', { nombre: component.nombre })} onClick={() => setDraft({ nombre: component.nombre, tipo: component.tipo, cwd: component.cwd, url: component.url ?? '', verificacion: component.verificacion ?? '' })}>
                {t('Editar')}
              </button>
              <button type="button" className={`${SMALL_BTN} hover:border-bad hover:text-bad`} aria-label={t('Borrar componente {nombre}', { nombre: component.nombre })} onClick={onDelete}>
                {t('Borrar')}
              </button>
            </div>
            {component.cwdExiste ? (
              <ComponentFiles projectId={projectId} componentId={component.id} nombre={component.nombre} />
            ) : (
              <p className="rounded-md border border-line px-3 py-6 text-center text-sm text-ink-mute">{t('La carpeta no existe ahora mismo en esta máquina (¿un volumen desmontado?)')}</p>
            )}
          </>
        )}
      </div>
      {viewingMap && <MapViewerDialog projectId={projectId} componentId={component.id} nombre={component.nombre} onClose={() => setViewingMap(false)} />}
    </li>
  );
}

// --- Políticas ----------------------------------------------------------------------------------------

/** Políticas de auto-aprobación que aplican SOLO a este proyecto, con alta rápida. Las globales están en Configuración. */
/**
 * Lecciones del proyecto: lo que los agentes tienen que tener presente para no repetir correcciones. Se escriben acá o
 * se guardan al pedir cambios en una revisión («Recordarlo para este proyecto»).
 */
export function LessonsPanel({ projectId, onNotice }: { projectId: string; onNotice: (notice: Notice) => void }) {
  const queryClient = useQueryClient();
  const lessons = useQuery({ queryKey: ['lessons', projectId], queryFn: () => api.lessons(projectId) });
  const [texto, setTexto] = useState('');
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['lessons', projectId] });
  const add = useMutation({
    mutationFn: () => api.addLesson(projectId, texto),
    onSuccess: async () => {
      setTexto('');
      await invalidate();
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteLesson(projectId, id),
    onSuccess: invalidate,
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  if (lessons.isError) return <Failed error={lessons.error} />;
  if (!lessons.data) return <Loading />;

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-soft">{t('Lo que los agentes tienen que tener presente en este proyecto. Cada paso de agente las recibe; también se guardan al pedir cambios en una revisión.')}</p>
      {lessons.data.length === 0 ? (
        <p className="text-sm text-ink-mute">{t('Todavía no hay lecciones en este proyecto.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
          {lessons.data.map((lesson) => (
            <li key={lesson.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
              <span className="min-w-0 flex-1 break-words">
                {lesson.texto}
                <span className="block text-xs text-ink-mute">
                  {lesson.origen === 'revision' ? t('de una revisión') : t('escrita a mano')} · {formatRelative(lesson.createdAt)}
                </span>
              </span>
              <button type="button" className={`${SMALL_BTN} hover:border-bad hover:text-bad`} disabled={remove.isPending} onClick={() => remove.mutate(lesson.id)} aria-label={t('Borrar la lección: {texto}', { texto: lesson.texto })}>
                {t('Borrar')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap gap-2"
        aria-label={t('Nueva lección')}
        onSubmit={(e) => {
          e.preventDefault();
          if (texto.trim() !== '') add.mutate();
        }}
      >
        <input aria-label={t('Nueva lección')} className={`${FIELD} min-w-[14rem] flex-1`} maxLength={600} placeholder={t('p. ej. Los botones dicen «Guardar», no «OK».')} value={texto} onChange={(e) => setTexto(e.target.value)} />
        <button type="submit" disabled={texto.trim() === '' || add.isPending} className="rounded-md bg-amber px-3 py-1.5 text-xs font-bold text-on-amber disabled:opacity-40">
          {add.isPending ? t('Guardando…') : t('Agregar lección')}
        </button>
      </form>
    </div>
  );
}

export function PoliciesPanel({ projectId, onNotice }: { projectId: string; onNotice: (notice: Notice) => void }) {
  const queryClient = useQueryClient();
  const agents = useAgents();
  const policies = usePolicies();
  const [agentId, setAgentId] = useState('');
  const [tools, setTools] = useState('');
  const [confirming, setConfirming] = useState<string | null>(null);
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['policies'] });
  const add = useMutation({
    mutationFn: () => api.setPolicy({ projectId, ...(agentId === '' ? {} : { agentId }), autoApprove: parseTools(tools) }),
    onSuccess: async () => {
      setTools('');
      await invalidate();
      onNotice({ tipo: 'ok', texto: t('Política guardada.') });
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.removePolicy(id),
    onSuccess: async () => {
      setConfirming(null);
      await invalidate();
      onNotice({ tipo: 'ok', texto: t('Política borrada.') });
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  if (policies.isError) return <Failed error={policies.error} />;
  if (!policies.data) return <Loading />;
  const own = policies.data.filter((p) => p.projectId === projectId);
  const existing = own.find((p) => (p.agentId ?? '') === agentId);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm text-ink-soft">{t('Herramientas que un agente puede usar en este proyecto sin pedir permiso. Ganan sobre las globales.')}</p>
        <span className="grow" />
        <a href={buildHash('configuracion', { seccion: 'permisos' })} className={LINK}>
          {t('Todas las políticas →')}
        </a>
      </div>
      {own.length === 0 ? (
        <p className="text-sm text-ink-mute">{t('Este proyecto no tiene políticas propias: aplican las globales y las de cada agente.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
          {own.map((policy) => (
            <li key={policy.id} className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
              <span className="w-32 shrink-0 font-mono text-xs" style={policy.agentId ? { color: agentColor(policy.agentId) } : undefined}>
                {policy.agentId ?? t('cualquier agente')}
              </span>
              <span className="flex min-w-0 flex-1 flex-wrap gap-1">
                {policy.autoApprove.map((tool) => (
                  <code key={tool} className="rounded bg-card px-1.5 py-0.5 font-mono text-[0.6875rem]">{tool}</code>
                ))}
              </span>
              {confirming === policy.id ? (
                <>
                  <button type="button" onClick={() => remove.mutate(policy.id)} className="rounded-md bg-bad px-2.5 py-1 text-xs font-bold text-canvas">
                    {t('Sí, borrar')}
                  </button>
                  <button type="button" onClick={() => setConfirming(null)} className={SMALL_BTN}>
                    {t('Cancelar')}
                  </button>
                </>
              ) : (
                <button type="button" onClick={() => setConfirming(policy.id)} className={`${SMALL_BTN} hover:border-bad hover:text-bad`}>
                  {t('Borrar')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <form
        aria-label={t('Nueva política del proyecto')}
        className={`${CARD} grid items-end gap-3 @lg:grid-cols-[12rem_minmax(0,1fr)_auto]`}
        onSubmit={(e) => {
          e.preventDefault();
          if (parseTools(tools).length > 0) add.mutate();
        }}
      >
        <div>
          <span className="mb-1 block text-xs font-semibold text-ink-soft">{t('Agente')}</span>
          <Select label={t('Agente de la política')} value={agentId} onChange={setAgentId} className={FIELD} options={[{ value: '', label: t('Cualquier agente') }, ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.nombre }))]} />
        </div>
        <label className="block">
          <span className="mb-1 block text-xs font-semibold text-ink-soft">{t('Herramientas (separadas por coma)')}</span>
          {/* i18n-ignore: nombres de herramientas, no texto */}
          <input className={`${FIELD} font-mono`} value={tools} onChange={(e) => setTools(e.target.value)} placeholder={TOOLS_EXAMPLE} />
        </label>
        <button type="submit" disabled={parseTools(tools).length === 0 || add.isPending} className="rounded-lg bg-amber px-3.5 py-1.5 text-xs font-bold text-on-amber disabled:opacity-40">
          {existing ? t('Reemplazar') : t('Agregar')}
        </button>
        {existing && <p className="text-xs text-ink-mute sm:col-span-3">{t('Ya hay una política para ese agente en este proyecto: se reemplaza su lista.')}</p>}
      </form>
    </div>
  );
}

/** «Read, Edit,  Bash(npm test:*)» → ['Read', 'Edit', 'Bash(npm test:*)'] (sin vacíos ni repetidos). */
export const parseTools = (text: string): string[] => [...new Set(text.split(',').map((tool) => tool.trim()).filter((tool) => tool !== ''))];

// --- Consumo ------------------------------------------------------------------------------------------

function UsageView({ usage, metric }: { usage: ProjectUsage; metric: 'runs' | 'costo' }) {
  // En USD se grafica todo el consumo valuado: lo pagado más el equivalente de las suscripciones.
  const value = (d: ProjectUsage['porDia'][number]): number => (metric === 'runs' ? d.runs : (d.costoUsd ?? 0) + (d.equivalenteUsd ?? 0));
  const max = Math.max(...usage.porDia.map(value), 0);
  const totalRuns = usage.porDia.reduce((n, d) => n + d.runs, 0);
  if (totalRuns === 0) return <p className="text-sm text-ink-mute">{t('No hubo ejecuciones en este rango.')}</p>;
  const label = (d: ProjectUsage['porDia'][number]): string => `${d.dia}: ${plural(d.runs, '{n} ejecución', '{n} ejecuciones')} · ${formatUsdPair(d.costoUsd, d.equivalenteUsd)}`;

  return (
    <>
      <figure className={CARD}>
        <figcaption className="mb-3 text-sm font-bold">{metric === 'runs' ? t('Ejecuciones por día') : t('Valor por día (USD: pagado + equivalente)')}</figcaption>
        <div className="flex h-40 items-end gap-px" role="list" aria-label={metric === 'runs' ? t('Ejecuciones por día') : t('Valor por día (USD: pagado + equivalente)')}>
          {usage.porDia.map((d) => (
            <div key={d.dia} role="listitem" aria-label={label(d)} title={label(d)} className="group flex h-full min-w-0 flex-1 flex-col justify-end">
              <span className="block rounded-t-sm bg-amber/70 group-hover:bg-amber" style={{ height: max === 0 ? 0 : `${(value(d) / max) * 100}%`, minHeight: value(d) > 0 ? 2 : 0 }} />
            </div>
          ))}
        </div>
        <div className="mt-1.5 flex justify-between font-mono text-[0.625rem] text-ink-mute">
          <span>{usage.porDia[0]?.dia}</span>
          <span>{usage.porDia[usage.porDia.length - 1]?.dia}</span>
        </div>
      </figure>

      <section aria-label={t('Por agente')} className="overflow-x-auto rounded-xl border border-line bg-panel">
        <table className="w-full min-w-[42rem] border-collapse text-sm">
          <thead>
            <tr className="border-b border-line text-[0.6875rem] uppercase tracking-wider text-ink-mute">
              <th className="px-3 py-2 text-left">{t('Agente')}</th>
              <th className="px-3 py-2 text-right">{t('Runs')}</th>
              <th className="px-3 py-2 text-right">{t('OK')}</th>
              <th className="px-3 py-2 text-right" title={t('Entrada nueva → salida (sin lo leído de la caché)')}>{t('Tokens')}</th>
              <th className="px-3 py-2 text-right">{t('Tiempo')}</th>
              <th className="px-3 py-2 text-right" title={t('Pagado por uso de una API')}>{t('Costo API')}</th>
              <th className="px-3 py-2 text-right" title={t('Lo que habrían costado por API los runs hechos con una suscripción')}>{t('Equiv. suscripción')}</th>
            </tr>
          </thead>
          <tbody>
            {usage.porAgente.map((a) => (
              <tr key={a.agentId} className="border-b border-line last:border-0 font-mono text-xs">
                <td className="px-3 py-1.5 font-semibold" style={{ color: agentColor(a.agentId) }}>{a.agentId}</td>
                <td className="px-3 py-1.5 text-right">{a.runs}</td>
                <td className="px-3 py-1.5 text-right">{a.ok}</td>
                <td className="px-3 py-1.5 text-right">{formatNewTokens(a)}</td>
                <td className="px-3 py-1.5 text-right">{formatDuration(a.duracionMs)}</td>
                <td className="px-3 py-1.5 text-right">{formatCost(a.costoUsd)}</td>
                <td className="px-3 py-1.5 text-right">{a.equivalenteUsd === null ? '—' : `≈${formatCost(a.equivalenteUsd)}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

/**
 * Presupuesto mensual del proyecto: cuánto lleva gastado este mes y el tope a partir del cual sus tareas esperan en la
 * cola. Vacío = sin tope.
 */
export function BudgetPanel({ projectId, onNotice }: { projectId: string; onNotice: (notice: Notice) => void }) {
  const queryClient = useQueryClient();
  const budget = useQuery({ queryKey: ['budget', projectId], queryFn: () => api.projectBudget(projectId) });
  const [valor, setValor] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (limiteUsd: number | null) => api.setProjectBudget(projectId, limiteUsd),
    onSuccess: async () => {
      setValor(null);
      await queryClient.invalidateQueries({ queryKey: ['budget', projectId] });
      onNotice({ tipo: 'ok', texto: t('Presupuesto guardado.') });
    },
    onError: (error) => onNotice({ tipo: 'error', texto: error.message }),
  });
  if (budget.isError) return <Failed error={budget.error} />;
  if (!budget.data) return <Loading />;

  const { limiteUsd, gastadoUsd, agotado } = budget.data;
  const texto = valor ?? (limiteUsd === null ? '' : String(limiteUsd));
  const numero = texto.trim() === '' ? null : Number(texto.replace(',', '.'));
  const invalido = numero !== null && (!Number.isFinite(numero) || numero <= 0);
  const porcentaje = limiteUsd === null ? null : Math.min(100, Math.round((gastadoUsd / limiteUsd) * 100));

  return (
    <div className="space-y-3">
      <p className="text-sm text-ink-soft">{t('Tope de gasto del proyecto por mes, en dólares. Cuenta lo facturado por API y el equivalente de lo hecho con suscripción. Al alcanzarlo, sus tareas esperan en la cola; lo que ya está corriendo termina.')}</p>
      <p className={`text-sm ${agotado ? 'font-semibold text-bad' : 'text-ink'}`}>
        {limiteUsd === null
          ? t('Este mes: {gastado} (sin tope).', { gastado: formatCost(gastadoUsd) })
          : agotado
            ? t('Este mes: {gastado} de {limite}. Presupuesto agotado: las tareas del proyecto esperan.', { gastado: formatCost(gastadoUsd), limite: formatCost(limiteUsd) })
            : t('Este mes: {gastado} de {limite} ({porcentaje} %).', { gastado: formatCost(gastadoUsd), limite: formatCost(limiteUsd), porcentaje: porcentaje ?? 0 })}
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!invalido) save.mutate(numero);
        }}
      >
        <label className="text-xs font-semibold text-ink-soft">
          {t('Presupuesto mensual (USD)')}
          <input
            inputMode="decimal"
            value={texto}
            onChange={(e) => setValor(e.target.value)}
            placeholder={t('sin tope')}
            aria-invalid={invalido}
            className="mt-1 block w-40 rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
          />
        </label>
        <button type="submit" disabled={invalido || save.isPending || valor === null} className="rounded-lg border border-amber/60 px-3 py-2 text-sm font-semibold text-amber-soft hover:bg-amber/10 disabled:opacity-50">
          {t('Guardar presupuesto')}
        </button>
      </form>
      {invalido && <p role="alert" className="text-sm text-bad">{t('Escribí un monto mayor que 0, o dejalo vacío para no tener tope.')}</p>}
    </div>
  );
}
