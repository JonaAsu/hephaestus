import type { Run } from '@aisd/core';

/**
 * Un run de la EJECUCIÓN ACTUAL de una tarea que ya terminó, en cualquier estado. Una sola definición para decidir si
 * la tarea va a Revisión (executor), qué se revisa (review) y qué se commitea (task-commit):
 * - sin paso = de antes de «Empezar de nuevo», que desvincula los runs viejos: era otra ejecución;
 * - `corriendo` = todavía puede escribir;
 * - cancelado, fallido o interrumpido SÍ cuentan: lo que dejaron en disco sigue ahí aunque el reintento no toque nada.
 */
export function isFinishedCurrentRun(run: Pick<Run, 'stepId' | 'estado'>): boolean {
  return run.stepId !== null && run.estado !== 'corriendo';
}
