import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardCard } from '@aisd/core';
import { api } from '../../api/client';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { plural, t } from '../../i18n';

/**
 * La copia de trabajo de una tarea aislada: qué archivos cambió y los dos destinos posibles de ese trabajo: llevarlo a
 * la carpeta del proyecto o descartarlo. Mientras la tarea corre o espera en la cola, solo informa.
 */
export function IsolatedPanel({ card }: { card: BoardCard }) {
  const queryClient = useQueryClient();
  const state = useQuery({ queryKey: ['copia', card.id, card.estado], queryFn: () => api.isolatedState(card.id) });
  const [confirming, setConfirming] = useState(false);
  const refresh = (): Promise<unknown> => Promise.all([queryClient.invalidateQueries({ queryKey: ['copia', card.id] }), queryClient.invalidateQueries({ queryKey: ['commit', card.id] })]);
  const apply = useMutation({ mutationFn: () => api.applyIsolated(card.id), onSuccess: refresh });
  const discard = useMutation({ mutationFn: () => api.discardIsolated(card.id), onSuccess: refresh });

  const data = state.data;
  const enMarcha = card.estado === 'encolada' || card.estado === 'ejecutando';
  const archivos = data?.repos.reduce((n, repo) => n + repo.archivos.length, 0) ?? 0;
  const busy = apply.isPending || discard.isPending;
  const error = apply.error ?? discard.error;

  return (
    <section aria-label={t('Copia de trabajo')} className="rounded-lg border border-line bg-card px-3 py-2 text-sm">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Copia de trabajo')}</h3>
      {state.isLoading && <p className="text-ink-mute">{t('Cargando…')}</p>}
      {data?.estado === 'sin-copia' && <p className="text-ink-soft">{t('Tarea aislada: al ejecutarse trabaja en una copia propia del repositorio, sin tocar la carpeta del proyecto.')}</p>}
      {data?.estado === 'aplicada' && <p className="text-ok">{t('Los cambios ya están en la carpeta del proyecto. Si le pedís más cambios, sigue trabajando ahí.')}</p>}
      {data?.estado === 'activa' && (
        <>
          <p className="text-ink-soft">
            {archivos === 0
              ? t('La copia no tiene cambios contra el momento en que se creó.')
              : plural(archivos, 'La copia tiene {n} archivo cambiado que todavía no está en la carpeta del proyecto.', 'La copia tiene {n} archivos cambiados que todavía no están en la carpeta del proyecto.')}
          </p>
          {data.repos.map((repo) => (
            <details key={repo.ruta} className="mt-1">
              <summary className="cursor-pointer break-all font-mono text-xs text-ink-mute">{repo.raiz}</summary>
              <p className="mt-1 break-all font-mono text-[0.6875rem] text-ink-mute">{t('Copia en {ruta}', { ruta: repo.ruta })}</p>
              <ul className="mt-1 space-y-0.5 font-mono text-xs">
                {repo.archivos.map((archivo) => (
                  <li key={archivo.ruta} className="break-all">
                    <span className="mr-2 text-ink-mute">{archivo.estado}</span>
                    {archivo.ruta}
                  </li>
                ))}
              </ul>
            </details>
          ))}
          {enMarcha ? (
            <p className="mt-2 text-xs text-ink-mute">{t('Con la tarea en la cola o ejecutándose no se puede aplicar ni descartar.')}</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" disabled={busy || archivos === 0} onClick={() => apply.mutate()} className="rounded-lg bg-amber px-3 py-1.5 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
                {apply.isPending ? t('Aplicando…') : t('Aplicar al proyecto')}
              </button>
              <button type="button" disabled={busy} onClick={() => setConfirming(true)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-panel disabled:opacity-50">
                {t('Descartar la copia')}
              </button>
            </div>
          )}
        </>
      )}
      {error && <p role="alert" className="mt-2 break-words text-bad">{error.message}</p>}
      {confirming && (
        <ConfirmDialog
          title={t('Descartar la copia de trabajo')}
          message={t('Se borra la copia con todo lo que el agente hizo en ella. La carpeta del proyecto no cambia. No se puede deshacer.')}
          confirmLabel={t('Descartar la copia')}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            discard.mutate();
          }}
        />
      )}
    </section>
  );
}
