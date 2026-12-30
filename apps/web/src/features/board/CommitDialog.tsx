import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardCard, CommitPreview } from '@aisd/core';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { shortId, shortPath } from '../../lib/format';
import { t } from '../../i18n';

/** Lo editable de cada repositorio: arranca con lo que propone el servidor (los patrones de Configuración → Git). */
interface Draft {
  rama: string;
  mensaje: string;
  /** Rutas destildadas (por defecto entran todas). */
  fuera: Set<string>;
}

const field = 'w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber';

/**
 * Guardar el trabajo de una tarea en una rama: por repositorio, la rama, el mensaje y los archivos, todo editable
 * antes de confirmar. Con `aprobar`, al terminar bien la tarea pasa además a Hecha.
 */
export function CommitDialog({ card, aprobar, onClose, onDone }: { card: BoardCard; aprobar: boolean; onClose: () => void; onDone: () => void }) {
  const queryClient = useQueryClient();
  const preview = useQuery({ queryKey: ['commit', card.id], queryFn: () => api.commitPreview(card.id) });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  useEffect(() => {
    if (preview.data === undefined) return;
    setDrafts(Object.fromEntries(preview.data.repos.map((r) => [r.raiz, { rama: r.rama, mensaje: r.mensaje, fuera: new Set<string>() }])));
  }, [preview.data]);

  const repos = preview.data?.repos ?? [];
  const elegidos = repos.filter((r) => drafts[r.raiz] !== undefined && r.archivos.some((a) => !drafts[r.raiz]!.fuera.has(a.ruta)));
  const completo =
    elegidos.length > 0 && elegidos.every((r) => drafts[r.raiz]!.rama.trim() !== '' && drafts[r.raiz]!.mensaje.trim() !== '' && r.autor !== null && !ramaOcupada(r, drafts[r.raiz]!));

  const commit = useMutation({
    mutationFn: () =>
      api.commitTask(card.id, {
        repos: elegidos.map((r) => {
          const d = drafts[r.raiz]!;
          return { raiz: r.raiz, rama: d.rama.trim(), mensaje: d.mensaje.trim(), rutas: r.archivos.filter((a) => !d.fuera.has(a.ruta)).map((a) => a.ruta) };
        }),
        ...(aprobar ? { aprobar: true } : {}),
      }),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['board'] }), queryClient.invalidateQueries({ queryKey: ['task', card.id] }), queryClient.invalidateQueries({ queryKey: ['commit', card.id] })]);
      onDone();
    },
  });

  const update = (raiz: string, patch: Partial<Draft>) => setDrafts((all) => ({ ...all, [raiz]: { ...all[raiz]!, ...patch } }));
  const toggle = (raiz: string, ruta: string) => {
    const fuera = new Set(drafts[raiz]!.fuera);
    if (fuera.has(ruta)) fuera.delete(ruta);
    else fuera.add(ruta);
    update(raiz, { fuera });
  };

  return (
    <Modal
      title={aprobar ? t('Aprobar y commitear en una rama') : t('Commit en una rama')}
      onClose={onClose}
      closeOnOutsideClick={false}
      widthClass="max-w-2xl"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          {commit.isError && <p role="alert" className="mr-auto text-sm text-bad">{commit.error.message}</p>}
          <button type="button" onClick={onClose} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold hover:bg-overlay">
            {t('Cancelar')}
          </button>
          <button type="button" disabled={!completo || commit.isPending} onClick={() => commit.mutate()} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
            {commit.isPending ? t('Commiteando…') : aprobar ? t('Commitear y aprobar') : t('Commitear')}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <p className="text-sm text-ink-soft">
          {t('Un commit por repositorio con los archivos que cambió la tarea, sin checkout: tu carpeta, tu índice y lo que tengas sin commitear en otros archivos no se tocan. Si editaste a mano alguno de estos archivos, tu versión entra. No hace push.')}
        </p>
        {preview.isLoading && <p className="text-sm text-ink-mute">{t('Cargando…')}</p>}
        {preview.isError && <p role="alert" className="text-sm text-bad">{preview.error.message}</p>}
        {preview.isSuccess && repos.length === 0 && <p className="text-sm text-ink-mute">{t('Esta tarea no cambió archivos en ningún repositorio: no hay nada que commitear.')}</p>}

        {repos.map((repo) => {
          const d = drafts[repo.raiz];
          if (d === undefined) return null;
          const incluidos = repo.archivos.filter((a) => !d.fuera.has(a.ruta)).length;
          return <RepoForm key={repo.raiz} repo={repo} draft={d} incluidos={incluidos} onChange={(patch) => update(repo.raiz, patch)} onToggle={(ruta) => toggle(repo.raiz, ruta)} />;
        })}

        {(preview.data?.commits.length ?? 0) > 0 && (
          <section aria-label={t('Commits anteriores')} className="text-xs text-ink-mute">
            <h3 className="mb-1 font-semibold uppercase tracking-wider">{t('Commits anteriores de esta tarea')}</h3>
            <ul className="space-y-0.5 font-mono">
              {preview.data!.commits.map((c) => (
                <li key={c.id} className="break-all">
                  {shortId(c.commit)} · {c.rama} · {shortPath(c.raiz)}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
}

/** La rama propuesta ya existe y no es de esta tarea (otro nombre lo resuelve; el servidor igual lo rechaza). */
const ramaOcupada = (repo: CommitPreview['repos'][number], draft: Draft): boolean => repo.ramaExiste && !repo.ramaDeLaTarea && draft.rama.trim() === repo.rama;

function RepoForm({ repo, draft, incluidos, onChange, onToggle }: { repo: CommitPreview['repos'][number]; draft: Draft; incluidos: number; onChange: (patch: Partial<Draft>) => void; onToggle: (ruta: string) => void }) {
  const id = `commit-${repo.raiz.replace(/[^a-zA-Z0-9]/g, '-')}`;
  const ocupada = ramaOcupada(repo, draft);
  return (
    <section aria-label={repo.raiz} className="min-w-0 space-y-3 rounded-lg border border-line bg-card p-3">
      <h3 className="break-all font-mono text-xs text-ink-soft" title={repo.raiz}>
        {shortPath(repo.raiz)}
      </h3>
      <div>
        <label htmlFor={`${id}-rama`} className="mb-1 block text-xs font-semibold text-ink-soft">
          {t('Rama')}
        </label>
        <input id={`${id}-rama`} value={draft.rama} onChange={(e) => onChange({ rama: e.target.value })} className={`${field} font-mono`} spellCheck={false} />
        {repo.ramaDeLaTarea && draft.rama.trim() === repo.rama && <p className="mt-1 text-xs text-ink-mute">{t('Ya tiene commits de esta tarea: el nuevo se suma encima.')}</p>}
        {ocupada && <p className="mt-1 text-xs text-bad">{t('Esa rama ya existe y no es de esta tarea: elegí otro nombre.')}</p>}
      </div>
      <div>
        <label htmlFor={`${id}-mensaje`} className="mb-1 block text-xs font-semibold text-ink-soft">
          {t('Mensaje')}
        </label>
        <textarea id={`${id}-mensaje`} rows={5} value={draft.mensaje} onChange={(e) => onChange({ mensaje: e.target.value })} className={`${field} font-mono text-xs`} />
      </div>
      <p className="text-xs">
        {repo.autor === null ? (
          <span className="text-bad">{t('git no tiene nombre o email en este repositorio: configuralos o elegí un autor en Configuración → Integraciones → Git.')}</span>
        ) : (
          <span className="text-ink-mute">{t('Autor: {autor}', { autor: repo.autor })}</span>
        )}
      </p>
      <fieldset>
        <legend className="mb-1 text-xs font-semibold text-ink-soft">{t('Archivos ({incluidos} de {total})', { incluidos, total: repo.archivos.length })}</legend>
        <ul className="max-h-48 space-y-1 overflow-y-auto">
          {repo.archivos.map((archivo) => (
            <li key={archivo.ruta}>
              <label className="flex items-start gap-2 font-mono text-xs">
                <input type="checkbox" checked={!draft.fuera.has(archivo.ruta)} onChange={() => onToggle(archivo.ruta)} className="mt-0.5 accent-amber" />
                <span className="text-run">{archivo.estado}</span>
                <span className="min-w-0 break-all text-ink">{archivo.ruta}</span>
              </label>
            </li>
          ))}
        </ul>
        {incluidos === 0 && <p className="mt-1 text-xs text-ink-mute">{t('Sin archivos elegidos: este repositorio no se commitea.')}</p>}
      </fieldset>
    </section>
  );
}

