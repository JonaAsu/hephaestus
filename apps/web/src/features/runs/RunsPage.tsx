import { useQueryClient } from '@tanstack/react-query';
import { buildHash, navigate } from '../../app/router';
import { SidePanelToggle } from '../../components/SidePanelToggle';
import { usePanelCollapsed } from '../../lib/panel-state';
import { t } from '../../i18n';
import { RunConsole } from '../console/RunConsole';
import { DispatchForm } from '../dispatch/DispatchForm';
import { QueuePanel } from '../queue/QueuePanel';
import { TaskList } from '../tasks/TaskList';

/**
 * Consola de ejecución. El run activo se toma del hash (`#/ejecuciones?run=…`) para poder enlazarlo desde el tablero.
 * Mobile-first: en el celular se ve la lista (cola, despacho, tareas) o la consola del run elegido, a pantalla completa;
 * desde `lg`, las dos columnas.
 */
export function RunsPage({ runId }: { runId: string | null }) {
  const queryClient = useQueryClient();
  const select = (id: string): void => navigate('ejecuciones', { run: id });
  const [collapsed, toggle] = usePanelCollapsed('aisd.ejecuciones.panelPlegado');

  return (
    <div className={`grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)] gap-4 p-3 sm:p-4 ${collapsed ? 'lg:grid-cols-[1.75rem_minmax(0,1fr)]' : 'lg:grid-cols-[min(26rem,42%)_minmax(0,1fr)]'}`}>
      <h1 className="sr-only">{t('Ejecuciones')}</h1>
      {collapsed && <SidePanelToggle collapsed label={t('Mostrar el panel lateral')} onToggle={toggle} className="hidden lg:grid" />}
      <div className={`min-h-0 space-y-4 overflow-y-auto ${runId === null ? '' : 'hidden'} ${collapsed ? 'lg:hidden' : 'lg:block'}`}>
        <div className="hidden justify-end lg:flex">
          <SidePanelToggle collapsed={false} label={t('Ocultar el panel lateral')} onToggle={toggle} className="grid" />
        </div>
        <QueuePanel onSelectRun={select} selectedRunId={runId} />
        <details className="rounded-xl border border-line bg-panel">
          <summary className="cursor-pointer px-4 py-3 text-base font-bold select-none">{t('Despachar tarea')}</summary>
          <div className="border-t border-line p-4">
            <DispatchForm
              embebido
              onStarted={(id) => {
                select(id);
                void queryClient.invalidateQueries({ queryKey: ['tasks'] });
                void queryClient.invalidateQueries({ queryKey: ['board'] });
              }}
            />
          </div>
        </details>
        <TaskList onSelectRun={select} selectedRunId={runId} />
      </div>
      <div className={`min-h-0 flex-col gap-2 ${runId === null ? 'hidden lg:flex' : 'flex'}`}>
        {runId !== null && (
          <a href={buildHash('ejecuciones')} className="text-xs font-semibold text-ink-soft hover:text-ink lg:hidden">
            {t('← Ejecuciones')}
          </a>
        )}
        <div className="min-h-0 flex-1">
          <RunConsole runId={runId} />
        </div>
      </div>
    </div>
  );
}
