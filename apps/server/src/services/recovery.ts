import type { Logger, UnitOfWork } from '@aisd/core';

export interface RecoveryReport {
  runsInterrumpidos: number;
}

/**
 * Al arrancar, todo run que figure `corriendo` es huérfano: el worker vive dentro de este proceso, así
 * que si el server murió, el run murió con él. Se marca `interrumpido` y su tarea pasa a Revisión para
 * que una persona decida. NUNCA se re-despacha solo: el agente pudo haber dejado trabajo a medias.
 *
 * Lo que quedó ENCOLADO no necesita recuperación: la cola vive en la base de datos (no en memoria), así que
 * el worker la retoma sola al arrancar, en el mismo orden FIFO.
 */
export async function recoverOrphanRuns(uow: UnitOfWork, logger: Logger): Promise<RecoveryReport> {
  const orphans = await uow.repos.runs.listByEstado('corriendo');

  for (const run of orphans) {
    await uow.transaction(async (tx) => {
      await tx.runs.finish(run.id, 'interrumpido', { error: 'El servidor se detuvo mientras el run estaba en curso.' });
      // El paso también quedó "corriendo". Sin cerrarlo, la tarea no podría reanudarse jamás: la máquina de
      // estados solo deja volver a `pendiente` desde fallo/cancelado/saltado, y el reintento arranca por ahí.
      if (run.stepId !== null) {
        const steps = await tx.steps.listByTask(run.taskId);
        const step = steps.find((s) => s.id === run.stepId);
        if (step?.estado === 'corriendo') {
          await tx.steps.transition(step.id, 'cancelado');
          // Los pasos que seguían en el pipeline no llegaron a ejecutarse.
          for (const rest of steps.filter((s) => s.orden > step.orden && s.estado === 'pendiente')) await tx.steps.transition(rest.id, 'saltado');
        }
      }
      const task = await tx.tasks.get(run.taskId);
      if (task?.estado === 'ejecutando') await tx.tasks.transition(task.id, 'revision');
    });
    logger.warn({ runId: run.id, taskId: run.taskId }, 'run huérfano marcado como interrumpido');
  }
  return { runsInterrumpidos: orphans.length };
}
