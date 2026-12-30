import {
  type ArchivePage,
  DIRECT_ROLE,
  NotFoundError,
  canUserTransition,
  isFlagSafe,
  isVerification,
  nextOccurrence,
  RECURRENCE_LIMITS,
  verificationCommands,
  verificationStep,
  type AgentAdapter,
  type BoardCard,
  type EnqueueResult,
  type NewStep,
  type Plan,
  type Task,
  type TaskEstado,
  type TaskPlanRef,
  type TaskStep,
  type Repos,
  type UnitOfWork,
} from '@aisd/core';
import { ConflictError, ValidationError } from './errors';
import { resolveTarget } from './targets';

export interface TaskAgents {
  get(agentId: string): { adapter: AgentAdapter } | undefined;
}

export interface TaskInput {
  projectId: string;
  titulo: string;
  descripcion: string;
  componentIds?: string[];
  /** Prompt generado desde la descripción por el modelo local; si existe, es lo que recibe el agente. */
  promptMejorado?: string | null;
  /** La tarea no arranca antes de esta hora (epoch-ms); en Lista, el worker la encola solo al llegar. */
  programadaAt?: number | null;
  /** Pipeline: los pasos se ejecutan en orden y cada uno recibe el resultado del anterior. */
  pasos?: NewStep[];
  /** Atajo para una tarea de un solo paso (equivale a `pasos: [paso]`). */
  paso?: NewStep;
  /** Revisar los cambios antes de dar la tarea por hecha; omitido = el ajuste `revisarCambios`. */
  revisarCambios?: boolean;
  /** Las sesiones nuevas reciben el mapa del código; omitido = el ajuste `mapaProyecto`. */
  usarMapa?: boolean;
  pedirSugerencias?: boolean; aislar?: boolean;
  /** Criterios de aceptación ('' = ninguno). */
  criterios?: string;
  /** Recurrente: al terminar deja programada la próxima para dentro de estos días; null = no se repite. */
  repetirCadaDias?: number | null;
  /** Plan que la crea (solo al aprobarlo; la API de tareas no lo acepta). */
  plan?: TaskPlanRef;
}

/** Tope de pasos de un pipeline: más que esto es casi seguro un error, y cada paso gasta una ejecución completa. */
export const MAX_PIPELINE_STEPS = 10;

/** Tope de pasos contando los agregados al pedir cambios en revisiones (cada ronda suma uno). */
export const MAX_TOTAL_STEPS = 30;

function cleanRecurrence(value: number): number {
  if (!Number.isInteger(value) || value < RECURRENCE_LIMITS.min || value > RECURRENCE_LIMITS.max) {
    throw new ValidationError(`La tarea se puede repetir cada ${RECURRENCE_LIMITS.min} a ${RECURRENCE_LIMITS.max} días.`);
  }
  return value;
}

/** Estados en los que una tarea ya terminó de ejecutarse (bien o mal): ahí se programa su próxima ocurrencia. */
const FINISHED: readonly TaskEstado[] = ['hecha', 'revision', 'fallida'];

/** Largo máximo de los criterios de aceptación de una tarea. */
export const MAX_CRITERIA_CHARS = 10_000;

function cleanCriteria(value: string): string {
  const text = value.trim();
  if (text.length > MAX_CRITERIA_CHARS) throw new ValidationError(`Los criterios de aceptación no pueden superar ${MAX_CRITERIA_CHARS} caracteres.`);
  return text;
}

/** Largo máximo del comentario de una revisión. */
export const MAX_COMMENT_CHARS = 20_000;

export type { BoardCard, EnqueueResult };

export interface TaskPatch {
  titulo?: string;
  descripcion?: string;
  componentIds?: string[];
  promptMejorado?: string | null;
  programadaAt?: number | null;
  /** Reemplaza el pipeline completo; `[]` lo deja sin pasos. */
  pasos?: NewStep[];
  /** Atajo de un solo paso; `null` lo quita. */
  paso?: NewStep | null;
  revisarCambios?: boolean;
  usarMapa?: boolean;
  pedirSugerencias?: boolean; aislar?: boolean;
  /** Criterios de aceptación ('' = ninguno). */
  criterios?: string;
  /** Recurrente: al terminar deja programada la próxima para dentro de estos días; null = no se repite. */
  repetirCadaDias?: number | null;
}

/** Unifica `paso`/`pasos` en una lista; pedir ambos a la vez es ambiguo y se rechaza. */
function normalizeSteps(input: { paso?: NewStep | null | undefined; pasos?: NewStep[] | undefined }): NewStep[] | undefined {
  if (input.paso !== undefined && input.pasos !== undefined) throw new ValidationError('Indicá "paso" o "pasos", no los dos.');
  const steps = input.pasos ?? (input.paso === undefined ? undefined : input.paso === null ? [] : [input.paso]);
  // Un paso de verificación no tiene agente, plantilla ni modelo que elegir: se guarda siempre con los fijos.
  return steps?.map((step) => (step.tipo === 'verificacion' ? verificationStep() : step));
}

/** Estados en los que la tarea está en manos del worker y no se puede tocar. */
const LOCKED: readonly TaskEstado[] = ['encolada', 'ejecutando'];

export class TaskService {
  constructor(
    private readonly deps: {
      uow: UnitOfWork;
      agents: TaskAgents;
      /** Se invoca cuando cambia lo que hay en la cola (encolar, desencolar…), para despertar al worker. */
      onQueueChange?: () => void;
      /** Si una tarea nueva revisa sus cambios cuando no se indica (el ajuste `revisarCambios`). */
      revisarPorDefecto?: () => Promise<boolean>;
      /** Si una tarea nueva lleva el mapa del código cuando no se indica (el ajuste `mapaProyecto`). */
      mapaPorDefecto?: () => Promise<boolean>;
      /** Si una tarea nueva pide pasos siguientes cuando no se indica (el ajuste `sugerenciasTarea`). */
      sugerenciasPorDefecto?: () => Promise<boolean>;
      /** La tarea deja atrás su ejecución (empezar de nuevo, archivar): se quita su copia de trabajo, si tenía. */
      dropWorktree?: (taskId: string) => Promise<void>;
      now?: () => number;
    },
  ) {}

  private notifyQueueChange(): void {
    this.deps.onQueueChange?.();
  }

  private get repos() {
    return this.deps.uow.repos;
  }

  async create(input: TaskInput): Promise<Task> {
    const insert = await this.prepare(input);
    return this.deps.uow.transaction((tx) => insert(tx));
  }

  /**
   * Valida una tarea nueva y devuelve cómo insertarla dentro de una transacción ajena. Así se crean varias a la vez
   * (las de un plan) con las mismas reglas que una suelta: o entran todas o ninguna.
   */
  async prepare(input: TaskInput): Promise<(tx: Repos) => Promise<Task>> {
    const titulo = input.titulo.trim();
    if (titulo === '') throw new ValidationError('El título no puede estar vacío.');
    const project = await this.repos.projects.get(input.projectId);
    if (project === null) throw new NotFoundError('proyecto', input.projectId);
    await this.assertComponentsBelong(input.projectId, input.componentIds ?? []);
    const pasos = normalizeSteps(input);
    if (pasos !== undefined) this.validateSteps(pasos);
    const revisarCambios = input.revisarCambios ?? (await this.deps.revisarPorDefecto?.()) ?? false;
    const usarMapa = input.usarMapa ?? (await this.deps.mapaPorDefecto?.()) ?? false;
    const pedirSugerencias = input.pedirSugerencias ?? (await this.deps.sugerenciasPorDefecto?.()) ?? false;

    const criterios = input.criterios === undefined ? undefined : cleanCriteria(input.criterios);
    const repetirCadaDias = input.repetirCadaDias == null ? undefined : cleanRecurrence(input.repetirCadaDias);

    return async (tx) => {
      let task = await tx.tasks.create({
        projectId: input.projectId,
        titulo,
        descripcion: input.descripcion,
        revisarCambios,
        usarMapa,
        pedirSugerencias,
        aislar: input.aislar ?? false,
        ...(criterios === undefined ? {} : { criterios }),
        ...(repetirCadaDias === undefined ? {} : { repetirCadaDias }),
        ...(input.componentIds === undefined ? {} : { componentIds: input.componentIds }),
        ...(input.plan === undefined ? {} : { plan: input.plan }),
      });
      if (input.programadaAt != null || input.promptMejorado != null) {
        task = await tx.tasks.update(task.id, {
          ...(input.programadaAt == null ? {} : { programadaAt: input.programadaAt }),
          ...(input.promptMejorado == null ? {} : { promptMejorado: input.promptMejorado }),
        });
      }
      if (pasos !== undefined && pasos.length > 0) await tx.steps.replaceForTask(task.id, pasos);
      return task;
    };
  }

  /** Por qué este pipeline no se puede usar hoy (agente que ya no está, modo que no admite…); null = sirve. */
  stepsProblem(pasos: readonly NewStep[]): string | null {
    try {
      this.validateSteps(pasos);
      return null;
    } catch (error) {
      if (error instanceof ValidationError) return error.message;
      throw error;
    }
  }

  async update(id: string, patch: TaskPatch): Promise<Task> {
    const write = await this.prepareUpdate(id, patch);
    return this.deps.uow.transaction((tx) => write(tx));
  }

  /** La copia de trabajo de una tarea que deja atrás su ejecución (lo mismo que hace «empezar de nuevo»). */
  async dropCopy(id: string): Promise<void> {
    await this.deps.dropWorktree?.(id);
  }

  /** Valida una edición y devuelve cómo aplicarla dentro de una transacción ajena (ver `prepare`). */
  async prepareUpdate(id: string, patch: TaskPatch): Promise<(tx: Repos) => Promise<Task>> {
    const task = await this.requireTask(id);
    if (task.archivadaAt !== null) throw new ConflictError('La tarea está archivada: desarchivala antes de editarla.');
    if (LOCKED.includes(task.estado)) {
      throw new ConflictError(`La tarea está "${task.estado}": esperá a que termine o desencolala antes de editarla.`);
    }
    if (patch.titulo !== undefined && patch.titulo.trim() === '') throw new ValidationError('El título no puede estar vacío.');
    if (patch.componentIds !== undefined) await this.assertComponentsBelong(task.projectId, patch.componentIds);
    const pasos = normalizeSteps(patch);
    if (pasos !== undefined) this.validateSteps(pasos);

    return async (tx) => {
      const updated = await tx.tasks.update(id, {
        ...(patch.titulo === undefined ? {} : { titulo: patch.titulo.trim() }),
        ...(patch.descripcion === undefined ? {} : { descripcion: patch.descripcion }),
        ...(patch.componentIds === undefined ? {} : { componentIds: patch.componentIds }),
        ...(patch.promptMejorado === undefined ? {} : { promptMejorado: patch.promptMejorado }),
        ...(patch.programadaAt === undefined ? {} : { programadaAt: patch.programadaAt }),
        ...(patch.revisarCambios === undefined ? {} : { revisarCambios: patch.revisarCambios }),
        ...(patch.usarMapa === undefined ? {} : { usarMapa: patch.usarMapa }),
        ...(patch.pedirSugerencias === undefined ? {} : { pedirSugerencias: patch.pedirSugerencias }),
        ...(patch.aislar === undefined ? {} : { aislar: patch.aislar }),
        ...(patch.criterios === undefined ? {} : { criterios: cleanCriteria(patch.criterios) }),
        // Cambiar la recurrencia de una tarea que ya dejó su próxima ocurrencia no crea otra: eso se edita en la nueva.
        ...(patch.repetirCadaDias === undefined ? {} : { repetirCadaDias: patch.repetirCadaDias === null ? null : cleanRecurrence(patch.repetirCadaDias) }),
      });
      if (pasos !== undefined) {
        // Cambiar los pasos de una tarea ya ejecutada equivale a reconfigurarla: se parte de pasos nuevos.
        const existing = await tx.steps.listByTask(id);
        if (existing.some((s) => s.estado !== 'pendiente')) await tx.steps.resetForTask(id);
        await tx.steps.replaceForTask(id, pasos);
      }
      return updated;
    };
  }

  /**
   * Cambio de estado pedido por una persona. Pasar a `lista` es "empezar de nuevo": los pasos se
   * recrean pendientes. Pasar a `encolada` desde Revisión/Fallida conserva los pasos para reanudar.
   */
  async transition(id: string, to: TaskEstado): Promise<Task> {
    const task = await this.requireTask(id);
    if (task.archivadaAt !== null) throw new ConflictError('La tarea está archivada: desarchivala antes de moverla.');
    if (!canUserTransition(task.estado, to)) {
      throw new ConflictError(`No se puede pasar una tarea de "${task.estado}" a "${to}" desde la interfaz.`);
    }
    if (to === 'encolada' && ['revision', 'fallida'].includes(task.estado)) {
      // Reanudar sin nada pendiente haría fallar la tarea en el worker («todos los pasos ya terminaron»).
      const steps = await this.repos.steps.listByTask(id);
      if (steps.length > 0 && steps.every((s) => s.estado === 'ok')) {
        throw new ConflictError('No quedan pasos por ejecutar: pedí cambios, marcala como hecha o empezala de nuevo.');
      }
    }
    if (to === 'encolada') await this.assertEnqueueable(task);

    const result = await this.deps.uow.transaction(async (tx) => {
      const updated = await tx.tasks.transition(id, to);
      if ((to === 'lista' || to === 'backlog') && ['hecha', 'revision', 'fallida'].includes(task.estado)) await tx.steps.resetForTask(id);
      // Reintento: se reanuda en el primer paso que no terminó bien; los que ya estaban `ok` no se repiten.
      if (to === 'encolada' && ['revision', 'fallida'].includes(task.estado)) await tx.steps.resumeUnfinished(id);
      return updated;
    });
    if ((to === 'lista' || to === 'backlog') && ['hecha', 'revision', 'fallida'].includes(task.estado)) await this.deps.dropWorktree?.(id);
    if (to === 'encolada' || task.estado === 'encolada') this.notifyQueueChange();
    return result;
  }

  /**
   * «Pedir cambios» desde Revisión: agrega al final un paso con el comentario y vuelve a encolar la tarea. El paso usa
   * el mismo agente, modelo, esfuerzo y permisos que el último, y CONTINÚA la sesión de su último run (el agente ya
   * tiene el contexto de lo que hizo); va sin plantilla porque su pedido es el comentario, no la tarea original. Si
   * quedaban pasos sin terminar (la tarea llegó a Revisión por una falla o una cancelación), corren antes, como en
   * cualquier reanudación.
   */
  async requestChanges(id: string, comentario: string): Promise<Task> {
    const task = await this.requireTask(id);
    const texto = comentario.trim();
    if (texto === '') throw new ValidationError('Escribí qué cambios querés.');
    if (texto.length > MAX_COMMENT_CHARS) throw new ValidationError(`El comentario no puede superar ${MAX_COMMENT_CHARS} caracteres.`);
    if (task.archivadaAt !== null) throw new ConflictError('La tarea está archivada: desarchivala antes de pedir cambios.');
    if (task.estado !== 'revision') throw new ConflictError(`Solo se piden cambios a una tarea en Revisión (esta está "${task.estado}").`);
    const steps = await this.repos.steps.listByTask(id);
    // Los cambios se le piden al último agente que HACE el trabajo: una verificación no tiene a quién pedírselos y un
    // revisor suele correr en solo lectura. Si el pipeline es solo de revisores, al último de ellos (como siempre).
    const last = [...steps].reverse().find((s) => s.tipo === 'agente') ?? [...steps].reverse().find((s) => !isVerification(s));
    if (last === undefined) throw new ValidationError('La tarea no tiene un paso con agente: editala para elegir uno.');
    if (steps.length >= MAX_TOTAL_STEPS) {
      throw new ConflictError(`La tarea ya tiene ${steps.length} pasos: empezala de nuevo o creá otra tarea con lo que falta.`);
    }
    const runs = await this.repos.runs.listByTask(id);
    const lastRun = [...runs].reverse().find((r) => r.stepId === last.id && r.sessionRef !== null);
    const candidate = lastRun?.sessionRef ?? last.sessionRef;
    // Solo se fija si el agente todavía la lista (un agente sin sesiones, o una ya borrada, haría fallar el paso):
    // si no, el paso va como cualquier otro, a la sesión vinculada al proyecto o a una nueva.
    const sessions = candidate === null ? [] : ((await this.deps.agents.get(last.agentId)?.adapter.listSessions().catch(() => [])) ?? []);
    const sessionRef = sessions.some((s) => s.sessionRef === candidate) ? candidate : null;

    const step: NewStep = {
      agentId: last.agentId,
      rol: DIRECT_ROLE,
      modelo: last.modelo,
      instrucciones: texto,
      ...(last.esfuerzo === null ? {} : { esfuerzo: last.esfuerzo }),
      ...(last.budgetUsd === null ? {} : { budgetUsd: last.budgetUsd }),
      ...(last.permisos === null ? {} : { permisos: last.permisos }),
      ...(sessionRef === null ? {} : { sessionRef }),
    };
    // Se valida ANTES de tocar nada; el paso nuevo y el encolado van juntos: o queda pedido y en la cola, o nada.
    await this.assertEnqueueable(task);
    const result = await this.deps.uow.transaction(async (tx) => {
      await tx.steps.append(id, step);
      const updated = await tx.tasks.transition(id, 'encolada');
      await tx.steps.resumeUnfinished(id);
      return updated;
    });
    this.notifyQueueChange();
    return result;
  }

  /**
   * Tarea recurrente que terminó de ejecutarse: crea su próxima ocurrencia, una tarea NUEVA en Lista con la misma
   * configuración (pasos originales, sin los cambios pedidos en revisiones) y la hora que le toca; el worker la
   * encola sola al llegar. Una sola por tarea (`repetida`): reabrirla o reintentarla no genera otra. Que la tarea
   * haya terminado mal no corta la serie: una tarea de mantenimiento que falla un día vuelve a intentarse al siguiente.
   * Devuelve null si no corresponde.
   */
  async createNextOccurrence(id: string): Promise<Task | null> {
    const task = await this.repos.tasks.get(id);
    if (task === null || task.repetirCadaDias === null || task.repetida || !FINISHED.includes(task.estado)) return null;
    const now = (this.deps.now ?? Date.now)();
    const pasos = (await this.repos.steps.listByTask(id))
      .filter((s) => s.instrucciones === null)
      .map((s): NewStep => ({
        tipo: s.tipo,
        agentId: s.agentId,
        rol: s.rol,
        modelo: s.modelo,
        ...(s.esfuerzo === null ? {} : { esfuerzo: s.esfuerzo }),
        ...(s.budgetUsd === null ? {} : { budgetUsd: s.budgetUsd }),
        ...(s.sessionRef === null ? {} : { sessionRef: s.sessionRef }),
        ...(s.fork ? { fork: true } : {}),
        ...(s.permisos === null ? {} : { permisos: s.permisos }),
      }));
    const programadaAt = nextOccurrence(task.programadaAt ?? task.enqueuedAt ?? now, task.repetirCadaDias, now);

    const next = await this.deps.uow.transaction(async (tx) => {
      // Se vuelve a leer dentro de la transacción: dos runs que terminan juntos no crean dos ocurrencias.
      const fresh = await tx.tasks.get(id);
      if (fresh === null || fresh.repetida) return null;
      const created = await tx.tasks.create({
        projectId: task.projectId,
        titulo: task.titulo,
        descripcion: task.descripcion,
        componentIds: task.componentIds,
        revisarCambios: task.revisarCambios,
        usarMapa: task.usarMapa,
        pedirSugerencias: task.pedirSugerencias,
        aislar: task.aislar,
        criterios: task.criterios,
        repetirCadaDias: task.repetirCadaDias,
      });
      await tx.tasks.update(created.id, { programadaAt, ...(task.promptMejorado === null ? {} : { promptMejorado: task.promptMejorado }) });
      if (pasos.length > 0) await tx.steps.replaceForTask(created.id, pasos);
      await tx.tasks.update(id, { repetida: true });
      return tx.tasks.transition(created.id, 'lista');
    });
    if (next !== null) this.notifyQueueChange();
    return next;
  }

  /**
   * Cambia si el paso se ejecuta en una copia de la sesión. Se permite también con la tarea ENCOLADA: es la
   * salida cuando la sesión está abierta en una terminal y la persona no quiere esperar. Solo afecta a CÓMO
   * se ejecuta, no a qué, y la transición posterior a `ejecutando` es la que desempata cualquier carrera.
   */
  async setFork(id: string, fork: boolean): Promise<void> {
    const task = await this.requireTask(id);
    if (task.estado === 'ejecutando') throw new ConflictError('La tarea ya está ejecutándose.');
    const steps = await this.repos.steps.listByTask(id);
    const step = steps.find((s) => s.estado !== 'ok') ?? steps[0];
    if (step === undefined) throw new ValidationError('La tarea no tiene un paso configurado.');
    if (isVerification(step)) throw new ValidationError('El paso que sigue es una verificación: no usa una sesión.');
    await this.repos.steps.setFork(step.id, fork);
    this.notifyQueueChange();
  }

  /**
   * Encola varias tareas; cada una se valida y se procesa por separado (un fallo no frena al resto).
   * Las de un mismo grupo de relación entran a la cola en el orden del grupo (el planificador igual
   * lo garantiza en ejecución: esto solo deja el FIFO legible).
   */
  async enqueue(ids: readonly string[]): Promise<EnqueueResult[]> {
    const unique = [...new Set(ids)];
    const tasks = new Map(await Promise.all(unique.map(async (id) => [id, await this.repos.tasks.get(id)] as const)));

    // Los miembros de cada grupo pedido, ya en el orden del grupo.
    const byGroup = new Map<string, string[]>();
    for (const id of unique) {
      const grupo = tasks.get(id)?.relacionId;
      if (grupo != null) byGroup.set(grupo, [...(byGroup.get(grupo) ?? []), id]);
    }
    for (const members of byGroup.values()) members.sort((a, b) => (tasks.get(a)!.relacionOrden ?? 0) - (tasks.get(b)!.relacionOrden ?? 0));

    // Se recorre lo pedido; al llegar al PRIMER miembro de un grupo se emite el grupo entero en su orden.
    const sorted: string[] = [];
    const emitted = new Set<string>();
    for (const id of unique) {
      if (emitted.has(id)) continue;
      const grupo = tasks.get(id)?.relacionId;
      for (const member of grupo != null ? byGroup.get(grupo)! : [id]) {
        sorted.push(member);
        emitted.add(member);
      }
    }

    const results = new Map<string, EnqueueResult>();
    for (const id of sorted) {
      try {
        await this.transition(id, 'encolada');
        results.set(id, { id, ok: true });
      } catch (error) {
        results.set(id, { id, ok: false, error: error instanceof Error ? error.message : String(error) });
      }
    }
    // La respuesta respeta el orden en que se pidió, gane quien gane el orden interno de la cola.
    return unique.map((id) => results.get(id)!);
  }

  // --- archivo ------------------------------------------------------------------------------------

  /** Archiva una tarea HECHA: sale del tablero y queda consultable en el módulo Archivo. */
  async archive(id: string): Promise<Task> {
    const task = await this.requireTask(id);
    if (task.archivadaAt !== null) throw new ConflictError('La tarea ya está archivada.');
    if (task.estado !== 'hecha') throw new ConflictError(`Solo se archivan tareas hechas (esta está "${task.estado}").`);
    const archived = await this.repos.tasks.setArchived(id, true);
    await this.deps.dropWorktree?.(id);
    return archived;
  }

  /** Desarchiva: vuelve al tablero en Hecha (de ahí se puede reabrir). */
  async unarchive(id: string): Promise<Task> {
    const task = await this.requireTask(id);
    if (task.archivadaAt === null) throw new ConflictError('La tarea no está archivada.');
    return this.repos.tasks.setArchived(id, false);
  }

  /** Archiva TODAS las hechas del tablero ahora (el botón de la columna Hecha). */
  async archiveAllDone(): Promise<{ archivadas: number }> {
    // Cota superior infinita: todas las hechas de ahora, sin depender del reloj del proceso.
    return { archivadas: await this.repos.tasks.archiveDoneBefore(Number.MAX_SAFE_INTEGER) };
  }

  /** Página del archivo, con proyecto y dominio resueltos (consulta paginada, no se carga todo). */
  async archiveList(filter: { texto?: string; projectId?: string; dominioId?: string; limit: number; offset: number }): Promise<ArchivePage> {
    const [projects, domains] = await Promise.all([this.repos.projects.list(), this.repos.domains.list()]);
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const domainById = new Map(domains.map((d) => [d.id, d]));
    // Un dominio se traduce a sus proyectos para filtrar (y paginar) en la base; uno sin proyectos no devuelve nada.
    const projectIds = filter.dominioId === undefined ? undefined : projects.filter((p) => p.domainId === filter.dominioId).map((p) => p.id);
    const { dominioId: _dominioId, ...rest } = filter;
    const [{ tasks, total }, byProject] = await Promise.all([
      this.repos.tasks.listArchived({ ...rest, ...(projectIds === undefined ? {} : { projectIds }) }),
      this.repos.tasks.countArchivedByProject({ ...(filter.texto === undefined ? {} : { texto: filter.texto }), ...(projectIds === undefined ? {} : { projectIds }) }),
    ]);
    const runs = await this.repos.runs.latestByTasks(tasks.map((t) => t.id));
    const runByTask = new Map(runs.map((r) => [r.taskId, r]));
    return {
      total,
      proyectos: byProject
        .map(({ projectId, total: count }) => {
          const project = projectById.get(projectId);
          const domain = project === undefined ? undefined : domainById.get(project.domainId);
          return { id: projectId, nombre: project?.nombre ?? '?', dominio: domain === undefined ? null : { id: domain.id, nombre: domain.nombre, color: domain.color }, total: count };
        })
        .sort((a, b) => (a.dominio?.nombre ?? '').localeCompare(b.dominio?.nombre ?? '') || a.nombre.localeCompare(b.nombre)),
      items: tasks.map((task) => {
        const run = runByTask.get(task.id);
        const project = projectById.get(task.projectId);
        const domain = project === undefined ? undefined : domainById.get(project.domainId);
        return {
          id: task.id,
          titulo: task.titulo,
          descripcion: task.descripcion,
          proyecto: { id: task.projectId, nombre: project?.nombre ?? '?' },
          dominio: domain === undefined ? null : { nombre: domain.nombre, color: domain.color },
          archivadaAt: task.archivadaAt!,
          createdAt: task.createdAt,
          ultimoRun: run === undefined ? null : { id: run.id, agentId: run.agentId, sessionRef: run.sessionRef, estado: run.estado, costoUsd: run.costoUsd, facturacion: run.facturacion, startedAt: run.startedAt, endedAt: run.endedAt, error: run.error },
        };
      }),
    };
  }

  // --- relaciones (dependencias entre tareas) -----------------------------------------------------

  /**
   * Relaciona tareas en el orden dado: encoladas juntas se ejecutan una por una en ese orden.
   * Reemplaza la relación anterior de cada una (y un grupo que queda con una sola tarea se disuelve).
   */
  async relate(ids: readonly string[]): Promise<string> {
    const unique = [...new Set(ids)];
    if (unique.length < 2) throw new ValidationError('Una relación necesita al menos dos tareas distintas.');
    for (const id of unique) {
      const task = await this.requireTask(id);
      if (task.estado === 'ejecutando') {
        throw new ConflictError(`«${task.titulo}» se está ejecutando: esperá a que termine antes de relacionarla.`);
      }
    }
    return this.repos.tasks.relate(unique);
  }

  /** Saca la tarea de su relación; las demás del grupo siguen relacionadas entre sí. */
  async unrelate(id: string): Promise<void> {
    await this.requireTask(id);
    await this.repos.tasks.unrelate(id);
    this.notifyQueueChange();
  }

  /** Las OTRAS tareas del grupo de esta, en el orden del grupo (para preguntar "¿encolo también estas?"). */
  async relatedPending(id: string): Promise<Task[]> {
    const task = await this.requireTask(id);
    if (task.relacionId === null) return [];
    const grupo = await this.repos.tasks.list();
    return grupo
      .filter((t) => t.relacionId === task.relacionId && t.id !== id)
      .sort((a, b) => (a.relacionOrden ?? 0) - (b.relacionOrden ?? 0));
  }

  async board(filter: { projectId?: string } = {}): Promise<BoardCard[]> {
    const [tasks, projects, domains, plans] = await Promise.all([
      this.repos.tasks.list(filter.projectId === undefined ? {} : { projectId: filter.projectId }),
      this.repos.projects.list(),
      this.repos.domains.list(),
      this.repos.plans.list(),
    ]);
    const planById = new Map(plans.map((p) => [p.id, p]));
    const ids = tasks.map((t) => t.id);
    const [steps, runs] = await Promise.all([this.repos.steps.listByTasks(ids), this.repos.runs.latestByTasks(ids)]);

    const projectById = new Map(projects.map((p) => [p.id, p]));
    const domainById = new Map(domains.map((d) => [d.id, d]));
    const stepsByTask = groupBy(steps, (s) => s.taskId);
    const runByTask = new Map(runs.map((r) => [r.taskId, r]));
    const relationSize = new Map<string, number>();
    for (const t of tasks) {
      if (t.relacionId !== null) relationSize.set(t.relacionId, (relationSize.get(t.relacionId) ?? 0) + 1);
    }

    return tasks.flatMap((task): BoardCard[] => {
      const project = projectById.get(task.projectId);
      if (project === undefined) return []; // huérfana (no debería pasar: FK con cascada)
      const domain = domainById.get(project.domainId);
      const taskSteps = stepsByTask.get(task.id) ?? [];
      // El paso actual: el primero que todavía no terminó bien (o el último si ya terminaron todos).
      const current = taskSteps.find((s) => s.estado !== 'ok') ?? taskSteps[taskSteps.length - 1];
      const run = runByTask.get(task.id);
      return [
        {
          id: task.id,
          titulo: task.titulo,
          descripcion: task.descripcion,
          promptMejorado: task.promptMejorado,
          estado: task.estado,
          orden: task.orden,
          enqueuedAt: task.enqueuedAt,
          programadaAt: task.programadaAt,
          relacion:
            task.relacionId === null
              ? null
              : { id: task.relacionId, orden: task.relacionOrden ?? 0, total: relationSize.get(task.relacionId) ?? 1 },
          createdAt: task.createdAt,
          updatedAt: task.updatedAt,
          componentIds: task.componentIds,
          revisarCambios: task.revisarCambios,
          usarMapa: task.usarMapa,
          pedirSugerencias: task.pedirSugerencias,
          aislar: task.aislar,
          criterios: task.criterios,
          repetirCadaDias: task.repetirCadaDias,
          plan: planOf(task, planById),
          proyecto: { id: project.id, nombre: project.nombre },
          dominio: domain === undefined ? null : { id: domain.id, nombre: domain.nombre, color: domain.color },
          paso: current === undefined ? null : stepView(current),
          totalPasos: taskSteps.length,
          pasos: taskSteps.map((s) => ({ ...stepView(s), orden: s.orden, estado: s.estado, instrucciones: s.instrucciones, vueltas: s.vueltas, corrigiendo: s.correccion !== null })),
          ultimoRun:
            run === undefined
              ? null
              : { id: run.id, agentId: run.agentId, sessionRef: run.sessionRef, estado: run.estado, costoUsd: run.costoUsd, facturacion: run.facturacion, startedAt: run.startedAt, endedAt: run.endedAt, error: run.error },
        },
      ];
    });
  }

  // --- reglas de validación -------------------------------------------------------------------

  private async requireTask(id: string): Promise<Task> {
    const task = await this.repos.tasks.get(id);
    if (task === null) throw new NotFoundError('tarea', id);
    return task;
  }

  private async assertComponentsBelong(projectId: string, componentIds: readonly string[]): Promise<void> {
    if (componentIds.length === 0) return;
    const components = await this.repos.components.listByProject(projectId);
    const unknown = componentIds.filter((id) => !components.some((c) => c.id === id));
    if (unknown.length > 0) throw new ValidationError(`Componentes que no pertenecen al proyecto: ${unknown.join(', ')}.`);
  }

  private validateSteps(steps: readonly NewStep[]): void {
    if (steps.length > MAX_PIPELINE_STEPS) throw new ValidationError(`Un pipeline admite como máximo ${MAX_PIPELINE_STEPS} pasos.`);
    steps.forEach((step, index) => {
      try {
        this.validateStep(step);
      } catch (error) {
        // Con varios pasos, decir CUÁL falló.
        if (steps.length > 1 && error instanceof ValidationError) throw new ValidationError(`Paso ${index + 1}: ${error.message}`);
        throw error;
      }
    });
  }

  private validateStep(step: NewStep): void {
    if (step.tipo === 'verificacion') return; // sin agente: qué ejecuta sale de los componentes, al encolar
    const entry = this.deps.agents.get(step.agentId);
    if (entry === undefined) throw new ValidationError(`El agente "${step.agentId}" no existe o no está disponible.`);
    if (step.modelo.trim() === '') throw new ValidationError('Falta el modelo del paso.');
    for (const [label, value] of [['El modelo', step.modelo], ['El esfuerzo', step.esfuerzo], ['La sesión', step.sessionRef]] as const) {
      if (value !== undefined && !isFlagSafe(value)) throw new ValidationError(`${label} no puede empezar con "-", tener espacios ni superar los 200 caracteres.`);
    }
    if (step.rol.trim() === '') throw new ValidationError('Falta el rol del paso.');
    if (step.budgetUsd !== undefined && !(step.budgetUsd > 0)) throw new ValidationError('El presupuesto debe ser mayor que 0.');
    // Un tope en USD solo se puede imponer si el agente informa costos: ignorarlo en silencio sería engañoso.
    if (step.budgetUsd !== undefined && !entry.adapter.capabilities.reporteCosto) {
      throw new ValidationError(`El agente "${step.agentId}" no informa costos: no se puede imponer un presupuesto en USD. Usá el tiempo máximo por run (Configuración).`);
    }
    if (step.fork === true && !entry.adapter.capabilities.fork) {
      throw new ValidationError(`El agente "${step.agentId}" no soporta ejecutar en una copia de la sesión (fork).`);
    }
    if (step.permisos !== undefined) {
      const modos = entry.adapter.capabilities.modosPermiso ?? [];
      if (modos.length === 0) throw new ValidationError(`El agente "${step.agentId}" no permite elegir el modo de permisos.`);
      if (!modos.includes(step.permisos)) {
        throw new ValidationError(`Modo de permisos "${step.permisos}" inválido para "${step.agentId}" (válidos: ${modos.join(', ')}).`);
      }
    }
    if (step.esfuerzo !== undefined) {
      const niveles = entry.adapter.capabilities.esfuerzos;
      if (niveles.length === 0) throw new ValidationError(`El agente "${step.agentId}" no permite elegir el esfuerzo.`);
      if (!niveles.includes(step.esfuerzo)) {
        throw new ValidationError(`Esfuerzo "${step.esfuerzo}" inválido para "${step.agentId}" (válidos: ${niveles.join(', ')}).`);
      }
    }
  }

  /** Una tarea solo se puede encolar si se sabe qué agente la ejecuta y dónde. */
  private async assertEnqueueable(task: Task): Promise<void> {
    const steps = await this.repos.steps.listByTask(task.id);
    const first = steps.find((s) => s.estado !== 'ok') ?? steps[0];
    if (first === undefined) throw new ValidationError('La tarea no tiene agente configurado: definí un paso antes de encolarla.');

    for (const step of steps) {
      if (!isVerification(step) && this.deps.agents.get(step.agentId) === undefined) {
        throw new ValidationError(`El agente "${step.agentId}" del paso ${step.orden} no está disponible.`);
      }
    }
    // Una verificación sin ningún comando que ejecutar fallaría recién al llegar su turno, con el trabajo ya hecho.
    if (steps.some(isVerification) && verificationCommands(task.componentIds, await this.repos.components.listByProject(task.projectId)).length === 0) {
      throw new ValidationError('La tarea tiene un paso de verificación, pero ninguno de sus componentes tiene un comando de verificación: cargalo en Proyectos → Componentes o quitá el paso.');
    }
    if (isVerification(first)) return;
    const entry = this.deps.agents.get(first.agentId)!;
    await resolveTarget({ repos: this.repos, adapter: entry.adapter }, task, first);
  }
}

function planOf(task: Task, plans: ReadonlyMap<string, Plan>): BoardCard['plan'] {
  const plan = task.planId === null ? undefined : plans.get(task.planId);
  if (plan === undefined) return null;
  const fase = plan.contenido.fases.find((f) => f.clave === task.planFase);
  return { id: plan.id, nombre: plan.nombre, fase: fase === undefined ? (task.planFase ?? '') : `${fase.clave} · ${fase.nombre}`, clave: task.planClave ?? '', orden: task.planOrden ?? 0 };
}

function stepView(step: TaskStep): NonNullable<BoardCard['paso']> {
  return {
    id: step.id,
    tipo: step.tipo,
    agentId: step.agentId,
    rol: step.rol,
    modelo: step.modelo,
    esfuerzo: step.esfuerzo,
    sessionRef: step.sessionRef,
    budgetUsd: step.budgetUsd,
    fork: step.fork,
    permisos: step.permisos,
  };
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const bucket = groups.get(k);
    if (bucket === undefined) groups.set(k, [item]);
    else bucket.push(item);
  }
  return groups;
}
