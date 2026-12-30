import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardCard } from '@aisd/core';
import { api } from '../../api/client';
import { t } from '../../i18n';

const MAX_BYTES = 10 * 1024 * 1024;

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** El archivo en base64, por trozos (un `String.fromCharCode` con todo el archivo desborda la pila). */
export async function toBase64(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * Adjuntos de la tarea: capturas, documentos o logs que el agente puede abrir. Cada paso recibe sus rutas en el
 * prompt. Mientras la tarea está en la cola o ejecutándose no se cambian (el agente ya recibió la lista).
 */
export function AttachmentsPanel({ card }: { card: BoardCard }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const list = useQuery({ queryKey: ['adjuntos', card.id], queryFn: () => api.attachments(card.id) });
  const [aviso, setAviso] = useState<string | null>(null);
  const done = (): Promise<void> => queryClient.invalidateQueries({ queryKey: ['adjuntos', card.id] });
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        if (file.size > MAX_BYTES) throw new Error(t('«{nombre}» supera los 10 MB.', { nombre: file.name }));
        await api.addAttachment(card.id, file.name, await toBase64(file));
      }
    },
    onMutate: () => setAviso(null),
    onError: (error) => setAviso(error.message),
    onSettled: done,
  });
  const remove = useMutation({ mutationFn: (nombre: string) => api.removeAttachment(card.id, nombre), onError: (error) => setAviso(error.message), onSettled: done });
  const bloqueada = card.estado === 'encolada' || card.estado === 'ejecutando';
  const items = list.data ?? [];

  return (
    <section aria-label={t('Adjuntos')}>
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Adjuntos')}</h3>
      {items.length === 0 ? (
        <p className="text-sm text-ink-mute">{t('Sin adjuntos. Sumá capturas, un documento o un log: el agente recibe su ruta y los abre si le sirven.')}</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-card">
          {items.map((item) => (
            <li key={item.nombre} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <a href={api.attachmentUrl(card.id, item.nombre)} download={item.nombre} className="min-w-0 flex-1 break-all font-mono text-xs text-run hover:underline">
                {item.nombre}
              </a>
              <span className="font-mono text-xs text-ink-mute">{formatBytes(item.bytes)}</span>
              {!bloqueada && (
                <button type="button" disabled={remove.isPending} onClick={() => remove.mutate(item.nombre)} aria-label={t('Quitar {nombre}', { nombre: item.nombre })} className="text-xs text-ink-mute underline hover:text-bad">
                  {t('Quitar')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!bloqueada && (
        <div className="mt-2">
          <input
            ref={input}
            type="file"
            multiple
            className="sr-only"
            aria-label={t('Adjuntar archivos')}
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              if (files.length > 0) upload.mutate(files);
            }}
          />
          <button type="button" disabled={upload.isPending} onClick={() => input.current?.click()} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50">
            {upload.isPending ? t('Subiendo…') : t('Adjuntar archivos…')}
          </button>
        </div>
      )}
      {aviso !== null && <p role="alert" className="mt-2 break-words text-sm text-bad">{aviso}</p>}
    </section>
  );
}
