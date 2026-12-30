import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardCard } from '@aisd/core';
import { api } from '../../api/client';
import { useAgents } from '../../api/hooks';
import { buildHash } from '../../app/router';
import { plural, t } from '../../i18n';
import { estadoLabel } from './board-model';

const MAX_RIVALES = 3;

/**
 * Competencia entre agentes: antes de ejecutar, arma copias de la tarea para otros agentes (todas aisladas); después,
 * lista a las participantes para comparar y, ya elegida una, descartar las copias de las demás.
 */
export function CompetitionPanel({ card }: { card: BoardCard }) {
  const queryClient = useQueryClient();
  const agents = useAgents();
  const group = useQuery({ queryKey: ['competencia', card.id, card.estado], queryFn: () => api.competition(card.id) });
  const [choosing, setChoosing] = useState(false);
  const [elegidos, setElegidos] = useState<ReadonlySet<string>>(new Set());
  const refresh = (): Promise<unknown> => Promise.all([queryClient.invalidateQueries({ queryKey: ['competencia'] }), queryClient.invalidateQueries({ queryKey: ['board'] }), queryClient.invalidateQueries({ queryKey: ['copia'] })]);
  const start = useMutation({
    mutationFn: () => api.startCompetition(card.id, [...elegidos]),
    onSuccess: async () => {
      setChoosing(false);
      setElegidos(new Set());
      await refresh();
    },
  });
  const grupo = group.data?.grupo ?? null;
  const rivales = grupo?.tareas.filter((task) => task.id !== card.id) ?? [];
  const discard = useMutation({
    mutationFn: async () => {
      for (const rival of rivales) if (rival.estado !== 'encolada' && rival.estado !== 'ejecutando') await api.discardIsolated(rival.id);
    },
    onSettled: refresh,
  });

  if (grupo !== null) {
    const terminada = card.estado === 'revision' || card.estado === 'hecha';
    return (
      <section aria-label={t('Competencia')} className="rounded-lg border border-line bg-card px-3 py-2 text-sm">
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Competencia')}</h3>
        <p className="text-ink-soft">{t('La misma tarea con otros agentes, cada una en su copia de trabajo. Compará los resultados, aplicá la que te sirva y descartá las demás.')}</p>
        <ul className="mt-2 space-y-1">
          {rivales.map((rival) => (
            <li key={rival.id} className="flex flex-wrap items-center gap-2">
              <a href={buildHash('tablero', { tarea: rival.id })} className="min-w-0 break-words font-semibold text-run hover:underline">{rival.titulo}</a>
              <span className="font-mono text-xs text-ink-mute">
                {rival.agentId ?? '—'}
                {rival.modelo === null ? '' : ` · ${rival.modelo}`} · {rival.archivada ? t('archivada') : estadoLabel(rival.estado)}
              </span>
            </li>
          ))}
        </ul>
        {terminada && (
          <button type="button" disabled={discard.isPending} onClick={() => discard.mutate()} className="mt-2 rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-panel disabled:opacity-50">
            {discard.isPending ? t('Descartando…') : t('Me quedo con esta: descartar las copias de las demás')}
          </button>
        )}
        {discard.isSuccess && <p role="status" className="mt-2 text-ok">{t('Copias de las demás descartadas (las que seguían en la cola o ejecutándose quedan como están).')}</p>}
        {discard.isError && <p role="alert" className="mt-2 break-words text-bad">{discard.error.message}</p>}
      </section>
    );
  }

  const puede = (card.estado === 'backlog' || card.estado === 'lista') && card.paso !== null && card.paso !== undefined;
  const otros = (agents.data ?? []).filter((agent) => agent.id !== card.paso?.agentId);
  if (!puede || otros.length === 0) return null;

  return (
    <section aria-label={t('Competencia')} className="text-sm">
      {!choosing ? (
        <button type="button" onClick={() => setChoosing(true)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay">
          {t('Competir con otros agentes…')}
        </button>
      ) : (
        <form
          className="space-y-2 rounded-lg border border-line bg-card px-3 py-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (elegidos.size > 0) start.mutate();
          }}
        >
          <p className="text-ink-soft">{t('Se crea una copia de esta tarea por cada agente elegido. Todas corren aisladas, a la par y sin tocar la carpeta del proyecto; al final aplicás la mejor.')}</p>
          <fieldset className="space-y-1">
            <legend className="text-xs font-semibold text-ink-soft">{plural(MAX_RIVALES, 'Agente rival (hasta {n})', 'Agentes rivales (hasta {n})')}</legend>
            {otros.map((agent) => {
              const checked = elegidos.has(agent.id);
              return (
                <label key={agent.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!checked && elegidos.size >= MAX_RIVALES}
                    onChange={() => setElegidos((current) => {
                      const next = new Set(current);
                      if (checked) next.delete(agent.id);
                      else next.add(agent.id);
                      return next;
                    })}
                  />
                  <span>{agent.nombre}</span>
                  <span className="font-mono text-xs text-ink-mute">{agent.id}</span>
                </label>
              );
            })}
          </fieldset>
          {start.isError && <p role="alert" className="break-words text-bad">{start.error.message}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={elegidos.size === 0 || start.isPending} className="rounded-lg bg-amber px-3 py-1.5 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
              {start.isPending ? t('Creando…') : t('Crear competencia')}
            </button>
            <button type="button" onClick={() => setChoosing(false)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-panel">
              {t('Cancelar')}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
