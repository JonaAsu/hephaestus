import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { plural, t } from '../../i18n';
import { formatRelative } from '../../lib/format';
import { Markdown } from '../../lib/markdown';

const TAB = 'rounded-md border px-3 py-1.5 text-xs font-semibold';
const SMALL_BTN = 'rounded-md border border-line-strong px-2.5 py-1.5 text-xs text-ink-dim hover:border-amber hover:text-amber disabled:opacity-40';

/** El mapa guardado de un componente: el resumen que viaja en el prompt y el completo que lee el agente. */
export function MapViewerDialog({ projectId, componentId, nombre, onClose }: { projectId: string; componentId: string; nombre: string; onClose: () => void }) {
  const [tab, setTab] = useState<'indice' | 'mapa'>('indice');
  const [copied, setCopied] = useState(false);
  const view = useQuery({ queryKey: ['project-map-view', projectId, componentId], queryFn: () => api.projectMap(projectId, componentId) });
  const data = view.data;

  const download = (): void => {
    if (data === undefined) return;
    const url = URL.createObjectURL(new Blob([data.mapa], { type: 'text/markdown;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `mapa-${nombre.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`;
    link.click();
    URL.revokeObjectURL(url);
  };
  const copyPath = (): void => {
    if (data?.archivo == null) return;
    void navigator.clipboard
      .writeText(data.archivo)
      .then(() => {
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      })
      .catch(() => undefined);
  };

  return (
    <Modal
      title={t('Mapa de {nombre}', { nombre })}
      onClose={onClose}
      widthClass="max-w-4xl"
      footer={
        data === undefined ? undefined : (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className={SMALL_BTN} onClick={download}>
              {t('Descargar .md')}
            </button>
            {data.archivo !== null && (
              <button type="button" className={SMALL_BTN} onClick={copyPath} title={data.archivo}>
                {copied ? t('Ruta copiada') : t('Copiar ruta del archivo')}
              </button>
            )}
          </div>
        )
      }
    >
      {view.isPending && <p className="text-sm text-ink-mute">{t('Cargando…')}</p>}
      {view.isError && <p role="alert" className="text-sm text-bad">{view.error.message}</p>}
      {data !== undefined && (
        <div className="space-y-3">
          <p className="text-xs text-ink-mute">
            {plural(data.archivos, '{n} archivo', '{n} archivos')}
            {data.descritos > 0 && ` · ${plural(data.descritos, '{n} descripto', '{n} descriptos')}`}
            {` · ${formatRelative(data.generadaAt)}`}
            {data.commit !== null && <span className="font-mono"> · {data.commit.slice(0, 8)}</span>}
          </p>
          <div role="tablist" className="flex gap-2">
            <button type="button" role="tab" aria-selected={tab === 'indice'} className={`${TAB} ${tab === 'indice' ? 'border-amber text-amber' : 'border-line-strong text-ink-dim'}`} onClick={() => setTab('indice')}>
              {t('Resumen (lo que recibe el agente)')}
            </button>
            <button type="button" role="tab" aria-selected={tab === 'mapa'} className={`${TAB} ${tab === 'mapa' ? 'border-amber text-amber' : 'border-line-strong text-ink-dim'}`} onClick={() => setTab('mapa')}>
              {t('Mapa completo')}
            </button>
          </div>
          {tab === 'indice' ? (
            <Markdown texto={data.indice} />
          ) : (
            <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-panel p-3 font-mono text-xs">{data.mapa}</pre>
          )}
        </div>
      )}
    </Modal>
  );
}
