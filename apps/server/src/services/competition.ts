import { NotFoundError, isVerification, resolveConnection, type CompetitionGroup, type Logger, type NewStep, type Task, type TaskStep, type UnitOfWork } from '@aisd/core';
import type { AdapterEntry } from './adapters';
import { ConflictError, ValidationError } from './errors';
import type { TaskService } from './task-service';

const STORE_KEY = 'interno.competencias';
export const MAX_RIVALES = 3;

type Store = Record<string, { taskIds: string[]; createdAt: number }>;

const stepInput = (step: TaskStep, over: Partial<NewStep> = {}): NewStep => ({
  tipo: step.tipo,
  agentId: step.agentId,
  rol: step.rol,
  modelo: step.modelo,
  ...(step.esfuerzo === null ? {} : { esfuerzo: step.esfuerzo }),
  ...(step.budgetUsd === null ? {} : { budgetUsd: step.budgetUsd }),
  ...(step.permisos === null ? {} : { permisos: step.permisos }),
  ...over,
});

/**
 * Competencia entre agentes: la misma tarea, copiada una vez por agente rival, todas AISLADAS (cada una en su copia de
 * trabajo, así corren a la par sin pisarse). La persona compara los resultados, aplica la que le sirve y descarta las
 * demás. Acá solo se crean las tareas y se recuerda el grupo (un ajuste interno): ejecutar, revisar, aplicar y
 * descartar son los de cualquier tarea aislada.
 */
export class CompetitionService {
  constructor(private readonly deps: { uow: UnitOfWork; adapters: ReadonlyMap<string, AdapterEntry>; taskService: TaskService; logger: Logger; newId: () => string; now?: () => number }) {}

  private async load(): Promise<Store> {
    const raw = await this.deps.uow.repos.settings.get(STORE_KEY);
    if (raw === null) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Store) : {};
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'no se pudieron leer las competencias');
      return {};
    }
  }

  private async requireTask(taskId: string): Promise<Task> {
    const task = await this.deps.uow.repos.tasks.get(taskId);
    if (task === null) throw new NotFoundError('tarea', taskId);
    return task;
  }

  /** El grupo de la tarea (ella incluida), con el agente y el estado de cada participante; null si no compite. */
  async groupOf(taskId: string): Promise<CompetitionGroup | null> {
    await this.requireTask(taskId);
    const entry = Object.entries(await this.load()).find(([, group]) => group.taskIds.includes(taskId));
    if (entry === undefined) return null;
    const { repos } = this.deps.uow;
    const tareas: CompetitionGroup['tareas'] = [];
    for (const id of entry[1].taskIds) {
      const task = await repos.tasks.get(id);
      if (task === null) continue;
      const first = (await repos.steps.listByTask(id)).find((s) => !isVerification(s));
      tareas.push({ id, titulo: task.titulo, estado: task.estado, archivada: task.archivadaAt !== null, agentId: first?.agentId ?? null, modelo: first?.modelo ?? null });
    }
    return tareas.length < 2 ? null : { id: entry[0], tareas };
  }

  /**
   * Arma la competencia a partir de una tarea todavía sin ejecutar: la tarea queda aislada y se crea una copia por
   * rival, igual en todo salvo el agente (y su modelo) de los pasos que hacía el agente original.
   */
  async start(taskId: string, rivales: ReadonlyArray<{ agentId: string; modelo?: string }>): Promise<CompetitionGroup> {
    const { repos } = this.deps.uow;
    const task = await this.requireTask(taskId);
    if (task.archivadaAt !== null || (task.estado !== 'backlog' && task.estado !== 'lista')) throw new ConflictError('Solo se arma una competencia con una tarea en Backlog o Lista, antes de ejecutarla.');
    if ((await this.groupOf(taskId)) !== null) throw new ConflictError('Esta tarea ya está en una competencia.');
    const steps = await repos.steps.listByTask(taskId);
    const original = steps.find((s) => !isVerification(s));
    if (original === undefined) throw new ValidationError('La tarea no tiene un paso con agente: editala para elegir uno.');
    if (rivales.length === 0 || rivales.length > MAX_RIVALES) throw new ValidationError(`Elegí entre 1 y ${MAX_RIVALES} agentes rivales.`);
    if (new Set(rivales.map((r) => r.agentId)).size !== rivales.length) throw new ValidationError('Hay un agente rival repetido.');

    // Todo se valida antes de crear nada.
    const plan = rivales.map((rival) => {
      const entry = this.deps.adapters.get(rival.agentId);
      if (entry === undefined) throw new ValidationError(`El agente "${rival.agentId}" no existe.`);
      if (rival.agentId === original.agentId) throw new ValidationError(`«${rival.agentId}» ya es el agente de la tarea: elegí otros para competir.`);
      const modelo = rival.modelo?.trim() || entry.config.modeloDefault || resolveConnection(entry.config).modelos[0];
      if (modelo === undefined) throw new ValidationError(`El agente "${rival.agentId}" no tiene un modelo configurado.`);
      const modos = entry.adapter.capabilities.modosPermiso ?? [];
      const esfuerzo = entry.config.esfuerzoDefault;
      // Los pasos del agente original pasan al rival (con su modelo y lo que admite); los de otros agentes quedan igual.
      const pasos = steps.map((step) =>
        step.agentId !== original.agentId || isVerification(step)
          ? stepInput(step)
          : (() => {
              const { esfuerzo: _e, permisos: _p, ...base } = stepInput(step);
              const permisos = step.permisos !== null && modos.includes(step.permisos) ? step.permisos : entry.config.permisosDefault;
              return { ...base, agentId: rival.agentId, modelo, ...(esfuerzo === undefined ? {} : { esfuerzo }), ...(permisos === undefined ? {} : { permisos }) };
            })(),
      );
      return { agentId: rival.agentId, pasos };
    });

    await this.deps.taskService.update(taskId, { aislar: true });
    const ids = [taskId];
    for (const rival of plan) {
      const created = await this.deps.taskService.create({
        projectId: task.projectId,
        titulo: `${task.titulo} · ${rival.agentId}`.slice(0, 200),
        descripcion: task.descripcion,
        componentIds: task.componentIds,
        ...(task.promptMejorado === null ? {} : { promptMejorado: task.promptMejorado }),
        revisarCambios: task.revisarCambios,
        usarMapa: task.usarMapa,
        pedirSugerencias: task.pedirSugerencias,
        criterios: task.criterios,
        aislar: true,
        pasos: rival.pasos,
      });
      if (task.estado === 'lista') await this.deps.taskService.transition(created.id, 'lista');
      ids.push(created.id);
    }

    const store = await this.load();
    // De paso se olvidan los grupos cuyas tareas ya no existen.
    const alive: Store = {};
    for (const [id, group] of Object.entries(store)) {
      const taskIds = [];
      for (const tid of group.taskIds) if ((await repos.tasks.get(tid)) !== null) taskIds.push(tid);
      if (taskIds.length >= 2) alive[id] = { ...group, taskIds };
    }
    alive[this.deps.newId()] = { taskIds: ids, createdAt: (this.deps.now ?? Date.now)() };
    await repos.settings.set(STORE_KEY, JSON.stringify(alive));
    return (await this.groupOf(taskId))!;
  }
}
