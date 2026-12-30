import { formatDateTime, formatTime, region } from '../../lib/dates';
import { useState } from 'react';
import { useInfiniteQuery, useQuery, type UseInfiniteQueryResult } from '@tanstack/react-query';
import { DIRECT_ROLE, RUN_ESTADOS, splitSuggestions, type BoardCard, type ProjectHistoryItem, type ProjectHistoryPage, type RunEstado } from '@aisd/core';
import { api, type ProjectHistoryFilter } from '../../api/client';
import { useAgents } from '../../api/hooks';
import { buildHash } from '../../app/router';
import { Select } from '../../components/Select';
import { getLocale, msg, plural, t } from '../../i18n';
import { agentColor } from '../../lib/agent-style';
import { formatDuration, formatRelative, runCost, shortId } from '../../lib/format';
import { Markdown } from '../../lib/markdown';
import { COLUMNS, estadoLabel } from '../board/board-model';
import { RunChanges } from '../console/RunChanges';
import { Suggestions } from '../console/Suggestions';
import { groupByDay, runDurationMs } from './project-history-model';

const PAGE = 20;
/** Una respuesta más larga que esto se muestra recortada hasta que se pide verla completa. */
const LONG_ANSWER = 900;
const DAY = 86_400_000;
const LINK = 'text-xs font-semibold text-run hover:underline';

const ESTADO_STYLE: Record<string, string> = {
  ok: 'border-ok/40 bg-ok/10 text-ok',
  fallo: 'border-bad/40 bg-bad/10 text-bad',
  corriendo: 'border-run/40 bg-run/10 text-run',
};

export const HISTORY_RANGES = [
  { id: 'todo', dias: null, label: msg('Todo') },
  { id: '7d', dias: 7, label: msg('7 días') },
  { id: '30d', dias: 30, label: msg('30 días') },
] as const;

type RangeId = (typeof HISTORY_RANGES)[number]['id'];

/** Da el nombre con el que se reconoce una sesión: su título si está vinculada al proyecto, si no el principio de su id. */
function useSessionLabel(projectId: string): (ref: string) => string {
  const sessions = useQuery({ queryKey: ['project-sessions', projectId], queryFn: () => api.projectSessions(projectId) });
  return (ref) => sessions.data?.find((s) => s.sessionRef === ref)?.titulo ?? shortId(ref);
}

/**
 * Las tareas de un proyecto, por estado, cada una plegable con su historial: qué se le pidió a cada agente, en qué
 * sesión y qué respondió. Las archivadas van aparte. Buscar o filtrar pasa a la lista de ejecuciones que coinciden,
 * de cualquier tarea (también las archivadas): busca en el prompt, la respuesta, el error y el título, en la base.
 */
export function TasksPanel({ projectId, onOpenRun }: { projectId: string; onOpenRun: (runId: string) => void }) {
  const agents = useAgents();
  const board = useQuery({ queryKey: ['board'], queryFn: api.board });
  const sessionLabel = useSessionLabel(projectId);
  const [texto, setTexto] = useState('');
  const [estado, setEstado] = useState<RunEstado | ''>('');
  const [agentId, setAgentId] = useState('');
  const [range, setRange] = useState<RangeId>('todo');
  const [compact, setCompact] = useState(false);
  // El «desde» se fija al elegir el rango (no en cada render: si no, la consulta cambiaría de clave cada milisegundo).
  const [desde, setDesde] = useState<number | null>(null);
  const filters = { texto, ...(estado === '' ? {} : { estado }), ...(agentId === '' ? {} : { agentId }), ...(desde === null ? {} : { desde }) };
  const filtered = estado !== '' || agentId !== '' || desde !== null || texto.trim() !== '';
  const cards = board.data?.filter((c) => c.proyecto.id === projectId) ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2.5">
        <label className="flex w-full items-center gap-2 rounded-lg border border-line-strong bg-card px-3 py-1.5 focus-within:border-amber sm:w-80">
          <span className="sr-only">{t('Buscar en el historial')}</span>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--color-ink-mute)" strokeWidth="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.2" />
            <path d="M10.2 10.2L14 14" />
          </svg>
          <input type="search" placeholder={t('Buscar en prompts, respuestas y tareas…')} value={texto} onChange={(e) => setTexto(e.target.value)} className="w-full bg-transparent text-sm outline-none placeholder:text-ink-mute" />
        </label>
        <div className="w-40">
          <Select
            label={t('Estado de la ejecución')}
            value={estado}
            onChange={(value) => setEstado(value as RunEstado | '')}
            className="w-full rounded-lg border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber"
            options={[{ value: '', label: t('Todos los estados') }, ...RUN_ESTADOS.map((e) => ({ value: e, label: estadoLabel(e) }))]}
          />
        </div>
        <div className="w-44">
          <Select
            label={t('Agente')}
            value={agentId}
            onChange={setAgentId}
            className="w-full rounded-lg border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber"
            options={[{ value: '', label: t('Todos los agentes') }, ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.nombre }))]}
          />
        </div>
        <div role="group" aria-label={t('Rango de fechas')} className="flex gap-1">
          {HISTORY_RANGES.map((r) => (
            <button
              key={r.id}
              type="button"
              aria-pressed={range === r.id}
              onClick={() => {
                setRange(r.id);
                setDesde(r.dias === null ? null : Date.now() - r.dias * DAY);
              }}
              className={`rounded-full border px-2.5 py-1 text-[0.6875rem] font-semibold ${range === r.id ? 'border-amber bg-amber/10 text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-overlay'}`}
            >
              {t(r.label)}
            </button>
          ))}
        </div>
        <span className="grow" />
        <button type="button" aria-pressed={compact} onClick={() => setCompact(!compact)} className={`rounded-lg border px-2.5 py-1 text-xs font-semibold ${compact ? 'border-amber/50 text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-overlay'}`}>
          {t('Vista compacta')}
        </button>
      </div>

      {filtered ? (
        <MatchingRuns projectId={projectId} filters={filters} compact={compact} sessionLabel={sessionLabel} onOpenRun={onOpenRun} />
      ) : board.isError ? (
        <p role="alert" className="text-sm text-bad">{board.error.message}</p>
      ) : !board.data ? (
        <p className="text-sm text-ink-mute">{t('Cargando…')}</p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <p className="font-mono text-[0.6875rem] text-ink-mute">{plural(cards.length, '{n} tarea en el tablero', '{n} tareas en el tablero')}</p>
            <span className="grow" />
            <a href={buildHash('tablero', { proyecto: projectId })} className={LINK}>
              {t('Abrir en el tablero →')}
            </a>
          </div>
          {cards.length === 0 && <p className="text-sm text-ink-mute">{t('No hay tareas en el tablero.')}</p>}
          {COLUMNS.map((column) => {
            // Lo último primero: la tarea que se acaba de trabajar es la que se viene a mirar.
            const inColumn = cards.filter((c) => c.estado === column.estado).sort((a, b) => (b.ultimoRun?.startedAt ?? b.updatedAt) - (a.ultimoRun?.startedAt ?? a.updatedAt));
            if (inColumn.length === 0) return null;
            return (
              <section key={column.estado} aria-label={t(column.titulo)}>
                <h3 className="mb-1.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider" style={{ color: column.color }}>
                  {t(column.titulo)} <span className="font-mono font-normal text-ink-mute">{inColumn.length}</span>
                </h3>
                <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
                  {inColumn.map((card) => (
                    <TaskRow
                      key={card.id}
                      projectId={projectId}
                      taskId={card.id}
                      titulo={card.titulo}
                      ultimoRun={card.ultimoRun}
                      agentePrevisto={card.paso?.agentId ?? null}
                      detalle={card.totalPasos > 1 ? t('{n} pasos', { n: card.totalPasos }) : null}
                      cuando={card.updatedAt}
                      compact={compact}
                      sessionLabel={sessionLabel}
                      onOpenRun={onOpenRun}
                    />
                  ))}
                </ul>
              </section>
            );
          })}
          <ArchivedTasks projectId={projectId} compact={compact} sessionLabel={sessionLabel} onOpenRun={onOpenRun} />
        </>
      )}
    </div>
  );
}

function ArchivedTasks({ projectId, compact, sessionLabel, onOpenRun }: { projectId: string; compact: boolean; sessionLabel: (ref: string) => string; onOpenRun: (runId: string) => void }) {
  const [open, setOpen] = useState(false);
  const archived = useQuery({ queryKey: ['archive', 'proyecto', projectId], queryFn: () => api.archive({ projectId, limit: 20, offset: 0 }), enabled: open });
  return (
    <details open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)} className="rounded-xl border border-line bg-panel">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold text-ink-soft hover:text-ink">{t('Archivadas')}</summary>
      <div className="border-t border-line">
        {archived.isLoading && <p className="px-4 py-3 text-sm text-ink-mute">{t('Cargando…')}</p>}
        {archived.isError && <p role="alert" className="px-4 py-3 text-sm text-bad">{archived.error.message}</p>}
        {archived.data?.total === 0 && <p className="px-4 py-3 text-sm text-ink-mute">{t('No hay tareas archivadas.')}</p>}
        <ul className="divide-y divide-line">
          {archived.data?.items.map((item) => (
            <TaskRow key={item.id} projectId={projectId} taskId={item.id} titulo={item.titulo} ultimoRun={item.ultimoRun} agentePrevisto={null} detalle={null} cuando={item.archivadaAt} compact={compact} sessionLabel={sessionLabel} onOpenRun={onOpenRun} />
          ))}
        </ul>
        {archived.data && archived.data.total > archived.data.items.length && (
          <a href={buildHash('archivo', { proyecto: projectId })} className={`${LINK} inline-block px-4 py-3`}>
            {t('Ver las {total} en Archivo →', { total: archived.data.total })}
          </a>
        )}
      </div>
    </details>
  );
}

/** Una tarea plegable. La cabecera dice quién la hizo por última vez y en qué sesión; su historial se pide al abrirla. */
function TaskRow({ projectId, taskId, titulo, ultimoRun, agentePrevisto, detalle, cuando, compact, sessionLabel, onOpenRun }: { projectId: string; taskId: string; titulo: string; ultimoRun: BoardCard['ultimoRun']; agentePrevisto: string | null; detalle: string | null; cuando: number; compact: boolean; sessionLabel: (ref: string) => string; onOpenRun: (runId: string) => void }) {
  const [open, setOpen] = useState(false);
  const agente = ultimoRun?.agentId ?? agentePrevisto;
  const sesion = ultimoRun?.sessionRef ?? null;
  const bodyId = `tarea-${taskId}-cuerpo`;
  return (
    <li>
      <h4>
        <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-left text-sm font-normal hover:bg-overlay/50" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={bodyId}>
          <span aria-hidden="true" className={`inline-block text-xs text-ink-mute transition-transform ${open ? 'rotate-90' : ''}`}>▶</span>
          <span className="min-w-0 flex-1 truncate font-semibold">{titulo}</span>
          {ultimoRun !== null && <span className={`rounded-full border px-2 py-px font-mono text-[0.65625rem] ${ESTADO_STYLE[ultimoRun.estado] ?? 'border-line-strong text-ink-mute'}`}>{estadoLabel(ultimoRun.estado)}</span>}
          {agente !== null ? (
            <span className="font-mono text-[0.6875rem]" style={{ color: agentColor(agente) }}>
              {agente}
              {detalle !== null ? ` · ${detalle}` : ''}
            </span>
          ) : ultimoRun === null ? (
            <span className="text-[0.6875rem] text-amber-soft">{t('sin agente')}</span>
          ) : null}
          {sesion !== null && <span className="max-w-48 truncate font-mono text-[0.6875rem] text-ink-mute" title={sesion}>{t('sesión {nombre}', { nombre: sessionLabel(sesion) })}</span>}
          <span className="font-mono text-[0.6875rem] text-ink-mute">{formatRelative(cuando)}</span>
        </button>
      </h4>
      <div id={bodyId} hidden={!open} className="border-t border-line bg-canvas/40 px-4 py-3">
        {open && <TaskRuns projectId={projectId} taskId={taskId} ultimoRunId={ultimoRun?.id ?? null} compact={compact} sessionLabel={sessionLabel} onOpenRun={onOpenRun} />}
      </div>
    </li>
  );
}

function historyPages(projectId: string, filters: ProjectHistoryFilter, version: string | null = null) {
  return {
    queryKey: ['project-history', projectId, filters, version],
    queryFn: ({ pageParam }: { pageParam: number }) => api.projectHistory(projectId, { ...filters, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last: ProjectHistoryPage, all: ProjectHistoryPage[]) => {
      const seen = all.reduce((n, page) => n + page.items.length, 0);
      return seen < last.total ? seen : undefined;
    },
  };
}

function LoadMore({ pages, vistos, total }: { pages: Pick<UseInfiniteQueryResult, 'hasNextPage' | 'isFetchingNextPage' | 'fetchNextPage'>; vistos: number; total: number }) {
  if (!pages.hasNextPage) return null;
  return (
    <button type="button" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()} className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50">
      {pages.isFetchingNextPage ? t('Cargando…') : t('Cargar más ({vistos} de {total})', { vistos, total })}
    </button>
  );
}

/** El historial de una tarea, de lo más nuevo a lo más viejo. Se vuelve a pedir si la tarea tuvo una ejecución nueva. */
function TaskRuns({ projectId, taskId, ultimoRunId, compact, sessionLabel, onOpenRun }: { projectId: string; taskId: string; ultimoRunId: string | null; compact: boolean; sessionLabel: (ref: string) => string; onOpenRun: (runId: string) => void }) {
  const pages = useInfiniteQuery(historyPages(projectId, { taskId }, ultimoRunId));
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const total = pages.data?.pages[0]?.total ?? 0;
  if (pages.isPending) return <p className="text-sm text-ink-mute">{t('Cargando…')}</p>;
  if (pages.isError) return <p role="alert" className="text-sm text-bad">{t('No se pudo cargar el historial: {mensaje}', { mensaje: pages.error.message })}</p>;
  if (total === 0) return <p className="text-sm text-ink-mute">{t('Esta tarea todavía no se ejecutó.')}</p>;
  return (
    <div className="space-y-3">
      {items.map((item) => (
        <HistoryEntry key={item.run.id} projectId={projectId} item={item} compact={compact} inTask sessionLabel={sessionLabel} onOpenConsole={() => onOpenRun(item.run.id)} />
      ))}
      <LoadMore pages={pages} vistos={items.length} total={total} />
    </div>
  );
}

/** Lo que coincide con la búsqueda o los filtros: ejecuciones de cualquier tarea, agrupadas por día. Pagina de a 20 con `offset`. */
function MatchingRuns({ projectId, filters, compact, sessionLabel, onOpenRun }: { projectId: string; filters: ProjectHistoryFilter; compact: boolean; sessionLabel: (ref: string) => string; onOpenRun: (runId: string) => void }) {
  const pages = useInfiniteQuery({ ...historyPages(projectId, filters), placeholderData: (previous) => previous });
  const items = pages.data?.pages.flatMap((page) => page.items) ?? [];
  const total = pages.data?.pages[0]?.total ?? 0;
  return (
    <>
      <p className="font-mono text-[0.6875rem] text-ink-mute">{plural(total, '{n} ejecución', '{n} ejecuciones')}</p>
      {pages.isError && <p role="alert" className="text-sm text-bad">{t('No se pudo cargar el historial: {mensaje}', { mensaje: pages.error.message })}</p>}
      {pages.isSuccess && total === 0 && <p className="text-sm text-ink-mute">{t('Nada en el historial coincide con esa búsqueda.')}</p>}
      {groupByDay(items).map((group) => (
        <section key={group.key} aria-label={group.label} className="space-y-3">
          <h3 className="sticky top-0 z-10 bg-canvas py-1 text-xs font-bold tracking-wide text-ink-soft uppercase first-letter:uppercase">{group.label}</h3>
          {group.items.map((item) => (
            <HistoryEntry key={item.run.id} projectId={projectId} item={item} compact={compact} sessionLabel={sessionLabel} onOpenConsole={() => onOpenRun(item.run.id)} />
          ))}
        </section>
      ))}
      <LoadMore pages={pages} vistos={items.length} total={total} />
    </>
  );
}

/** Una ejecución. Dentro de su tarea (`inTask`) no repite el título y da la fecha entera: no hay un día que la agrupe. */
function HistoryEntry({ projectId, item, compact, inTask = false, sessionLabel, onOpenConsole }: { projectId: string; item: ProjectHistoryItem; compact: boolean; inTask?: boolean; sessionLabel: (ref: string) => string; onOpenConsole: () => void }) {
  const [full, setFull] = useState(false);
  const { texto: respuesta, sugerencias } = splitSuggestions(item.respuesta?.trim() ?? '');
  const long = respuesta.length > LONG_ANSWER;
  const duration = runDurationMs(item);
  const hora = inTask ? new Date(item.run.startedAt).toLocaleString(getLocale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...region() }) : formatTime(item.run.startedAt);
  const costo = runCost(item.run.costoUsd, item.run.facturacion);
  const rol = item.paso === null ? null : item.paso.rol === DIRECT_ROLE ? t('sin plantilla') : item.paso.rol;

  return (
    <article aria-label={inTask ? t('Ejecución de {agente}', { agente: item.run.agentId }) : item.tarea.titulo} className="space-y-3 rounded-xl border border-line bg-card px-5 py-4">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        {!inTask && <h4 className="min-w-0 text-[0.875rem] font-semibold">{item.tarea.titulo}</h4>}
        <span className={`rounded-full border px-2 py-px font-mono text-[0.65625rem] ${ESTADO_STYLE[item.run.estado] ?? 'border-line-strong text-ink-mute'}`}>{estadoLabel(item.run.estado)}</span>
        {item.tarea.archivada && <span className="rounded-full border border-line-strong px-2 py-px font-mono text-[0.65625rem] text-ink-mute">{t('archivada')}</span>}
        <span className="grow" />
        <span className="font-mono text-[0.6875rem] text-ink-mute" title={[formatDateTime(item.run.startedAt), costo?.title].filter(Boolean).join(' · ')}>
          {hora}
          {duration !== null ? ` · ${formatDuration(duration)}` : ''}
          {costo ? ` · ${costo.texto}` : ''}
        </span>
      </header>
      <p className="font-mono text-[0.6875rem] text-ink-mute">
        <span style={{ color: agentColor(item.run.agentId) }}>{item.run.agentId}</span> · {item.run.modelo}
        {item.run.esfuerzo ? ` · ${item.run.esfuerzo}` : ''}
        {item.paso !== null && item.paso.total > 1 ? ` · ${t('paso {orden} de {total}', { orden: item.paso.orden, total: item.paso.total })}` : ''}
        {rol !== null ? ` · ${rol}` : ''}
        {item.run.sessionRef !== null && (
          <>
            {' · '}
            <a href={buildHash('sesiones', { s: item.run.sessionRef })} className="hover:text-ink hover:underline" title={item.run.sessionRef}>
              {t('sesión {nombre}', { nombre: sessionLabel(item.run.sessionRef) })}
            </a>
          </>
        )}
      </p>

      {compact ? (
        <p className="line-clamp-2 text-sm text-ink-soft">{respuesta !== '' ? respuesta : (item.run.error ?? '—')}</p>
      ) : (
      <div>
        <p className="mb-1.5 text-xs font-semibold text-ink-soft">{t('Respuesta final')}</p>
        {respuesta !== '' ? (
          <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm">
            <div className={long && !full ? 'max-h-56 overflow-hidden [mask-image:linear-gradient(to_bottom,black_70%,transparent)]' : ''}>
              <Markdown texto={respuesta} />
            </div>
            {long && (
              <button type="button" onClick={() => setFull(!full)} className="mt-2 text-xs font-semibold text-amber-soft hover:underline">
                {full ? t('Ver menos') : t('Ver la respuesta completa')}
              </button>
            )}
          </div>
        ) : item.run.error !== null ? (
          <p className="rounded-lg border border-bad/40 bg-bad/10 px-4 py-3 text-sm text-bad">{item.run.error}</p>
        ) : (
          <p className="text-sm text-ink-mute">{item.run.estado === 'corriendo' ? t('Todavía se está ejecutando.') : t('El agente no dejó una respuesta final.')}</p>
        )}
      </div>
      )}

      {!compact && item.tarea.pedirSugerencias && sugerencias.length > 0 && <Suggestions projectId={projectId} agentId={item.run.agentId} modelo={item.run.modelo} sugerencias={sugerencias} />}

      {!compact && item.run.estado !== 'corriendo' && !item.run.compactada && <RunChanges runId={item.run.id} explicarVacio diffAbierto />}

      {!compact && item.prompt !== null && (
        <details className="group rounded-lg border border-line bg-panel">
          <summary className="cursor-pointer px-4 py-2 text-xs font-semibold text-ink-soft select-none hover:text-ink">
            {item.promptExacto ? t('Prompt que recibió el agente') : t('Pedido de la tarea (el prompt exacto no se guardaba antes de la versión 1.16)')}
          </summary>
          <pre className="max-h-80 overflow-auto border-t border-line px-4 py-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink">{item.prompt}</pre>
        </details>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {item.run.compactada && <span className="text-[0.6875rem] text-ink-mute">{t('El detalle del proceso ya se borró por retención.')}</span>}
        <span className="grow" />
        <button type="button" onClick={onOpenConsole} className="text-xs font-semibold text-run hover:underline">
          {t('Ver consola →')}
          <span className="sr-only"> {t('de {titulo}', { titulo: item.tarea.titulo })}</span>
        </button>
      </div>
    </article>
  );
}
