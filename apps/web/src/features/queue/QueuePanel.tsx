import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { agentColor, tint } from '../../lib/agent-style';
import { shortId } from '../../lib/format';
import { PAUSE_LABEL, budgetPercent, canRunAsFork, reasonText } from './queue-model';

/** Estado de la cola: qué corre, qué espera y POR QUÉ espera (para que nunca haya una tarea "trabada" sin explicación). */
export function QueuePanel({ onSelectRun, selectedRunId = null }: { onSelectRun: (runId: string) => void; selectedRunId?: string | null }) {
  const queryClient = useQueryClient();
  const queue = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 3000 });
  const refresh = () => Promise.all([queryClient.invalidateQueries({ queryKey: ['queue'] }), queryClient.invalidateQueries({ queryKey: ['board'] })]);

  const toggle = useMutation({
    mutationFn: (pause: boolean) => (pause ? api.pauseQueue() : api.resumeQueue()),
    onSuccess: refresh,
  });
  const fork = useMutation({ mutationFn: (taskId: string) => api.setFork(taskId, true), onSuccess: refresh });

  const status = queue.data;
  const percent = status ? budgetPercent(status) : null;

  return (
    <section aria-label={t('Cola')} className="space-y-3 rounded-xl border border-line bg-panel p-4">
      <header className="flex flex-wrap items-center gap-2">
        <h2 className="text-base font-bold">{t('Cola')}</h2>
        {status && (
          <span className="font-mono text-xs text-ink-mute">
            {t('{activos}/{max} en ejecución', { activos: status.activos.length, max: status.paralelismo })}
          </span>
        )}
        <span className="flex-grow" />
        {status && (
          <button
            type="button"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(!status.pausada)}
            className="rounded-lg border border-line-strong px-3 py-1 text-xs font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50"
          >
            {status.pausada ? t('Reanudar cola') : t('Pausar cola')}
          </button>
        )}
      </header>

      {queue.isError && <p role="alert" className="text-sm text-bad">{t('No se pudo cargar la cola.')}</p>}
      {fork.isError && <p role="alert" className="text-sm text-bad">{fork.error.message}</p>}

      {status?.motivoPausa && (
        <p role="status" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber-soft">
          {t(PAUSE_LABEL[status.motivoPausa])}
        </p>
      )}

      {status && percent !== null && (
        <div aria-label={t('Tiempo de ejecución de hoy')}>
          <div className="mb-1 flex justify-between font-mono text-[0.6875rem] text-ink-mute">
            <span>{t('hoy')}</span>
            <span>
              {status.usoDiarioMin} / {status.presupuestoDiarioMin} {t('min')}
            </span>
          </div>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="h-1.5 overflow-hidden rounded-full bg-overlay">
            <div className={`h-full ${percent >= 100 ? 'bg-bad' : percent >= 80 ? 'bg-amber' : 'bg-run'}`} style={{ width: `${percent}%` }} />
          </div>
        </div>
      )}

      {status && (
        <>
          <div>
            <h3 className="mb-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-run">{t('En ejecución')}</h3>
            {status.activos.length === 0 && <p className="text-sm text-ink-mute">{t('Nada en ejecución.')}</p>}
            <ul className="space-y-1.5">
              {status.activos.map((run) => (
                <li key={run.runId}>
                  <button
                    type="button"
                    onClick={() => onSelectRun(run.runId)}
                    aria-current={run.runId === selectedRunId ? 'true' : undefined}
                    className={`flex w-full flex-col gap-0.5 rounded-lg border bg-raised px-3 py-2 text-left hover:bg-overlay ${run.runId === selectedRunId ? 'border-amber' : 'border-run/40'}`}
                  >
                    <span className="text-[0.8125rem] font-semibold">{run.titulo}</span>
                    <span className="flex items-center gap-2 font-mono text-[0.6875rem] text-ink-mute">
                      <span className="rounded border px-1 py-px font-semibold" style={tint(agentColor(run.agentId))}>
                        {run.agentId}
                      </span>
                      {run.proyecto.nombre}
                      {run.sessionRef && <span>· {shortId(run.sessionRef)}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className="mb-1.5 text-[0.6875rem] font-semibold uppercase tracking-wider text-amber-soft">
              {t('Esperando')} <span className="font-mono normal-case text-ink-mute">{status.esperando.length}</span>
            </h3>
            {status.esperando.length === 0 && <p className="text-sm text-ink-mute">{t('No hay tareas esperando.')}</p>}
            <ol className="space-y-1.5">
              {status.esperando.map((entry) => (
                <li key={entry.taskId} className="rounded-lg border border-line bg-card px-3 py-2">
                  <p className="flex items-baseline gap-2 text-[0.8125rem] font-semibold">
                    <span className="font-mono text-[0.6875rem] text-amber-soft">#{entry.posicion}</span>
                    <span className="min-w-0 flex-1 truncate">{entry.titulo}</span>
                    <span className="shrink-0 font-mono text-[0.6875rem] font-normal text-ink-mute">{entry.proyecto.nombre}</span>
                  </p>
                  <p className="mt-1 text-xs leading-snug text-ink-soft">{reasonText(entry, status)}</p>
                  {canRunAsFork(entry.razon) && (
                    <button
                      type="button"
                      disabled={fork.isPending}
                      onClick={() => fork.mutate(entry.taskId)}
                      className="mt-2 rounded-lg border border-amber px-2.5 py-1 text-xs font-semibold text-amber-soft hover:bg-amber/10 disabled:opacity-50"
                      aria-label={t('Ejecutar en una copia: {titulo}', { titulo: entry.titulo })}
                    >
                      {t('Ejecutar en una copia (fork)')}
                    </button>
                  )}
                </li>
              ))}
            </ol>
          </div>
        </>
      )}
    </section>
  );
}
