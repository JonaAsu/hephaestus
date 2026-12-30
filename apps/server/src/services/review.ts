import { NotFoundError, type TaskReview, type UnitOfWork } from '@aisd/core';
import { isFinishedCurrentRun } from './execution-runs';
import type { RunArtifacts } from './run-artifacts';

/**
 * Lo que se revisa de una tarea: cada run de la ejecución actual que cambió archivos, con su diff. Son los diffs
 * exactos de cada run (medidos con el candado del proyecto tomado), no un diff acumulado contra el árbol de hoy:
 * entre un paso y otro pudieron correr otras tareas del proyecto o tocar archivos la persona.
 * Los runs de antes de «Empezar de nuevo» (sin paso) quedan afuera: eran otra ejecución.
 */
export async function taskReview(deps: { uow: UnitOfWork; artifacts?: RunArtifacts }, taskId: string, maxLineas: number): Promise<TaskReview> {
  const { uow, artifacts } = deps;
  if ((await uow.repos.tasks.get(taskId)) === null) throw new NotFoundError('tarea', taskId);
  if (artifacts === undefined) return { runs: [] };
  const [runs, steps] = await Promise.all([uow.repos.runs.listByTask(taskId), uow.repos.steps.listByTask(taskId)]);
  const stepById = new Map(steps.map((s) => [s.id, s]));

  const review: TaskReview = { runs: [] };
  for (const run of runs) {
    const step = run.stepId === null ? undefined : stepById.get(run.stepId);
    if (step === undefined || !isFinishedCurrentRun(run)) continue;
    const cambios = await artifacts.load(run.id);
    if (cambios === null || cambios.repos.length === 0) continue;
    const head = await artifacts.diffHead(run.id, maxLineas);
    review.runs.push({
      run: { id: run.id, estado: run.estado, agentId: run.agentId, modelo: run.modelo, startedAt: run.startedAt, endedAt: run.endedAt, resumen: run.resumen },
      paso: { orden: step.orden, rol: step.rol, instrucciones: step.instrucciones },
      cambios,
      diff: head?.texto ?? null,
      truncado: head?.truncado ?? false,
    });
  }
  return review;
}
