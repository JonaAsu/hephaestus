import { useQuery } from '@tanstack/react-query';
import type { Task } from '@aisd/core';
import { api } from '../../api/client';
import { t } from '../../i18n';
import { formatRelative } from '../../lib/format';
import { estadoLabel } from '../board/board-model';

const ESTADO_STYLE: Record<string, string> = {
  ejecutando: 'text-run border-run/40',
  hecha: 'text-ok border-ok/40',
  fallida: 'text-bad border-bad/40',
  revision: 'text-amber-soft border-amber/40',
};

export function TaskList({ onSelectRun, selectedRunId = null }: { onSelectRun: (runId: string) => void; selectedRunId?: string | null }) {
  // La tarea del run que se está viendo: también cuando se llega por un enlace y no por un click en esta lista.
  const selected = useQuery({ queryKey: ['run', selectedRunId], queryFn: () => api.run(selectedRunId!), enabled: selectedRunId !== null });
  const selectedTaskId = selectedRunId === null ? null : (selected.data?.taskId ?? null);
  const tasks = useQuery({
    queryKey: ['tasks'],
    queryFn: api.tasks,
    // Mientras haya algo en marcha, el estado de la lista se refresca solo.
    refetchInterval: (query) => (query.state.data?.some((t) => t.estado === 'ejecutando') ? 2000 : false),
  });

  async function open(task: Task): Promise<void> {
    const detail = await api.task(task.id);
    const last = detail.runs.at(-1);
    if (last) onSelectRun(last.id);
  }

  const items = [...(tasks.data ?? [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, 30);

  return (
    <section aria-label={t('Tareas recientes')} className="rounded-xl border border-line bg-panel p-4">
      <h2 className="mb-2 text-base font-bold">{t('Tareas recientes')}</h2>
      {tasks.isError && <p className="text-sm text-bad">{t('No se pudieron cargar las tareas.')}</p>}
      {items.length === 0 && !tasks.isError && <p className="text-sm text-ink-mute">{t('Todavía no hay tareas.')}</p>}
      <ul className="space-y-1">
        {items.map((task) => (
          <li key={task.id}>
            <button
              type="button"
              onClick={() => void open(task)}
              aria-current={task.id === selectedTaskId ? 'true' : undefined}
              className={`flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm ${task.id === selectedTaskId ? 'bg-overlay font-semibold text-ink' : 'hover:bg-overlay'}`}
            >
              <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold ${ESTADO_STYLE[task.estado] ?? 'text-ink-soft border-line-strong'}`}>
                {estadoLabel(task.estado)}
              </span>
              <span className="min-w-0 flex-1 truncate">{task.titulo}</span>
              <span className="shrink-0 text-xs text-ink-mute">{formatRelative(task.createdAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
