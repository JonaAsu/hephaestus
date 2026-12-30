import { memo, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { splitSuggestions } from '@aisd/core';
import type { RunEvent, RunEventRow } from '@aisd/core';
import { api } from '../../api/client';
import { msg, t, tn } from '../../i18n';
import { formatCost, formatDuration, formatTokens, runCost, shortId } from '../../lib/format';
import { Markdown } from '../../lib/markdown';
import { estadoLabel } from '../board/board-model';
import { RunChanges } from './RunChanges';
import { Suggestions } from './Suggestions';
import { RunSteps } from './RunSteps';
import { useRunStream } from './use-run-stream';

/** El último evento `fin`, buscando desde el final (suele ser el último): sin copiar ni invertir la lista. */
function lastFin(rows: readonly RunEventRow[]): RunEvent | undefined {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const event = rows[i]?.payload as RunEvent | undefined;
    if (event?.tipo === 'fin') return event;
  }
  return undefined;
}

const ESTADO_STYLE: Record<string, string> = {
  corriendo: 'text-run border-run/40 bg-run/10',
  ok: 'text-ok border-ok/40 bg-ok/10',
  fallo: 'text-bad border-bad/40 bg-bad/10',
  cancelado: 'text-amber-soft border-amber/40 bg-amber/10',
  interrumpido: 'text-amber-soft border-amber/40 bg-amber/10',
};

/** Cómo se ve la conexión del stream (los valores internos son los códigos). */
const CONNECTION_LABEL: Record<string, string> = {
  conectando: msg('conectando'),
  'en vivo': msg('en vivo'),
  reconectando: msg('reconectando'),
  cerrado: msg('cerrado'),
  'no-encontrado': msg('no-encontrado'),
};

/** Las filas no cambian una vez recibidas: con `memo`, un evento nuevo dibuja solo su línea y no toda la consola. */
const EventLine = memo(function EventLine({ row }: { row: RunEventRow }) {
  const event = row.payload as RunEvent;
  switch (event.tipo) {
    case 'inicio':
      return (
        <p className="text-ink-mute">
          {tn('sesión {sesion} · modelo {modelo}', {
            sesion: <span className="text-ink-soft">{shortId(event.sessionRef)}</span>,
            modelo: <span className="text-ink-soft">{event.modelo}</span>,
          })}
        </p>
      );
    case 'texto':
      return <p className="whitespace-pre-wrap break-words text-ink">{event.texto}</p>;
    case 'herramienta':
      return (
        <p className="break-all text-run">
          ▸ {event.nombre} <span className="text-ink-soft">{event.detalle}</span>
        </p>
      );
    case 'herramienta_fin':
      return (
        <p className={`break-all pl-4 ${event.ok ? 'text-ink-mute' : 'text-bad'}`}>
          {event.ok ? '✓' : '✗'} {event.resumen ?? (event.ok ? t('ok') : t('falló'))}
        </p>
      );
    case 'uso':
      return (
        <p className="text-ink-mute">
          {t('tokens {entrada} → {salida}', { entrada: event.tokensIn === undefined ? '?' : formatTokens(event.tokensIn), salida: event.tokensOut === undefined ? '?' : formatTokens(event.tokensOut) })}
          {(event.cacheLectura ?? 0) + (event.cacheEscritura ?? 0) > 0 &&
            ` (${t('caché: {leidos} leídos, {escritos} escritos', { leidos: formatTokens(event.cacheLectura ?? 0), escritos: formatTokens(event.cacheEscritura ?? 0) })})`}
          {event.contexto !== undefined && ` · ${t('contexto {n}', { n: formatTokens(event.contexto) })}`} · {formatCost(event.costoUsd)}
        </p>
      );
    case 'fin':
      return (
        <p className={`mt-2 rounded-lg border px-3 py-2 ${event.ok ? 'border-ok/40 text-ok' : 'border-bad/40 text-bad'}`}>
          {event.ok ? t('Terminó correctamente.') : t('Terminó con error: {error}', { error: event.error ?? t('sin detalle') })}
        </p>
      );
    case 'permiso':
      return (
        <p className="break-all text-amber-soft">
          {tn('? Pide permiso: {herramienta} {detalle}', {
            herramienta: event.solicitud.tool,
            detalle: <span className="text-ink-soft">{event.solicitud.detalle}</span>,
          })}
        </p>
      );
    case 'permiso_resuelto':
      return (
        <p className={event.decision === 'permitido' ? 'text-ok' : 'text-amber-soft'}>
          {event.decision === 'permitido' ? t('✓ Permiso concedido') : event.decision === 'denegado' ? t('✗ Permiso denegado') : t('⏱ El permiso venció')}
          {event.motivo ? <span className="text-ink-soft"> — {event.motivo}</span> : null}
        </p>
      );
  }
});

export function RunConsole({ runId }: { runId: string | null }) {
  const stream = useRunStream(runId);
  const endRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // null = automático: con el run terminado y respuesta a mano se abre "Respuesta"; si no, la consola.
  const [vistaElegida, setVistaElegida] = useState<'consola' | 'respuesta' | null>(null);
  useEffect(() => setVistaElegida(null), [runId]);
  const cancel = useMutation({ mutationFn: () => api.cancelRun(runId!) });
  const taskId = stream.run?.taskId;
  // La tarea da el título y, en un pipeline, el "paso k/n".
  const task = useQuery({
    queryKey: ['task', taskId],
    queryFn: () => api.task(taskId!),
    enabled: taskId !== undefined,
    // Mientras corre un paso, el estado de los demás se mantiene al día (el siguiente paso aparece solo al arrancar).
    refetchInterval: (query) => (query.state.data?.runs.some((r) => r.estado === 'corriendo') ? 2000 : false),
  });

  // Autoscroll solo si la persona ya estaba mirando el final (no le robamos el scroll si está leyendo arriba).
  useEffect(() => {
    const scroller = scrollerRef.current;
    if (scroller === null) return;
    const nearBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
    if (nearBottom) endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [stream.events.length]);

  if (runId === null) {
    return (
      <section aria-label={t('Consola')} className="flex h-full items-center justify-center rounded-xl border border-line bg-panel p-8 text-ink-mute">
        {t('Despachá una tarea o elegí una de la lista para ver su consola.')}
      </section>
    );
  }

  const run = stream.run;
  // La respuesta final del agente: el run persistido la trae redactada; mientras tanto sirve el evento `fin`.
  const finEvent = lastFin(stream.events);
  const respuesta = run?.resumen ?? (finEvent?.tipo === 'fin' ? (finEvent.resumen ?? null) : null);
  const terminado = run !== null && run.estado !== 'corriendo';
  const separada = splitSuggestions(respuesta ?? '');
  const vista = vistaElegida ?? (terminado && respuesta !== null ? 'respuesta' : 'consola');
  const tabClass = (active: boolean) =>
    `rounded-lg px-3 py-1 text-xs font-semibold ${active ? 'bg-overlay text-ink' : 'text-ink-mute hover:text-ink-soft'} disabled:opacity-40 disabled:hover:text-ink-mute`;

  return (
    <section aria-label={t('Consola')} className="flex h-full min-h-0 flex-col gap-3 rounded-xl border border-line bg-panel p-4">
      {task.data !== undefined && <p className="truncate text-lg font-bold" title={task.data.titulo}>{task.data.titulo}</p>}
      <header className="flex flex-wrap items-center gap-2 text-sm">
        <h2 className="text-base font-bold">{t('Consola')}</h2>
        <div role="tablist" aria-label={t('Vista')} className="flex gap-0.5 rounded-lg border border-line p-0.5">
          <button type="button" role="tab" aria-selected={vista === 'consola'} onClick={() => setVistaElegida('consola')} className={tabClass(vista === 'consola')}>
            {t('Proceso')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={vista === 'respuesta'}
            disabled={respuesta === null}
            title={respuesta === null ? t('Todavía no hay respuesta final') : undefined}
            onClick={() => setVistaElegida('respuesta')}
            className={tabClass(vista === 'respuesta')}
          >
            {t('Respuesta')}
          </button>
        </div>
        <span className="font-mono text-xs text-ink-mute">{shortId(runId)}</span>
        {run && (
          <span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${ESTADO_STYLE[run.estado] ?? ''}`}>{estadoLabel(run.estado)}</span>
        )}
        {run && task.data && task.data.pasos.length > 1 && run.stepId != null && (
          <span className="rounded-full border border-line-strong px-2 py-0.5 font-mono text-xs text-ink-soft">
            {t('paso {orden}/{total}', { orden: task.data.pasos.find((s) => s.id === run.stepId)?.orden ?? '?', total: task.data.pasos.length })} · {task.data.pasos.find((s) => s.id === run.stepId)?.rol}
          </span>
        )}
        {run && <span className="font-mono text-xs text-ink-soft">{run.agentId} · {run.modelo}{run.esfuerzo ? ` · ${run.esfuerzo}` : ''}</span>}
        {run?.costoUsd != null && (
          <span className="font-mono text-xs text-run" title={runCost(run.costoUsd, run.facturacion)?.title}>
            {runCost(run.costoUsd, run.facturacion)?.texto}
          </span>
        )}
        {run?.endedAt != null && <span className="font-mono text-xs text-ink-mute">{formatDuration(run.endedAt - run.startedAt)}</span>}
        <span className="flex-grow" />
        <span className="text-xs text-ink-mute" role="status">{t(CONNECTION_LABEL[stream.connection] ?? stream.connection)}</span>
        {run?.estado === 'corriendo' && (
          <button
            type="button"
            onClick={() => cancel.mutate()}
            disabled={cancel.isPending}
            className="rounded-lg border border-bad/50 px-3 py-1 text-xs font-semibold text-bad hover:bg-bad/10 disabled:opacity-50"
          >
            {t('Cancelar')}
          </button>
        )}
      </header>
      {run && task.data && task.data.pasos.length > 1 && <RunSteps pasos={task.data.pasos} runs={task.data.runs} runId={run.id} />}
      {run?.compactadaAt != null && (
        <p role="note" className="rounded-lg border border-line bg-card px-3 py-2 text-xs text-ink-soft">
          {t('La retención ya borró el detalle del proceso de esta ejecución (eventos y diff). El prompt y la respuesta final se conservan: están en «Respuesta» y en el historial del proyecto.')}
        </p>
      )}

      {vista === 'respuesta' && respuesta !== null ? (
        <div role="tabpanel" aria-label={t('Respuesta del agente')} className="min-h-24 flex-1 overflow-y-auto rounded-lg border border-line bg-panel p-5">
          <div className="space-y-4">
            <Markdown texto={separada.texto} />
            {run && task.data?.pedirSugerencias === true && separada.sugerencias.length > 0 && <Suggestions projectId={task.data.projectId} agentId={run.agentId} modelo={run.modelo} sugerencias={separada.sugerencias} />}
          </div>
        </div>
      ) : (
        <div ref={scrollerRef} className="min-h-24 flex-1 space-y-1 overflow-y-auto rounded-lg border border-line bg-panel p-4 font-mono text-[0.78125rem] leading-relaxed">
          {stream.events.map((row) => (
            <EventLine key={row.seq} row={row} />
          ))}
          {run?.estado === 'corriendo' && <p className="animate-pulse text-run">▍</p>}
          {stream.connection === 'no-encontrado' && <p className="text-bad">{t('Run no encontrado.')}</p>}
          <div ref={endRef} />
        </div>
      )}
      {run?.error && <p className="text-xs text-bad">{run.error}</p>}
      {/* Un diff largo se recorre con su propia barra: la consola tiene el alto justo y lo que sobra quedaría sin verse. */}
      {run && run.estado !== 'corriendo' && <RunChanges runId={run.id} className="max-h-[65%] shrink-0 overflow-y-auto" />}
    </section>
  );
}
