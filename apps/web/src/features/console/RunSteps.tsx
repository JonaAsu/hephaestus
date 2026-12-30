import type { Run, TaskStep } from '@aisd/core';
import { navigate } from '../../app/router';
import { t } from '../../i18n';

/** Símbolo del estado de un paso (su run más reciente si lo hay; si no, el del paso). */
function marca(estado: string): string {
  switch (estado) {
    case 'ok':
      return '✓';
    case 'fallo':
      return '✗';
    case 'corriendo':
      return '▸';
    case 'cancelado':
    case 'interrumpido':
      return '■';
    default:
      return '·'; // pendiente, saltado…
  }
}

const COLOR: Record<string, string> = { ok: 'text-ok', fallo: 'text-bad', corriendo: 'text-run', cancelado: 'text-amber-soft', interrumpido: 'text-amber-soft' };

/**
 * Los pasos de la tarea a la que pertenece el run que se está mirando. Cada uno lleva a la consola (y a la respuesta)
 * de SU run: sin esto, un pipeline solo dejaba ver el último paso. Un paso que se reintentó muestra su run más reciente;
 * uno que todavía no corrió no se puede abrir.
 */
export function RunSteps({ pasos, runs, runId }: { pasos: readonly TaskStep[]; runs: readonly Run[]; runId: string }) {
  const ordered = [...pasos].sort((a, b) => a.orden - b.orden);
  const latest = (stepId: string): Run | undefined => runs.filter((r) => r.stepId === stepId).sort((a, b) => b.startedAt - a.startedAt)[0];

  return (
    <nav aria-label={t('Pasos de la tarea')} className="flex flex-wrap items-center gap-1.5">
      <span className="text-xs font-semibold text-ink-mute">{t('Pasos')}</span>
      {ordered.map((paso) => {
        const run = latest(paso.id);
        const estado = run?.estado ?? paso.estado;
        const current = run?.id === runId;
        return (
          <button
            key={paso.id}
            type="button"
            disabled={run === undefined}
            aria-current={current ? 'step' : undefined}
            aria-label={t('Paso {orden}: {rol} ({agente}), {estado}', { orden: paso.orden, rol: paso.rol, agente: paso.agentId, estado })}
            title={run === undefined ? t('Este paso todavía no corrió') : `${paso.agentId} · ${paso.modelo}`}
            onClick={() => run !== undefined && navigate('ejecuciones', { run: run.id })}
            className={`flex max-w-full items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:opacity-40 ${current ? 'border-amber bg-amber/10 text-amber-soft' : 'border-line-strong text-ink-soft hover:border-amber hover:text-ink'}`}
          >
            <span className={COLOR[estado] ?? 'text-ink-mute'} aria-hidden="true">{marca(estado)}</span>
            <span className="font-mono">{paso.orden}</span>
            <span className="truncate">{paso.rol}</span>
            <span className="hidden truncate font-mono font-normal text-ink-mute sm:inline">{paso.agentId}</span>
          </button>
        );
      })}
    </nav>
  );
}
