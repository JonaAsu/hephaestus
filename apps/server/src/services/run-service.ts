import { NotFoundError, isFlagSafe, sessionKeyOf, type AgentAdapter, type Settings, type UnitOfWork, type WaitReason } from '@aisd/core';
import type { ActiveRuns } from './active-runs';
import type { AdapterEntry } from './adapters';
import { ConflictError, ValidationError } from './errors';
import type { RunExecutor } from './executor';
import { DIRECT_ROLE } from './prompt';
import { resolveTarget } from './targets';
import type { Worker } from './worker';

export { ConflictError, ValidationError };
export type { AdapterEntry };

export interface DirectDispatchInput {
  projectId: string;
  agentId: string;
  prompt: string;
  modelo: string;
  esfuerzo?: string;
  /** Sesión existente a continuar. Omitida = sesión nueva. */
  sessionRef?: string;
  /** Con `sessionRef`: continuar en una copia en vez de en la original. */
  fork?: boolean;
  /** Componente cuyo directorio se usa para una sesión nueva; por defecto el primero del proyecto. */
  componentId?: string;
  budgetUsd?: number;
  titulo?: string;
}

/** Por qué un despacho directo no puede arrancar ya, dicho para una persona. */
export function describeWait(razon: WaitReason, settings: Settings): string {
  switch (razon) {
    case 'proyecto-ocupado':
      return 'Ya hay un run activo, o tareas esperando su turno, en este proyecto. Esperá a que termine o cancelalo.';
    case 'sesion-ocupada':
      return 'Otro run del dashboard está usando esa sesión.';
    case 'sesion-terminal':
      return 'Esa sesión está abierta en una terminal o en el editor: despachar ahí intercalaría turnos. Usá "ejecutar en una copia" (fork) o cerrala.';
    case 'capacidad':
      return `Se alcanzó el máximo de ${settings.paralelismo} runs en paralelo. Esperá a que termine alguno.`;
    case 'pausada':
      return 'La cola está pausada.';
    case 'presupuesto-diario':
      return 'Se agotó el tiempo de ejecución diario configurado.';
    case 'presupuesto-proyecto':
      return 'El proyecto ya gastó su presupuesto de este mes: subilo o quitalo en Proyectos → Resumen.';
    case 'relacion':
      return 'Espera a una tarea relacionada anterior (las relacionadas corren de a una y en su orden).';
    case 'programada':
      return 'Está programada para más adelante: arranca al llegar su hora.';
  }
}

export interface RunServiceDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  worker: Worker;
  executor: RunExecutor;
  active: ActiveRuns;
}

/**
 * Despacho directo ("despacho rápido"): ejecuta YA una tarea suelta, pero pasando por el mismo motor que la
 * cola, así que respeta exactamente los mismos candados (proyecto, sesión), el FIFO y el paralelismo.
 * Si no puede arrancar ahora, se rechaza con el motivo y no deja ninguna tarea a medias.
 */
export class RunService {
  constructor(private readonly deps: RunServiceDeps) {}

  /** Resuelve cuando terminan todos los runs lanzados. */
  async drain(): Promise<void> {
    await this.deps.executor.drain();
  }

  activeRunIds(): string[] {
    return this.deps.active.list().map((run) => run.runId);
  }

  async startDirect(input: DirectDispatchInput): Promise<{ taskId: string; runId: string }> {
    const { uow, adapters, worker, active } = this.deps;
    const entry = adapters.get(input.agentId);
    if (entry === undefined) throw new NotFoundError('agente', input.agentId);
    this.validateInput(input, entry.adapter);

    const project = await uow.repos.projects.get(input.projectId);
    if (project === null) throw new NotFoundError('proyecto', input.projectId);

    // Todo el bloque decide y lanza bajo el mismo candado que usa el worker: nadie puede colarse en el medio.
    return worker.launchGate.run(async () => {
      const task0 = { projectId: project.id, componentIds: input.componentId === undefined ? [] : [input.componentId] };
      const target = await resolveTarget({ repos: uow.repos, adapter: entry.adapter }, task0, {
        agentId: input.agentId,
        sessionRef: input.sessionRef ?? null,
      });
      if (input.componentId !== undefined) {
        const components = await uow.repos.components.listByProject(project.id);
        if (!components.some((c) => c.id === input.componentId)) {
          throw new ValidationError(`El componente ${input.componentId} no pertenece al proyecto.`);
        }
      }

      const fork = input.fork === true && target.sessionRef !== null;
      const { decision, settings } = await worker.evaluateCandidate({
        taskId: '(despacho directo)',
        projectId: project.id,
        sessionKey: fork ? null : sessionKeyOf(input.agentId, target.sessionRef),
      });
      if (decision.accion === 'esperar') throw new ConflictError(describeWait(decision.razon, settings));

      const task = await uow.transaction(async (tx) => {
        const created = await tx.tasks.create({
          projectId: project.id,
          titulo: input.titulo ?? firstLine(input.prompt),
          descripcion: input.prompt,
          usarMapa: settings.mapaProyecto,
          pedirSugerencias: settings.sugerenciasTarea,
          ...(input.componentId === undefined ? {} : { componentIds: [input.componentId] }),
        });
        await tx.steps.replaceForTask(created.id, [
          {
            agentId: input.agentId,
            rol: DIRECT_ROLE,
            modelo: input.modelo,
            ...(input.esfuerzo === undefined ? {} : { esfuerzo: input.esfuerzo }),
            ...(input.budgetUsd === undefined ? {} : { budgetUsd: input.budgetUsd }),
            ...(input.sessionRef === undefined ? {} : { sessionRef: input.sessionRef }),
            ...(fork ? { fork: true } : {}),
          },
        ]);
        await tx.tasks.transition(created.id, 'lista');
        return tx.tasks.transition(created.id, 'encolada');
      });

      await worker.launchById(task.id);
      const run = active.findByTask(task.id);
      if (run === undefined) throw new Error('El run se lanzó pero no quedó registrado como activo.');
      return { taskId: task.id, runId: run.runId };
    });
  }

  async cancel(runId: string, motivo = 'cancelado por el usuario'): Promise<void> {
    if (await this.deps.executor.cancel(runId, motivo)) return;
    const run = await this.deps.uow.repos.runs.get(runId);
    if (run === null) throw new NotFoundError('run', runId);
    throw new ConflictError(`El run ${runId} no está activo (estado: ${run.estado}).`);
  }

  private validateInput(input: DirectDispatchInput, adapter: AgentAdapter): void {
    if (input.prompt.trim() === '') throw new ValidationError('El prompt no puede estar vacío.');
    if (input.modelo.trim() === '') throw new ValidationError('Falta el modelo.');
    for (const [label, value] of [['El modelo', input.modelo], ['El esfuerzo', input.esfuerzo], ['La sesión', input.sessionRef]] as const) {
      if (value !== undefined && !isFlagSafe(value)) throw new ValidationError(`${label} no puede empezar con "-", tener espacios ni superar los 200 caracteres.`);
    }
    if (input.esfuerzo !== undefined) {
      const niveles = adapter.capabilities.esfuerzos;
      if (niveles.length === 0) throw new ValidationError(`El agente "${adapter.id}" no permite elegir el esfuerzo por run.`);
      if (!niveles.includes(input.esfuerzo)) {
        throw new ValidationError(`Esfuerzo "${input.esfuerzo}" inválido para "${adapter.id}" (válidos: ${niveles.join(', ')}).`);
      }
    }
    if (input.budgetUsd !== undefined && !(input.budgetUsd > 0)) throw new ValidationError('El presupuesto debe ser mayor que 0.');
    if (input.budgetUsd !== undefined && !adapter.capabilities.reporteCosto) {
      throw new ValidationError(`El agente "${adapter.id}" no informa costos: no se puede imponer un presupuesto en USD.`);
    }
    if (input.fork === true && !adapter.capabilities.fork) {
      throw new ValidationError(`El agente "${adapter.id}" no soporta ejecutar en una copia de la sesión (fork).`);
    }
  }
}

function firstLine(text: string): string {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}
