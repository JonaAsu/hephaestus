import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DIRECT_ROLE, type BoardCard } from '@aisd/core';
import { api } from '../../api/client';
import { useSettings } from '../../api/hooks';
import { DiffView } from '../../components/DiffView';
import { Toggle } from '../../components/Toggle';
import { CommitDialog } from './CommitDialog';
import { formatRelative } from '../../lib/format';
import { parseUnifiedDiff } from '../../lib/diff';
import { plural, t } from '../../i18n';

/** El mismo tope que aplica el servidor al comentario. */
const MAX_COMMENT = 20_000;

/**
 * Revisión de una tarea en Revisión: los diffs de cada run que cambió archivos, y dos salidas: aprobarla (pasa a
 * Hecha) o pedir cambios (un paso más, sobre la misma sesión del agente, con el comentario como pedido).
 */
export function TaskReview({ card, onApprove, onRequested }: { card: BoardCard; onApprove: () => void; onRequested: () => void }) {
  const queryClient = useQueryClient();
  const review = useQuery({ queryKey: ['review', card.id], queryFn: () => api.taskReview(card.id) });
  const [comentario, setComentario] = useState('');
  // «Recordarlo para este proyecto»: la corrección queda como lección y los agentes la reciben en las próximas tareas.
  const [recordar, setRecordar] = useState(false);
  const [avisoLeccion, setAvisoLeccion] = useState<string | null>(null);
  // Commits en rama (Configuración → Integraciones → Git): '' apagado, 'manual' con botón, 'al-aprobar' al aprobar.
  const settings = useSettings();
  const modoGit = settings.data?.valores.gitCommit ?? '';
  const [commitDialog, setCommitDialog] = useState<null | { aprobar: boolean }>(null);
  const pedir = useMutation({
    mutationFn: () => api.requestChanges(card.id, comentario, recordar),
    onSuccess: async (task) => {
      setComentario('');
      setRecordar(false);
      // Los cambios ya están pedidos; si la lección no se pudo guardar, se dice por qué y el detalle queda abierto.
      if (task.avisoLeccion !== undefined) {
        setAvisoLeccion(task.avisoLeccion);
        await Promise.all(['board', 'task', 'review'].map((key) => queryClient.invalidateQueries({ queryKey: key === 'board' ? ['board'] : [key, card.id] })));
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['lessons', card.proyecto.id] });
      await Promise.all(['board', 'task', 'review'].map((key) => queryClient.invalidateQueries({ queryKey: key === 'board' ? ['board'] : [key, card.id] })));
      onRequested();
    },
  });
  // Pasos que no llegaron a terminar (la tarea vino a Revisión por una falla o una cancelación): corren antes del pedido.
  const sinTerminar = card.pasos.filter((s) => s.estado !== 'ok' && s.estado !== 'pendiente').length;
  const runs = review.data?.runs ?? [];

  return (
    <section aria-label={t('Revisión de cambios')} className="space-y-3 rounded-lg border border-amber/40 bg-amber/5 p-3">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-soft">{t('Revisión de cambios')}</h3>
      {review.isLoading && <p className="text-sm text-ink-mute">{t('Cargando…')}</p>}
      {review.isError && <p role="alert" className="text-sm text-bad">{review.error.message}</p>}
      {review.isSuccess && runs.length === 0 && <p className="text-sm text-ink-mute">{t('Ningún run de esta ejecución cambió archivos.')}</p>}

      <ol className="space-y-4">
        {runs.map(({ run, paso, diff, truncado, cambios }) => {
          const archivos = cambios.repos.reduce((sum, repo) => sum + repo.archivos.length, 0);
          const files = diff === null ? [] : parseUnifiedDiff(diff);
          const agregadas = files.reduce((sum, f) => sum + f.added, 0);
          const quitadas = files.reduce((sum, f) => sum + f.removed, 0);
          return (
            <li key={run.id} className="min-w-0 space-y-2">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <span className="font-semibold">
                  {paso.instrucciones !== null
                    ? t('Paso {n} · cambios pedidos', { n: paso.orden })
                    : t('Paso {n} · {rol}', { n: paso.orden, rol: paso.rol === DIRECT_ROLE ? t('sin plantilla') : paso.rol })}
                </span>
                <span className="font-mono text-xs text-ink-soft">
                  {run.agentId} · {run.modelo}
                </span>
                <span className="text-xs text-ink-mute">{formatRelative(run.startedAt)}</span>
                <span className="font-mono text-xs">
                  {plural(archivos, '{n} archivo', '{n} archivos')}
                  {files.length > 0 && (
                    <>
                      {' · '}
                      <span className="text-ok">+{agregadas}</span> <span className="text-bad">−{quitadas}</span>
                    </>
                  )}
                </span>
              </p>
              {paso.instrucciones !== null && <p className="whitespace-pre-wrap break-words border-l-2 border-amber/50 pl-2 text-sm text-ink-soft">{paso.instrucciones}</p>}
              {run.resumen !== null && run.resumen.trim() !== '' && (
                <details className="text-sm">
                  <summary className="cursor-pointer text-xs font-semibold text-run">{t('Respuesta del agente')}</summary>
                  <p className="mt-1 max-h-60 overflow-y-auto whitespace-pre-wrap break-words text-ink-soft">{run.resumen}</p>
                </details>
              )}
              {diff === null ? <p className="text-xs text-ink-mute">{t('El diff de este run ya no está en disco.')}</p> : <DiffView diff={diff} />}
              {truncado && cambios.rutaDiff !== null && <p className="text-xs text-ink-mute">{t('Diff recortado: el completo está en {ruta}', { ruta: cambios.rutaDiff })}</p>}
            </li>
          );
        })}
      </ol>

      <form
        className="space-y-2 border-t border-amber/30 pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (comentario.trim() !== '') pedir.mutate();
        }}
      >
        <label htmlFor={`cambios-${card.id}`} className="block text-xs font-semibold text-ink-soft">
          {t('Qué cambiar')}
        </label>
        <textarea
          id={`cambios-${card.id}`}
          rows={3}
          maxLength={MAX_COMMENT}
          value={comentario}
          onChange={(e) => setComentario(e.target.value)}
          placeholder={t('Por ejemplo: el botón tiene que decir «Guardar», y faltan los tests del caso vacío.')}
          className="w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
        />
        <p className="text-xs text-ink-mute">
          {t('El agente del último paso lo recibe en su misma sesión, con lo que hizo hasta ahora; al terminar vuelve a Revisión.')}
          {sinTerminar > 0 && ` ${plural(sinTerminar, 'Antes se ejecuta el paso que quedó sin terminar.', 'Antes se ejecutan los {n} pasos que quedaron sin terminar.')}`}
        </p>
        <label className="flex items-start gap-3 text-sm">
          <Toggle size="sm" className="mt-0.5" label={t('Recordarlo para este proyecto')} checked={recordar} onChange={setRecordar} />
          <span>
            {t('Recordarlo para este proyecto')}
            <span className="block text-xs text-ink-mute">{t('Lo guarda como lección: los agentes lo reciben en las próximas tareas del proyecto, para no repetirlo.')}</span>
          </span>
        </label>
        {avisoLeccion !== null && <p role="status" className="text-sm text-amber-soft">{t('Los cambios se pidieron, pero la lección no se guardó: {motivo}', { motivo: avisoLeccion })}</p>}
        {pedir.isError && <p role="alert" className="text-sm text-bad">{pedir.error.message}</p>}
        <div className="flex flex-wrap gap-2">
          {modoGit === 'al-aprobar' ? (
            <>
              <button type="button" onClick={() => setCommitDialog({ aprobar: true })} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft">
                {t('Aprobar y commitear…')}
              </button>
              <button type="button" onClick={onApprove} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-overlay">
                {t('Aprobar sin commit')}
              </button>
            </>
          ) : (
            <button type="button" onClick={onApprove} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft">
              {t('Aprobar y marcar como hecha')}
            </button>
          )}
          {modoGit === 'manual' && (
            <button type="button" onClick={() => setCommitDialog({ aprobar: false })} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-overlay">
              {t('Commit en rama…')}
            </button>
          )}
          <button
            type="submit"
            disabled={comentario.trim() === '' || pedir.isPending}
            className="rounded-lg border border-amber/60 px-4 py-2 text-sm font-semibold text-amber-soft hover:bg-amber/10 disabled:opacity-50"
          >
            {pedir.isPending ? t('Encolando…') : t('Pedir cambios')}
          </button>
        </div>
      </form>
      {commitDialog !== null && (
        <CommitDialog
          card={card}
          aprobar={commitDialog.aprobar}
          onClose={() => setCommitDialog(null)}
          onDone={() => {
            setCommitDialog(null);
            // Aprobada, la tarea sale de Revisión: se cierra el detalle como con cualquier cambio de estado.
            if (commitDialog.aprobar) onRequested();
          }}
        />
      )}
    </section>
  );
}
