import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DIRECT_ROLE, type TaskSuggestion } from '@aisd/core';
import { api } from '../../api/client';
import { t } from '../../i18n';

/**
 * Los pasos siguientes que propuso el agente. Nada se crea solo: el texto lo escribió un modelo y pudo leer cualquier
 * cosa del repo. La tarea va al backlog del proyecto, con el mismo agente y modelo, sin ejecutarse.
 */
export function Suggestions({ projectId, agentId, modelo, sugerencias }: { projectId: string; agentId: string; modelo: string; sugerencias: readonly TaskSuggestion[] }) {
  const queryClient = useQueryClient();
  const board = useQuery({ queryKey: ['board'], queryFn: api.board });
  const existing = new Set(board.data?.filter((c) => c.proyecto.id === projectId).map((c) => c.titulo));
  const pendientes = sugerencias.filter((s) => !existing.has(s.titulo));
  const create = useMutation({
    mutationFn: async (items: readonly TaskSuggestion[]) => {
      for (const item of items) {
        await api.createTask({ projectId, titulo: item.titulo, descripcion: item.descripcion, paso: { agentId, rol: DIRECT_ROLE, modelo } });
      }
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['board'] }),
  });

  return (
    <section aria-label={t('Pasos siguientes sugeridos')} className="space-y-2 rounded-lg border border-line bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Pasos siguientes sugeridos')}</h3>
        <span className="grow" />
        {pendientes.length > 1 && (
          <button type="button" disabled={create.isPending || board.isPending} onClick={() => create.mutate(pendientes)} className="rounded-md border border-line-strong px-2.5 py-1 text-xs font-semibold text-ink-soft hover:border-amber hover:text-amber disabled:opacity-40">
            {t('Crear todas en el backlog')}
          </button>
        )}
      </div>
      <ul className="space-y-1.5">
        {sugerencias.map((item) => (
          <li key={item.titulo} className="flex flex-wrap items-start gap-2 rounded-md border border-line bg-panel px-3 py-2">
            <div className="min-w-0 flex-1 basis-60">
              <p className="font-semibold">{item.titulo}</p>
              {item.descripcion !== '' && <p className="mt-0.5 text-xs text-ink-soft">{item.descripcion}</p>}
            </div>
            {existing.has(item.titulo) ? (
              <span className="shrink-0 text-xs text-ok">{t('Ya está en el tablero')}</span>
            ) : (
              <button type="button" disabled={create.isPending || board.isPending} onClick={() => create.mutate([item])} aria-label={t('Crear en el backlog: {titulo}', { titulo: item.titulo })} className="shrink-0 rounded-md border border-line-strong px-2.5 py-1 text-xs font-semibold text-ink-soft hover:border-amber hover:text-amber disabled:opacity-40">
                {t('Crear en el backlog')}
              </button>
            )}
          </li>
        ))}
      </ul>
      {create.isError && <p role="alert" className="text-xs text-bad">{create.error.message}</p>}
    </section>
  );
}
