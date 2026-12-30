import {
  NotFoundError,
  buildAgentEnv,
  isReview,
  isVerification,
  resolveConnection,
  verificationCommands,
  planQueue,
  sessionKeyOf,
  type AgentAdapter,
  type Logger,
  type PlannerCandidate,
  type PlannerDecision,
  type QueueEntry,
  type QueueStatus,
  type SessionInfo,
  type Settings,
  type ProjectComponent,
  type Task,
  type TaskStep,
  type UnitOfWork,
  type VerificationCommand,
} from '@aisd/core';
import type { ActiveRuns } from './active-runs';
import type { AdapterEntry } from './adapters';
import type { RunExecutor, LaunchSpec } from './executor';
import { buildHandoff } from './handoff';
import { noteApp, projectContext } from './obsidian';
import { Mutex } from './mutex';
import { affectedComponents, buildPrompt, componentAccess } from './prompt';
import type { RunArtifacts } from './run-artifacts';
import type { SettingsService } from './settings-service';
import { resolveTarget, type ExecutionTarget } from './targets';
import { describeVerification, verificationEntry } from './verification';
import type { WorktreeService } from './worktrees';

const MS_PER_MINUTE = 60_000;

export interface WorkerDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  settings: SettingsService;
  active: ActiveRuns;
  executor: RunExecutor;
  /** Diff y cambios de cada run; sin esto los pipelines no pasan diff al paso siguiente. */
  artifacts?: RunArtifacts;
  logger: Logger;
  /** Entorno del proceso del dashboard; de acá se extrae SOLO lo que cada agente declara. */
  processEnv: Readonly<Record<string, string | undefined>>;
  /** Cada cuánto reevalúa la cola aunque nadie la despierte (cubre sesiones que se liberan, el cambio de día…). */
  pollMs?: number;
  now?: () => number;
  /** Encola una tarea programada validándola como lo haría una persona (lo cablea el runtime con TaskService). */
  enqueueDue?: (taskId: string) => Promise<unknown>;
  /** Todos los secretos que conoce el servidor (ver RuntimeDeps.secrets). */
  secrets?: () => readonly string[];
  /** Memoria de las últimas sesiones de un proyecto, para las sesiones nuevas (ajuste `memoriaContexto`). */
  memoryContext?: (projectId: string) => Promise<string | null>;
  /** Índice del mapa del código de esos componentes, para las sesiones nuevas (tarea con `usarMapa`, que sale del ajuste `mapaProyecto`). */
  mapContext?: (components: readonly ProjectComponent[]) => Promise<string | null>;
  /** Lecciones del proyecto, para todo paso de agente (ajuste `leccionesContexto`). */
  lessonContext?: (projectId: string) => Promise<string | null>;
  /** Copias de trabajo de las tareas aisladas (`tasks.aislar`). */
  worktrees?: WorktreeService;
  /** De estos proyectos, los que agotaron su presupuesto mensual: sus tareas esperan. */
  budgetExhausted?: (projectIds: readonly string[]) => Promise<Set<string>>;
  /** Adjuntos de la tarea: sus rutas van en el prompt y su carpeta se le abre al agente en solo lectura. */
  attachments?: (taskId: string) => Promise<{ dir: string; rutas: string[] } | null>;
  /** Lo que una tarea de un plan recibe de él: el bloque del prompt, sus adjuntos y las carpetas para leerlos. */
  planContext?: (task: Task, components: readonly ProjectComponent[], puedeLeer: boolean) => Promise<{ texto: string; adjuntos: string[]; carpetas: string[] } | null>;
}

/** Una tarea encolada ya resuelta: lo necesario para decidir y, si corresponde, lanzarla. */
interface Resolved {
  task: Task;
  step: TaskStep | null;
  entry: AdapterEntry | null;
  target: ExecutionTarget | null;
  sessionKey: string | null;
  error: string | null;
  /** Solo en un paso de verificación: los comandos que va a ejecutar. */
  comandos?: VerificationCommand[];
  /** La tarea corre en su copia de trabajo: la carpeta real se resuelve (y la copia se crea) recién al lanzar. */
  aislada?: boolean;
}

interface Plan {
  settings: Settings;
  paused: 'manual' | 'presupuesto-diario' | null;
  usoDiarioMs: number;
  resolved: Resolved[];
  decisions: PlannerDecision[];
  /** Descripción de por qué una sesión está ocupada fuera del dashboard (para explicárselo a la persona). */
  externalDetail: ReadonlyMap<string, string>;
}

/** Inicio del día LOCAL de `ms`: el presupuesto diario se reinicia a medianoche de la persona, no de UTC. */
export function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export class Worker {
  /** Los lanzamientos (del worker y del despacho directo) se deciden y registran de a uno. */
  readonly launchGate = new Mutex();

  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | null = null;
  private pending = false;
  private stopped = true;
  private readonly now: () => number;

  constructor(private readonly deps: WorkerDeps) {
    this.now = deps.now ?? Date.now;
  }

  /** Arranca el worker: evalúa la cola ya (recupera lo que quedó encolado tras un reinicio) y cada `pollMs`. */
  start(): void {
    this.stopped = false;
    this.timer = setInterval(() => this.kick(), this.deps.pollMs ?? 5_000);
    this.timer.unref();
    this.kick();
  }

  /** Deja de lanzar runs nuevos. Los que están corriendo siguen hasta terminar o hasta que se los cancele. */
  stop(): void {
    this.stopped = true;
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Pide una reevaluación de la cola. Pedidos simultáneos se fusionan en una sola pasada adicional. */
  kick(): void {
    if (this.stopped) return;
    if (this.running !== null) {
      this.pending = true;
      return;
    }
    this.running = (async () => {
      do {
        this.pending = false;
        try {
          await this.tick();
        } catch (error) {
          this.deps.logger.error({ err: error }, 'falló la evaluación de la cola');
        }
      } while (this.pending && !this.stopped);
    })().finally(() => {
      this.running = null;
    });
  }

  /** Resuelve cuando no hay una evaluación en curso (tests y cierre ordenado). */
  async idle(): Promise<void> {
    while (this.running !== null) await this.running;
  }

  /**
   * Una pasada: evalúa la cola y lanza lo que corresponde. Es la única función que decide arrancar runs,
   * así que corre bajo el mismo candado que el despacho directo.
   */
  tick(): Promise<void> {
    return this.launchGate.run(() => this.tickLocked());
  }

  private async tickLocked(): Promise<void> {
    await this.enqueueScheduled();
    const plan = await this.plan();

    for (const [index, decision] of plan.decisions.entries()) {
      const item = plan.resolved[index]!;
      try {
        if (decision.accion === 'error') {
          await this.deps.executor.failWithoutRunning(item.task, item.step, item.step?.agentId ?? '-', decision.error);
          this.deps.logger.warn({ taskId: item.task.id, error: decision.error }, 'tarea encolada que no se puede ejecutar');
        } else if (decision.accion === 'lanzar') {
          await this.launch(plan.settings, item);
        }
      } catch (error) {
        // Típico: la persona desencoló la tarea entre la decisión y el lanzamiento (transición obsoleta).
        // No es un fallo del sistema: la tarea simplemente ya no está para ejecutar.
        this.deps.logger.info({ taskId: item.task.id, err: error }, 'no se pudo lanzar la tarea (cambió mientras se decidía)');
      }
    }
  }

  /**
   * Tareas en Lista cuya hora programada llegó: se encolan solas. Si una no se puede encolar (sin
   * agente, sin destino…), se le quita la hora y se registra el motivo: reintentarla cada 5 s sería ruido.
   */
  private async enqueueScheduled(): Promise<void> {
    const { uow, logger } = this.deps;
    const enqueue = this.deps.enqueueDue;
    if (enqueue === undefined) return;
    const now = this.now();
    const due = (await uow.repos.tasks.list({ estado: 'lista' })).filter((t) => t.programadaAt !== null && t.programadaAt <= now);
    for (const task of due) {
      try {
        await enqueue(task.id);
        logger.info({ taskId: task.id }, 'tarea programada encolada al llegar su hora');
      } catch (error) {
        await uow.repos.tasks.update(task.id, { programadaAt: null }).catch(() => undefined);
        logger.warn({ taskId: task.id, err: error }, 'la tarea programada no se pudo encolar: se le quitó la hora');
      }
    }
  }

  /** Foto actual de la cola, con el motivo por el que espera cada tarea. */
  async status(): Promise<QueueStatus> {
    const plan = await this.plan();
    const projects = await this.deps.uow.repos.projects.list();
    const projectName = new Map(projects.map((p) => [p.id, p.nombre]));

    const esperando: QueueEntry[] = [];
    plan.decisions.forEach((decision, index) => {
      if (decision.accion === 'lanzar') return; // está por arrancar: ya no "espera"
      const item = plan.resolved[index]!;
      const base = {
        taskId: item.task.id,
        titulo: item.task.titulo,
        proyecto: { id: item.task.projectId, nombre: projectName.get(item.task.projectId) ?? '?' },
        agentId: item.step?.agentId ?? null,
        posicion: index + 1,
      };
      if (decision.accion === 'error') {
        esperando.push({ ...base, razon: 'sin-destino', detalle: decision.error });
      } else {
        const detalle = decision.razon === 'sesion-terminal' && item.sessionKey ? plan.externalDetail.get(item.sessionKey) : undefined;
        esperando.push({ ...base, razon: decision.razon, ...(detalle === undefined ? {} : { detalle }) });
      }
    });

    return {
      pausada: plan.paused !== null,
      motivoPausa: plan.paused,
      paralelismo: plan.settings.paralelismo,
      activos: this.deps.active.list().map((run) => ({
        runId: run.runId,
        taskId: run.taskId,
        titulo: run.titulo,
        proyecto: { id: run.projectId, nombre: run.proyectoNombre },
        agentId: run.agentId,
        sessionRef: run.sessionRef,
        startedAt: run.startedAt,
      })),
      esperando,
      usoDiarioMin: Math.round((plan.usoDiarioMs / MS_PER_MINUTE) * 10) / 10,
      presupuestoDiarioMin: plan.settings.presupuestoDiarioMin,
    };
  }

  /**
   * ¿Arrancaría YA una tarea nueva con este proyecto y sesión? Para el despacho directo, que debe respetar
   * los mismos candados y el mismo FIFO que la cola. El llamador debe sostener `launchGate`.
   */
  async evaluateCandidate(candidate: PlannerCandidate): Promise<{ decision: PlannerDecision; settings: Settings }> {
    const plan = await this.plan(candidate);
    return { decision: plan.decisions[plan.decisions.length - 1]!, settings: plan.settings };
  }

  /** Lanza una tarea ya encolada ahora mismo. El llamador debe sostener `launchGate`. */
  async launchById(taskId: string): Promise<void> {
    const task = await this.deps.uow.repos.tasks.get(taskId);
    if (task === null) throw new NotFoundError('tarea', taskId);
    const [item, settings] = [await this.resolve(task), await this.deps.settings.get()];
    if (item.error !== null) throw new Error(item.error);
    await this.launch(settings, item);
  }

  // --- planificación ------------------------------------------------------------------------------

  private async plan(hypothetical?: PlannerCandidate): Promise<Plan> {
    const { uow, settings: settingsService, active } = this.deps;
    const settings = await settingsService.get();
    const now = this.now();

    const usoDiarioMs = await uow.repos.runs.wallTimeSince(startOfLocalDay(now), now);
    const budgetMs = settings.presupuestoDiarioMin * MS_PER_MINUTE;
    const paused = settings.colaPausada ? 'manual' : budgetMs > 0 && usoDiarioMs >= budgetMs ? 'presupuesto-diario' : null;

    const tasks = await uow.repos.tasks.listEnqueued();
    // Las sesiones de cada agente se listan UNA vez por pasada (antes, una vez por tarea con sesión elegida).
    const sessionLists = new Map<string, Promise<SessionInfo[]>>();
    const sessionsOf = (entry: AdapterEntry): Pick<AgentAdapter, 'listSessions'> => ({
      listSessions: () => {
        let list = sessionLists.get(entry.config.id);
        if (list === undefined) sessionLists.set(entry.config.id, (list = entry.adapter.listSessions()));
        return list;
      },
    });
    const resolved = await Promise.all(tasks.map((task) => this.resolve(task, sessionsOf)));

    // Sesiones abiertas en otros procesos, leídas UNA vez por agente involucrado.
    const externalBusy = new Set<string>();
    const externalDetail = new Map<string, string>();
    const agentsInvolved = new Set(resolved.flatMap((r) => (r.entry && r.sessionKey ? [r.entry.config.id] : [])));
    for (const agentId of agentsInvolved) {
      const entry = this.deps.adapters.get(agentId);
      if (entry?.adapter.busySessions === undefined) continue;
      try {
        for (const [sessionRef, detail] of await entry.adapter.busySessions()) {
          const key = sessionKeyOf(agentId, sessionRef)!;
          externalBusy.add(key);
          externalDetail.set(key, detail);
        }
      } catch (error) {
        // Si no se puede saber, se sigue adelante: bloquear la cola entera por un fallo de detección sería peor.
        this.deps.logger.warn({ err: error, agentId }, 'no se pudo consultar las sesiones abiertas');
      }
    }

    const candidates: PlannerCandidate[] = resolved.map((r) => ({
      taskId: r.task.id,
      projectId: r.task.projectId,
      sessionKey: r.sessionKey,
      programadaAt: r.task.programadaAt,
      ...(r.task.relacionId === null ? {} : { relacion: { id: r.task.relacionId, orden: r.task.relacionOrden ?? 0 } }),
      ...(r.aislada === true ? { aislada: true } : {}),
      ...(r.error === null ? {} : { resolveError: r.error }),
    }));
    // Un candidato hipotético (despacho directo) se evalúa AL FINAL del FIFO, como cualquier tarea recién encolada.
    if (hypothetical !== undefined) candidates.push(hypothetical);
    if (this.deps.budgetExhausted !== undefined && candidates.length > 0) {
      // Si no se puede saber, se sigue adelante: frenar la cola por un fallo de lectura sería peor.
      const sinPresupuesto = await this.deps.budgetExhausted(candidates.map((c) => c.projectId)).catch(() => new Set<string>());
      for (const candidate of candidates) if (sinPresupuesto.has(candidate.projectId)) candidate.sinPresupuesto = true;
    }

    // Grupos de relación con un run en marcha: sus demás tareas esperan su turno.
    const activeRelations = new Set<string>();
    for (const run of active.list()) {
      const activeTask = await uow.repos.tasks.get(run.taskId);
      if (activeTask?.relacionId != null) activeRelations.add(activeTask.relacionId);
    }

    const decisions = planQueue(candidates, {
      activeProjects: active.projects(),
      activeSessions: active.sessions(),
      externalBusySessions: externalBusy,
      activeRelations,
      freeSlots: settings.paralelismo - active.size,
      now,
      paused,
    });

    return { settings, paused, usoDiarioMs, resolved, decisions, externalDetail };
  }

  /** Averigua agente, paso y destino de una tarea encolada; si algo falta, deja el motivo en `error`. */
  private async resolve(task: Task, sessionsOf: (entry: AdapterEntry) => Pick<AgentAdapter, 'listSessions'> = (entry) => entry.adapter): Promise<Resolved> {
    const { uow, adapters } = this.deps;
    const steps = await uow.repos.steps.listByTask(task.id);
    // Se ejecuta el primer paso que todavía no terminó bien (así una reanudación continúa donde quedó).
    const step = steps.find((s) => s.estado !== 'ok') ?? null;
    const fail = (error: string): Resolved => ({ task, step, entry: null, target: null, sessionKey: null, error });

    if (step === null) {
      return fail(steps.length === 0 ? 'La tarea no tiene agente configurado.' : 'Todos los pasos de la tarea ya terminaron.');
    }
    const aislada = task.aislar && (this.deps.worktrees === undefined || (await this.deps.worktrees.isIsolated(task)));
    if (aislada && this.deps.worktrees === undefined) return fail('Las copias de trabajo no están disponibles: quitale «Aislar» a la tarea.');
    const clave = aislada ? `tarea:${task.id}` : `proyecto:${task.projectId}`;
    if (isVerification(step)) {
      const comandos = verificationCommands(task.componentIds, await uow.repos.components.listByProject(task.projectId));
      if (comandos.length === 0) return fail('Ningún componente de la tarea tiene un comando de verificación: cargalo en Proyectos → Componentes o quitá el paso.');
      const target: ExecutionTarget = { cwd: comandos[0]!.cwd, sessionRef: null, claveSerializacion: clave, origen: 'componente' };
      return { task, step, entry: null, target, sessionKey: null, error: null, comandos, ...(aislada ? { aislada } : {}) };
    }
    const entry = adapters.get(step.agentId) ?? null;
    if (entry === null) return fail(`El agente "${step.agentId}" no está disponible.`);

    try {
      let effective = await this.correctionStep(step, sessionsOf(entry));
      if (aislada) {
        // Ni sesión vinculada ni carpeta del proyecto: la copia se crea al lanzar. Solo se continúa una sesión que el
        // paso ya trae (corrección o cambios pedidos), y al lanzar se comprueba que haya nacido en la copia.
        const target: ExecutionTarget = { cwd: '(copia de trabajo)', sessionRef: effective.sessionRef ?? null, claveSerializacion: clave, origen: 'componente' };
        return { task, step: effective, entry, target, sessionKey: effective.fork ? null : sessionKeyOf(step.agentId, target.sessionRef), error: null, aislada };
      }
      if (task.planId !== null && effective.sessionRef === null) effective = { ...effective, sessionRef: await this.phaseSession(task, step.agentId, sessionsOf(entry)), fork: false };
      const target = await resolveTarget({ repos: uow.repos, adapter: sessionsOf(entry) }, task, effective, { vinculo: task.planId === null });
      return { task, step: effective, entry, target, sessionKey: effective.fork ? null : sessionKeyOf(step.agentId, target.sessionRef), error: null };
    } catch (error) {
      return fail(error instanceof NotFoundError || error instanceof Error ? error.message : String(error));
    }
  }

  /**
   * Un paso que se repite para corregir lo que marcó una verificación CONTINÚA la sesión de su última ejecución (el
   * agente ya sabe qué hizo), si el agente todavía la lista; si no, va a donde iría cualquier paso. Nunca en copia:
   * la sesión de esa ejecución ya es la propia del paso.
   */
  private async correctionStep(step: TaskStep, adapter: Pick<AgentAdapter, 'listSessions'>): Promise<TaskStep> {
    if (step.correccion === null) return step;
    const runs = await this.deps.uow.repos.runs.listByTask(step.taskId);
    const candidate = [...runs].reverse().find((r) => r.stepId === step.id && r.sessionRef !== null)?.sessionRef ?? null;
    if (candidate === null) return step;
    const listed = (await adapter.listSessions().catch(() => [])).some((s) => s.sessionRef === candidate);
    return listed ? { ...step, sessionRef: candidate, fork: false } : step;
  }

  /**
   * La sesión de una fase de un plan para este agente: la última que usó en una tarea de la misma fase, si todavía la
   * lista. null en la primera (arranca una nueva): cada fase empieza con el contexto limpio. Las aisladas no cuentan:
   * su sesión vive en una copia que se borra.
   */
  private async phaseSession(task: Task, agentId: string, adapter: Pick<AgentAdapter, 'listSessions'>): Promise<string | null> {
    const { repos } = this.deps.uow;
    const hermanas = (await repos.tasks.listByPlans([task.planId!])).filter((x) => x.planFase === task.planFase && !x.aislar);
    const runs = (await Promise.all(hermanas.map((x) => repos.runs.listByTask(x.id)))).flat().filter((r) => r.agentId === agentId && r.sessionRef !== null);
    if (runs.length === 0) return null;
    const last = runs.reduce((a, b) => (b.startedAt >= a.startedAt ? b : a)).sessionRef!;
    return (await adapter.listSessions().catch(() => [])).some((s) => s.sessionRef === last && s.cwd !== '') ? last : null;
  }

  /**
   * Deja lista la copia de trabajo de una tarea aislada y traduce a ella las carpetas: los componentes que la tarea
   * toca pasan a su ruta dentro de la copia (los demás quedan donde están, de consulta).
   */
  private async isolate(item: Resolved & { target: ExecutionTarget }): Promise<{ components: ProjectComponent[]; target: ExecutionTarget; vigilar: string[] }> {
    const { task, entry } = item;
    const worktrees = this.deps.worktrees!;
    const all = await this.deps.uow.repos.components.listByProject(task.projectId);
    const declared = all.filter((c) => task.componentIds.includes(c.id));
    const { components: mapped } = await worktrees.prepare(task, declared.length > 0 ? declared : all, { conCambios: task.planId !== null });
    const byId = new Map(mapped.map((c) => [c.id, c]));
    const chosen = task.componentIds.map((id) => byId.get(id)).find((c) => c !== undefined) ?? mapped[0]!;
    // Una sesión solo se continúa si vive en la copia: una de la carpeta del proyecto seguiría trabajando ahí.
    let sessionRef = item.target.sessionRef;
    let cwd = chosen.cwd;
    if (sessionRef !== null) {
      const session = entry === null ? undefined : (await entry.adapter.listSessions().catch(() => [])).find((s) => s.sessionRef === sessionRef);
      if (session !== undefined && (await worktrees.owns(task.id, session.cwd))) cwd = session.cwd;
      else sessionRef = null;
    }
    return {
      components: all.map((c) => byId.get(c.id) ?? c),
      target: { ...item.target, cwd, sessionRef },
      vigilar: mapped.map((c) => c.cwd),
    };
  }

  /** Lanza un paso de verificación: sin agente ni prompt, corre los comandos de los componentes de la tarea. */
  private async launchVerification(settings: Settings, item: Resolved & { step: TaskStep; target: ExecutionTarget; comandos: VerificationCommand[]; vigilar?: string[] }): Promise<void> {
    const project = await this.deps.uow.repos.projects.get(item.task.projectId);
    await this.deps.executor.launch({
      task: item.task,
      step: item.step,
      entry: verificationEntry({ commands: item.comandos, timeoutMs: settings.verificacionTimeoutMin * MS_PER_MINUTE }),
      target: item.target,
      proyectoNombre: project?.nombre ?? '?',
      prompt: describeVerification(item.comandos),
      modelo: item.step.modelo,
      esfuerzo: null,
      budgetUsd: null,
      autoApprove: [],
      // Sin colores ni modo interactivo: la salida va a una consola web y, si falla, al prompt de un agente.
      env: buildAgentEnv(this.deps.processEnv, { set: { CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' } }),
      knownSecrets: [...new Set(this.deps.secrets?.() ?? [])].filter((v) => v !== ''),
      fork: false,
      permisos: null,
      interactive: false,
      maxVueltas: settings.verificacionVueltas,
      ...(item.vigilar === undefined ? {} : { aislada: { vigilar: item.vigilar } }),
    });
  }

  private async launch(settings: Settings, item: Resolved): Promise<void> {
    const { uow } = this.deps;
    const { task, step, entry } = item;
    if (step === null || item.target === null) return; // imposible: el planificador ya lo descartó como error
    let isolated: Awaited<ReturnType<Worker['isolate']>> | null = null;
    if (item.aislada === true) {
      try {
        isolated = await this.isolate({ ...item, target: item.target });
      } catch (error) {
        // Sin copia no se corre en la carpeta del proyecto «por las dudas»: la tarea falla con el motivo a la vista.
        await this.deps.executor.failWithoutRunning(task, step, step.agentId, error instanceof Error ? error.message : String(error));
        return;
      }
    }
    const target = isolated?.target ?? item.target;
    if (item.comandos !== undefined) {
      const comandos = isolated === null ? item.comandos : verificationCommands(task.componentIds, isolated.components);
      return this.launchVerification(settings, { ...item, step, target: comandos[0] === undefined ? target : { ...target, cwd: comandos[0].cwd }, comandos, ...(isolated === null ? {} : { vigilar: isolated.vigilar }) });
    }
    if (entry === null) return; // imposible: el planificador ya lo descartó como error

    const [project, components, template, autoApprove] = await Promise.all([
      uow.repos.projects.get(task.projectId),
      isolated?.components ?? uow.repos.components.listByProject(task.projectId),
      uow.repos.roleTemplates.get(step.rol),
      uow.repos.policies.resolve(step.agentId, task.projectId),
    ]);

    const access =
      settings.componentesLectura && entry.adapter.capabilities.leerOtrasCarpetas === true ? componentAccess(task, components, target.cwd) : { trabajo: [], lectura: [] };

    const adjuntos = (await this.deps.attachments?.(task.id).catch(() => null)) ?? null;
    const puedeLeer = entry.adapter.capabilities.leerOtrasCarpetas === true;
    const plan = task.planId === null ? null : ((await this.deps.planContext?.(task, components, puedeLeer).catch(() => null)) ?? null);
    const rutas = [...(adjuntos?.rutas ?? []), ...(plan?.adjuntos ?? [])];
    const envKey = resolveConnection(entry.config).auth.envKey;
    const passthrough = envKey === undefined ? [] : [envKey];
    const spec: LaunchSpec = {
      task,
      step,
      entry,
      target,
      proyectoNombre: project?.nombre ?? '?',
      prompt: buildPrompt({
        task,
        step,
        template: template?.plantilla ?? null,
        projectComponents: components,
        cwd: target.cwd,
        handoff: await this.handoffFor(task, step, settings),
        contexto: settings.obsidianContexto && project !== null ? await projectContext(settings.obsidianVault, project.nombre, noteApp(settings.notasApp)).catch(() => null) : null,
        // Solo al arrancar una sesión nueva: una que continúa (o su copia) ya tiene ese historial.
        memoria:
          settings.memoriaContexto && target.sessionRef === null && this.deps.memoryContext !== undefined
            ? await this.deps.memoryContext(task.projectId).catch(() => null)
            : null,
        mapa:
          task.usarMapa && target.sessionRef === null && this.deps.mapContext !== undefined
            ? await this.deps.mapContext(affectedComponents(task, components)).catch(() => null)
            : null,
        plan: plan?.texto ?? null,
        ...(rutas.length === 0 ? {} : { adjuntos: rutas }),
        lecciones: settings.leccionesContexto && this.deps.lessonContext !== undefined ? await this.deps.lessonContext(task.projectId).catch(() => null) : null,
        lectura: access.lectura,
        // Solo en el último paso: los anteriores le pasan su respuesta al siguiente, que no tiene que recibir esto.
        // Solo en el último paso de AGENTE (una verificación después no cuenta): los anteriores le pasan su respuesta al siguiente.
        sugerencias: task.pedirSugerencias && (await uow.repos.steps.listByTask(task.id)).every((s) => s.orden <= step.orden || isVerification(s)),
        veredicto: isReview(step),
      }),
      directoriosAdicionales: access.trabajo.map((c) => c.cwd),
      // La carpeta de adjuntos está fuera del proyecto: se le abre en solo lectura a quien sabe acotar carpetas.
      directoriosLectura: [...access.lectura.map((c) => c.cwd), ...(adjuntos !== null && puedeLeer ? [adjuntos.dir] : []), ...(puedeLeer ? (plan?.carpetas ?? []) : [])],
      modelo: step.modelo,
      esfuerzo: step.esfuerzo,
      budgetUsd: step.budgetUsd,
      autoApprove,
      env: buildAgentEnv(this.deps.processEnv, { passthrough }),
      knownSecrets: [
        ...new Set([...passthrough.map((name) => this.deps.processEnv[name]), ...(this.deps.secrets?.() ?? [])].filter((v): v is string => v !== undefined && v !== '')),
      ],
      fork: step.fork,
      permisos: step.permisos,
      interactive: entry.adapter.capabilities.aprobacionInteractiva && settings.aprobacionInteractiva,
      ...(isReview(step) ? { maxVueltas: settings.revisionVueltas } : {}),
      ...(isolated === null ? {} : { aislada: { vigilar: isolated.vigilar } }),
      ...(task.planId === null ? {} : { sinVinculo: true }),
    };
    await this.deps.executor.launch(spec);
  }

  /**
   * Lo que el paso recibe del anterior (resumen, archivos tocados y diff acotado). Vacío en el primer paso.
   * Se arma al lanzar —no al terminar el anterior— para que una reanudación tras un reintento también lo reciba.
   */
  private async handoffFor(task: Task, step: TaskStep, settings: Settings): Promise<string> {
    const { uow, artifacts } = this.deps;
    const steps = await uow.repos.steps.listByTask(task.id);
    // El paso anterior de AGENTE: una verificación en el medio no tiene resumen ni cambios que pasar.
    const previous = [...steps].reverse().find((s) => s.orden < step.orden && s.estado === 'ok' && !isVerification(s));
    if (previous === undefined) return '';

    const runs = await uow.repos.runs.listByTask(task.id);
    const run = [...runs].reverse().find((r) => r.stepId === previous.id && r.estado === 'ok');
    const cambios = run === undefined || artifacts === undefined ? null : await artifacts.load(run.id);
    const verificado = steps.some((s) => s.orden > previous.orden && s.orden < step.orden && isVerification(s) && s.estado === 'ok');
    return buildHandoff({
      verificado,
      anterior: { orden: previous.orden, total: steps.length, rol: previous.rol, agentId: previous.agentId },
      resumen: run?.resumen ?? null,
      cambios,
      maxLineas: settings.handoffMaxLineas,
      knownSecrets: this.deps.secrets?.() ?? [],
    });
  }
}
