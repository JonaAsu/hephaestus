import { NotFoundError, type AgentAdapter, type Repos } from '@aisd/core';
import { ValidationError } from './errors';

export interface ExecutionTarget {
  cwd: string;
  /** null = sesión nueva. */
  sessionRef: string | null;
  /** Clave de serialización: a lo sumo un run activo por clave. Se resuelve UNA vez, al encolar. */
  claveSerializacion: string;
  origen: 'sesion-elegida' | 'vinculo' | 'componente';
}

export interface TargetTask {
  projectId: string;
  componentIds: readonly string[];
}

export interface TargetStep {
  agentId: string;
  sessionRef?: string | null | undefined;
}

/**
 * Decide DÓNDE se ejecuta un paso, con esta prioridad:
 *   1. la sesión que la persona eligió explícitamente para el paso (su cwd es el de la propia sesión);
 *   2. la sesión vinculada al proyecto para ese agente (binding activo);
 *   3. una sesión nueva en el directorio del componente (el primero que la tarea declara, o el primero del proyecto).
 *
 * Las sesiones de Claude viven a nivel grupo (p. ej. `projects/Interno`), no del repo: por eso cuando hay
 * sesión el cwd manda la sesión, y el prompt es quien lleva las rutas de los componentes.
 */
export async function resolveTarget(
  deps: { repos: Repos; adapter: Pick<AgentAdapter, 'listSessions'> },
  task: TargetTask,
  step: TargetStep,
  /** `vinculo: false` = no usar la sesión vinculada al proyecto (las tareas de un plan llevan su sesión por fase). */
  options: { vinculo?: boolean } = {},
): Promise<ExecutionTarget> {
  const claveSerializacion = `proyecto:${task.projectId}`;

  if (step.sessionRef) {
    const sessions = await deps.adapter.listSessions();
    const found = sessions.find((s) => s.sessionRef === step.sessionRef);
    if (found === undefined) throw new NotFoundError('sesión', step.sessionRef);
    if (found.cwd === '') throw new ValidationError(`La sesión ${step.sessionRef} no informa su directorio.`);
    return { cwd: found.cwd, sessionRef: found.sessionRef, claveSerializacion, origen: 'sesion-elegida' };
  }

  const binding = options.vinculo === false ? null : await deps.repos.bindings.activeFor(step.agentId, task.projectId);
  if (binding !== null) {
    return { cwd: binding.cwd, sessionRef: binding.sessionRef, claveSerializacion, origen: 'vinculo' };
  }

  const components = await deps.repos.components.listByProject(task.projectId);
  const chosen = task.componentIds.map((id) => components.find((c) => c.id === id)).find((c) => c !== undefined) ?? components[0];
  if (chosen === undefined) {
    throw new ValidationError('El proyecto no tiene componentes con directorio y no hay una sesión vinculada ni elegida.');
  }
  return { cwd: chosen.cwd, sessionRef: null, claveSerializacion, origen: 'componente' };
}
