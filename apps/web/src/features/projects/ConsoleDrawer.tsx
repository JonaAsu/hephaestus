import { navigate } from '../../app/router';
import { Modal } from '../../components/Modal';
import { t } from '../../i18n';
import { RunConsole } from '../console/RunConsole';

/**
 * La consola de un run en un panel lateral, sin salir de Proyectos: se cierra y se sigue donde se estaba (pestaña,
 * filtros y scroll del historial). «Abrir en Ejecuciones» lleva a la pantalla completa.
 */
export function ConsoleDrawer({ runId, onClose }: { runId: string; onClose: () => void }) {
  return (
    <Modal
      title={t('Consola de la ejecución')}
      onClose={onClose}
      variant="drawer"
      widthClass="max-w-5xl"
      footer={
        <button
          type="button"
          onClick={() => {
            onClose();
            navigate('ejecuciones', { run: runId });
          }}
          className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay"
        >
          {t('Abrir en Ejecuciones →')}
        </button>
      }
    >
      <div className="flex h-[calc(100vh-13rem)] min-h-0 flex-col">
        <RunConsole runId={runId} />
      </div>
    </Modal>
  );
}
