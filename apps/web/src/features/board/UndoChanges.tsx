import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardCard } from '@aisd/core';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { plural, t } from '../../i18n';

/**
 * «Deshacer los cambios» de una tarea que ya terminó: muestra qué archivos volverían a como estaban y lo pide
 * confirmar. Solo aparece si hay algo para deshacer en la carpeta del proyecto.
 */
export function UndoChanges({ card }: { card: BoardCard }) {
  const queryClient = useQueryClient();
  const preview = useQuery({ queryKey: ['deshacer', card.id, card.estado], queryFn: () => api.undoPreview(card.id) });
  const [open, setOpen] = useState(false);
  const undo = useMutation({
    mutationFn: () => api.undoTask(card.id),
    onSuccess: () => Promise.all(['deshacer', 'review', 'commit'].map((key) => queryClient.invalidateQueries({ queryKey: [key, card.id] }))),
  });

  if (undo.isSuccess) return <span role="status" className="self-center text-sm text-ok">{t('Cambios deshechos: los archivos volvieron a como estaban.')}</span>;
  if (preview.data?.disponible !== true) return null;
  const total = preview.data.repos.reduce((n, repo) => n + repo.archivos.length, 0);

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay">
        {t('Deshacer los cambios…')}
      </button>
      {open && (
        <Modal title={t('Deshacer los cambios de la tarea')} onClose={() => setOpen(false)} widthClass="max-w-lg" closeOnOutsideClick={false}>
          <p className="text-sm leading-relaxed text-ink-soft">
            {plural(total, 'Vuelve {n} archivo a como estaba antes de la tarea.', 'Vuelve {n} archivos a como estaban antes de la tarea.')}{' '}
            {t('Si alguno cambió después, no se toca nada y te aviso. Los commits que ya hayas hecho en una rama quedan como están.')}
          </p>
          {preview.data.repos.map((repo) => (
            <div key={repo.raiz} className="mt-3">
              <p className="break-all font-mono text-xs text-ink-mute">{repo.raiz}</p>
              <ul className="mt-1 max-h-40 space-y-0.5 overflow-y-auto font-mono text-xs">
                {repo.archivos.map((ruta) => (
                  <li key={ruta} className="break-all">{ruta}</li>
                ))}
              </ul>
            </div>
          ))}
          {undo.isError && <p role="alert" className="mt-3 break-words text-sm text-bad">{undo.error.message}</p>}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" data-autofocus onClick={() => setOpen(false)} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay">
              {t('Cancelar')}
            </button>
            <button type="button" disabled={undo.isPending} onClick={() => undo.mutate(undefined, { onSuccess: () => setOpen(false) })} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
              {undo.isPending ? t('Deshaciendo…') : t('Deshacer los cambios')}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
