import { MCP_ESCRITURA_PRODUCCION, mcpPromptNote, type ConnectionsService } from './connections';
import {
  facturacionOf,
  isReview,
  isVerification,
  loopTarget,
  readVerdict,
  reviewFeedback,
  redactDeep,
  redactSecrets,
  sessionKeyOf,
  type DispatchRequest,
  type PermisoModo,
  type PermissionAsk,
  type Logger,
  type Run,
  type RunEvent,
  type RunEstado,
  type StepEstado,
  type RunChanges,
  type Task,
  type TaskEstado,
  type TaskStep,
  type UnitOfWork,
} from '@aisd/core';
import type { RunEventBus } from '../events/bus';
import type { ActiveRun, ActiveRuns } from './active-runs';
import type { AdapterEntry } from './adapters';
import { isFinishedCurrentRun } from './execution-runs';
import type { ApprovalService } from './approval-service';
import { EMPTY_BASELINE, type Baseline, type RunArtifacts } from './run-artifacts';
import type { ExecutionTarget } from './targets';
import type { MechanicalEntry } from './verification';

export interface LaunchSpec {
  task: Task;
  /** Paso que se ejecuta; null para tareas sin pipeline. */
  step: TaskStep | null;
  /** El agente que ejecuta el paso o, en un paso de verificación, quien corre sus comandos. */
  entry: AdapterEntry | MechanicalEntry;
  target: ExecutionTarget;
  proyectoNombre: string;
  prompt: string;
  directoriosAdicionales?: readonly string[];
  directoriosLectura?: readonly string[];
  modelo: string;
  esfuerzo: string | null;
  budgetUsd: number | null;
  autoApprove: readonly string[];
  /** Entorno COMPLETO del proceso hijo, ya construido desde cero. */
  env: Readonly<Record<string, string>>;
  /** Valores secretos conocidos (variables declaradas del agente) para redactar de lo que se persiste. */
  knownSecrets: readonly string[];
  /** Continuar en una copia de la sesión. */
  fork: boolean;
  /** Modo de permisos del run; null = manual. */
  permisos: PermisoModo | null;
  /** Preguntar a la persona por las herramientas no aprobadas (en vez de denegarlas de plano). */
  interactive: boolean;
  /** En un paso de verificación: cuántas veces puede devolverle el trabajo al agente si falla (ajuste `verificacionVueltas`). */
  maxVueltas?: number;
  /**
   * La tarea corre en su copia de trabajo: carpetas que se vigilan para el diff (las de la copia, no las del proyecto).
   * Con esto la sesión nueva NO queda vinculada al proyecto (vive en una carpeta que se va a borrar) ni toma su candado.
   */
  aislada?: { vigilar: readonly string[] };
  /** Una sesión nueva no pasa a ser la vinculada al proyecto (tareas de un plan: su sesión es la de la fase). */
  sinVinculo?: boolean;
}

export interface Outcome {
  run: Extract<RunEstado, 'ok' | 'fallo' | 'cancelado'>;
  step: Extract<StepEstado, 'ok' | 'fallo' | 'cancelado'>;
  task: Extract<TaskEstado, 'hecha' | 'fallida' | 'revision' | 'encolada'>;
}

export const TIMEOUT_ERROR = 'tiempo excedido';

/**
 * Cómo terminan run, paso y tarea según lo que pasó. Pura, para poder probar cada caso:
 *  - ok limpio → hecha. Pero si hubo permisos denegados, el agente pudo no terminar lo pedido → Revisión.
 *  - cancelado (por la persona, por presupuesto o por apagado) o tiempo excedido → Revisión: hay trabajo
 *    parcial que alguien tiene que mirar antes de decidir.
 *  - cualquier otro fallo → fallida.
 *  - ok limpio con pasos pendientes (pipeline) → la tarea vuelve a la cola para el paso siguiente. Una tarea con
 *    permisos denegados NO sigue: el siguiente paso trabajaría sobre algo que pudo quedar a medias.
 *  - ok limpio en el último paso de una tarea que pide revisión (`revisar`: la marcó la persona y algún run cambió
 *    archivos) → Revisión, para aprobar los cambios o pedir otros, en vez de Hecha.
 *  - un revisor que pide cambios (`cambios`): el run y el paso terminaron bien, pero si puede devolver el trabajo
 *    (`devolver`) la tarea vuelve a la cola para corregir; si no, Revisión, para que decida una persona.
 *  - una verificación que falla (`verificacion`): si puede devolver el trabajo al agente (`devolver`), la tarea vuelve
 *    a la cola para que lo corrija; si no (sin vueltas, sin agente antes), Revisión: el trabajo está hecho y alguien
 *    tiene que decidir, no es una tarea fallida.
 */
export function classifyOutcome(input: {
  ok: boolean;
  error?: string | undefined;
  cancelled: boolean;
  denegaciones: number;
  hasNext?: boolean | undefined;
  revisar?: boolean | undefined;
  verificacion?: boolean | undefined;
  devolver?: boolean | undefined;
  /** El paso es una revisión y su veredicto pide cambios. */
  cambios?: boolean | undefined;
}): Outcome {
  if (input.ok) {
    if (input.denegaciones > 0) return { run: 'ok', step: 'ok', task: 'revision' };
    if (input.cambios === true) return { run: 'ok', step: 'ok', task: input.devolver === true ? 'encolada' : 'revision' };
    if (input.hasNext === true) return { run: 'ok', step: 'ok', task: 'encolada' };
    return { run: 'ok', step: 'ok', task: input.revisar === true ? 'revision' : 'hecha' };
  }
  if (input.cancelled) return { run: 'cancelado', step: 'cancelado', task: 'revision' };
  if (input.error === TIMEOUT_ERROR) return { run: 'fallo', step: 'fallo', task: 'revision' };
  if (input.verificacion === true) return { run: 'fallo', step: 'fallo', task: input.devolver === true ? 'encolada' : 'revision' };
  return { run: 'fallo', step: 'fallo', task: 'fallida' };
}

export interface ExecutorDeps {
  uow: UnitOfWork;
  bus: RunEventBus;
  logger: Logger;
  active: ActiveRuns;
  /** Dónde se guardan el diff y el resumen de cambios de cada run (handoff). Omitido = pipelines sin diff. */
  artifacts?: RunArtifacts;
  /** Solicitudes de permiso interactivas; sin esto los agentes deniegan lo no aprobado. */
  approvals?: ApprovalService;
  /** La conexión de base de cada proyecto: una sesión nueva la sincroniza y cada run recibe su MCP. Omitido = sin MCP. */
  connections?: Pick<ConnectionsService, 'syncProject' | 'projectServers'>;
  /** Se invoca cada vez que un run termina: libera recursos, así que la cola debe reevaluarse. */
  /** Avisa que un run terminó (con el run cerrado; null si no se pudo cerrar). */
  onFinished?: (run: Run | null) => void;
  /**
   * Costo de un run cuyo agente informa tokens pero no USD (Codex), calculado con una lista de precios. undefined = no
   * se puede calcular (modelo sin precio): el run queda sin costo, nunca con uno inventado.
   */
  estimateCost?: (run: Run, uso: Uso) => Promise<number | undefined>;
  /** El agente de respaldo del paso (configurado en su agente) y con qué correría; null = no tiene o no está disponible. */
  fallback?: (step: TaskStep) => StepFallback | null;
}

export interface StepFallback {
  agentId: string;
  modelo: string;
  esfuerzo: string | null;
  permisos: PermisoModo | null;
}

type Fin = Extract<RunEvent, { tipo: 'fin' }>;
export type Uso = Extract<RunEvent, { tipo: 'uso' }>;

export class RunExecutor {
  private readonly settled = new Set<Promise<void>>();

  constructor(private readonly deps: ExecutorDeps) {}

  /** Resuelve cuando terminan todos los runs lanzados (cierre ordenado y tests). */
  async drain(): Promise<void> {
    while (this.settled.size > 0) await Promise.allSettled([...this.settled]);
  }

  /**
   * Arranca un run. Atómico: tarea `encolada → ejecutando`, paso → `corriendo` y creación del run ocurren en
   * una sola transacción. Si otro actor cambió la tarea entre la decisión y este punto (p. ej. la persona la
   * desencoló), la transición falla con StaleStateError / InvalidTransitionError y NO se crea nada.
   */
  async launch(spec: LaunchSpec): Promise<Run> {
    const { uow } = this.deps;
    const { task, step, entry, target } = spec;
    const mecanico = 'mecanico' in entry;
    // Solo una sesión nueva vuelve a mirar el `.env`: en una que sigue, la conexión es la que ya tenía.
    if (target.sessionRef === null && !mecanico && spec.aislada === undefined) await this.deps.connections?.syncProject(task.projectId).catch((error: unknown) => this.deps.logger.warn({ err: error, projectId: task.projectId }, 'no se pudieron sincronizar las conexiones'));
    const mcpServers = entry.adapter.capabilities.mcpPorRun === true ? await this.deps.connections?.projectServers(task.projectId).catch(() => undefined) : undefined;
    // Pedir "copia" sin ninguna sesión que copiar equivale a una sesión nueva normal.
    const fork = spec.fork && target.sessionRef !== null;
    // Se anota al crear el run: la conexión del agente (suscripción o API) puede cambiar después.
    const facturacion = mecanico ? null : facturacionOf(entry.config);

    // Una sesión que sigue ya sabe qué base tiene; a una nueva se le dice una vez.
    const prompt = target.sessionRef === null && mcpServers !== undefined ? `${spec.prompt}${mcpPromptNote(mcpServers)}` : spec.prompt;

    const run = await uow.transaction(async (tx) => {
      await tx.tasks.transition(task.id, 'ejecutando');
      if (step !== null) {
        // Un paso que ya corrió y no terminó bien vuelve a pendiente antes de reintentarse.
        if (step.estado !== 'pendiente') await tx.steps.transition(step.id, 'pendiente');
        await tx.steps.transition(step.id, 'corriendo');
      }
      return tx.runs.create({
        taskId: task.id,
        agentId: entry.config.id,
        cwd: target.cwd,
        modelo: spec.modelo,
        claveSerializacion: target.claveSerializacion,
        ...(facturacion === null ? {} : { facturacion }),
        // El prompt EXACTO que recibe el agente, para el historial del proyecto (redactado como todo lo que se persiste).
        prompt: redactSecrets(prompt, spec.knownSecrets),
        ...(step === null ? {} : { stepId: step.id }),
        ...(target.sessionRef === null ? {} : { sessionRef: target.sessionRef }),
        ...(spec.esfuerzo === null ? {} : { esfuerzo: spec.esfuerzo }),
      });
    });

    // Foto del árbol de trabajo ANTES de que el agente toque nada: el diff del handoff se mide contra ella.
    const bases = await this.snapshotBefore(run, task, target.cwd, spec.aislada?.vigilar);

    const request: DispatchRequest = {
      cwd: target.cwd,
      prompt,
      modelo: spec.modelo,
      autoApprove: spec.autoApprove,
      // Siempre, tenga o no MCP propios: el de escritura de producción puede llegar por la configuración de Claude Code.
      mcpConAprobacion: [MCP_ESCRITURA_PRODUCCION],
      env: spec.env,
      ...(spec.directoriosAdicionales === undefined || spec.directoriosAdicionales.length === 0 ? {} : { directoriosAdicionales: spec.directoriosAdicionales }),
      ...(mcpServers === undefined || Object.keys(mcpServers).length === 0 ? {} : { mcpServers }),
      ...(spec.directoriosLectura === undefined || spec.directoriosLectura.length === 0 ? {} : { directoriosLectura: spec.directoriosLectura }),
      ...(spec.esfuerzo === null ? {} : { esfuerzo: spec.esfuerzo }),
      ...(spec.budgetUsd === null ? {} : { budgetUsd: spec.budgetUsd }),
      ...(spec.permisos === null ? {} : { permisos: spec.permisos }),
      ...(target.sessionRef === null ? {} : { sessionRef: target.sessionRef }),
      ...(fork ? { fork: true } : {}),
      ...(spec.interactive && this.deps.approvals !== undefined
        ? {
            // Lo que se le muestra a la persona (y se guarda) pasa antes por el redactor de secretos.
            onPermissionRequest: (ask: PermissionAsk) => this.deps.approvals!.request(run.id, redactDeep(ask, spec.knownSecrets)),
          }
        : {}),
    };

    let handle: ActiveRun['handle'];
    try {
      handle = entry.adapter.dispatch(request);
    } catch (error) {
      // dispatch puede rechazar de forma síncrona (validación del adaptador): el run no llegó a correr.
      await this.close(run, task.id, step, { ok: false, error: errorMessage(error), cancelled: false, uso: null, denegaciones: 0, maxVueltas: 0 });
      throw error;
    }

    const active: ActiveRun = {
      runId: run.id,
      taskId: task.id,
      titulo: task.titulo,
      projectId: task.projectId,
      proyectoNombre: spec.proyectoNombre,
      agentId: entry.config.id,
      sessionKey: fork ? null : sessionKeyOf(entry.config.id, target.sessionRef),
      sessionRef: target.sessionRef,
      startedAt: run.startedAt,
      ...(spec.aislada === undefined ? {} : { aislada: true }),
      handle,
      cancelReason: null,
    };
    this.deps.active.add(active);

    const work = this.execute(run, { ...spec, fork }, active, bases)
      // El cierre (leer el run, clasificar, persistir) corre fuera del try de `execute`: si la base falla ahí, el run
      // queda `corriendo` y `recoverOrphanRuns` lo cierra al reiniciar. Sin este catch, el rechazo apagaba el servidor.
      .catch((error: unknown) => this.deps.logger.error({ err: error, runId: run.id }, 'falló el cierre del run; queda para la recuperación de huérfanos'))
      .finally(() => this.settled.delete(work));
    this.settled.add(work);
    return run;
  }

  /** Directorios cuyos repositorios git se vigilan para el handoff: los componentes declarados (o todos los del proyecto). */
  private async snapshotBefore(run: Run, task: Task, runCwd: string, vigilar?: readonly string[]): Promise<Baseline> {
    const { artifacts, uow, logger } = this.deps;
    if (artifacts === undefined) return EMPTY_BASELINE;
    try {
      const components = vigilar === undefined ? await uow.repos.components.listByProject(task.projectId) : [];
      const declared = components.filter((c) => task.componentIds.includes(c.id));
      const watched = vigilar ?? (declared.length > 0 ? declared : components).map((c) => c.cwd);
      const baseline = await artifacts.snapshot(watched.length > 0 ? watched : [runCwd]);
      if (baseline.bases.length > 0) await uow.repos.runs.setGitBaseRef(run.id, JSON.stringify(baseline.bases));
      return baseline;
    } catch (error) {
      // Sin foto no hay diff, pero el run se ejecuta igual: el handoff es una ayuda, no un requisito.
      logger.warn({ err: error, runId: run.id }, 'no se pudo fotografiar el árbol de trabajo; el run no tendrá diff');
      return EMPTY_BASELINE;
    }
  }

  private async captureChanges(run: Run, baseline: Baseline): Promise<RunChanges | null> {
    const { artifacts, logger } = this.deps;
    if (artifacts === undefined) return null;
    try {
      return await artifacts.capture(run.id, baseline);
    } catch (error) {
      logger.warn({ err: error, runId: run.id }, 'no se pudo calcular el diff del run');
      return null;
    }
  }

  /**
   * Detiene un run. Primero se vence lo que esté esperando un permiso: el agente recibe un "deny" y puede
   * atender la interrupción (sin esto quedaría bloqueado esperando una respuesta que nadie va a dar).
   */
  private async stopRun(active: ActiveRun, motivo: string): Promise<void> {
    await this.deps.approvals?.expireRun(active.runId, `run cancelado: ${motivo}`).catch(() => undefined);
    await active.handle.cancel(motivo);
  }

  /** Cancela un run activo. Si ya terminó (o nunca existió) no hace nada y devuelve false. */
  async cancel(runId: string, motivo: string): Promise<boolean> {
    const active = this.deps.active.get(runId);
    if (active === undefined) return false;
    active.cancelReason ??= motivo;
    await this.stopRun(active, motivo);
    return true;
  }

  /**
   * Una tarea que no se puede ejecutar (agente desconocido, sin destino…) igual deja un run fallido con el
   * motivo: así la persona ve POR QUÉ no arrancó, en vez de que la tarea simplemente desaparezca de la cola.
   */
  async failWithoutRunning(task: Task, step: TaskStep | null, agentId: string, error: string): Promise<Run> {
    const { uow, bus } = this.deps;
    const finished = await uow.transaction(async (tx) => {
      await tx.tasks.transition(task.id, 'ejecutando');
      if (step !== null) {
        if (step.estado !== 'pendiente') await tx.steps.transition(step.id, 'pendiente');
        await tx.steps.transition(step.id, 'corriendo');
      }
      const run = await tx.runs.create({
        taskId: task.id,
        agentId,
        cwd: '(sin resolver)',
        modelo: step?.modelo ?? '-',
        claveSerializacion: `proyecto:${task.projectId}`,
        ...(step === null ? {} : { stepId: step.id }),
      });
      await tx.runEvents.append(run.id, [{ tipo: 'fin', payload: { tipo: 'fin', ok: false, error } satisfies Fin }]);
      const done = await tx.runs.finish(run.id, 'fallo', { error });
      if (step !== null) {
        await tx.steps.transition(step.id, 'fallo');
        for (const rest of (await tx.steps.listByTask(task.id)).filter((s) => s.orden > step.orden && s.estado === 'pendiente')) {
          await tx.steps.transition(rest.id, 'saltado');
        }
      }
      await tx.tasks.transition(task.id, 'fallida');
      return done;
    });
    bus.publish(finished.id, { type: 'run', run: finished });
    return finished;
  }

  private async execute(run: Run, spec: LaunchSpec, active: ActiveRun, bases: Baseline): Promise<void> {
    const { uow, bus, logger } = this.deps;
    let fin: Fin | null = null;
    // Último mensaje completo del agente: es la respuesta final si el agente no la informa en su `fin`.
    let lastText: string | undefined;
    let uso: Uso | null = null;
    let cambios: RunChanges | null;

    try {
      active.handle.sessionRef
        .then(async (sessionRef) => {
          await uow.repos.runs.setSessionRef(run.id, sessionRef);
          // Una sesión NUEVA queda vinculada al proyecto para los próximos despachos. Una copia (fork) no:
          // la sesión "principal" del proyecto sigue siendo la original.
          if (spec.target.sessionRef === null && !spec.fork && spec.aislada === undefined && spec.sinVinculo !== true) {
            await uow.repos.bindings.bind({ agentId: run.agentId, projectId: spec.task.projectId, sessionRef, cwd: run.cwd });
          }
        })
        .catch((error: unknown) => {
          // Que el run falle antes de informar sesión es esperable; cualquier otro error sí se registra.
          if (!(error instanceof Error && /sin informar una sesión/.test(error.message))) {
            logger.warn({ err: error, runId: run.id }, 'no se pudo registrar la sesión del run');
          }
        });

      for await (const event of active.handle.events) {
        const safe = redactDeep(event, spec.knownSecrets);
        const [row] = await uow.repos.runEvents.append(run.id, [{ tipo: safe.tipo, payload: safe }]);
        if (row !== undefined) bus.publish(run.id, { type: 'event', row });

        // El resumen y el error finales también se persisten (y el resumen viaja al paso siguiente): van redactados.
        if (event.tipo === 'fin') fin = safe as Fin;
        if (safe.tipo === 'texto' && !safe.parcial && safe.texto.trim() !== '') lastText = safe.texto;
        if (event.tipo === 'uso') {
          uso = event;
          // Imposición GENÉRICA del presupuesto: no depende de que el agente tenga un tope nativo.
          if (spec.budgetUsd !== null && event.costoUsd !== undefined && event.costoUsd > spec.budgetUsd && active.cancelReason === null) {
            active.cancelReason = `presupuesto excedido ($${spec.budgetUsd})`;
            void this.stopRun(active, active.cancelReason).catch(() => undefined);
          }
        }
      }
    } catch (error) {
      logger.error({ err: error, runId: run.id }, 'falló el procesamiento del run');
      fin = { tipo: 'fin', ok: false, error: `error interno: ${errorMessage(error)}` };
    } finally {
      // El diff se mide ANTES de soltar el candado del proyecto: mientras el run figura activo nadie más puede
      // tocar el árbol de trabajo, así que lo que se mide es exactamente lo que hizo este run.
      cambios = await this.captureChanges(run, bases);
      // Si el run termina con permisos pendientes (no debería), nadie queda esperándolos.
      await this.deps.approvals?.expireRun(run.id, 'el run terminó').catch(() => undefined);
      this.deps.active.remove(run.id);
    }

    const finalFin: Fin = fin ?? { tipo: 'fin', ok: false, error: 'el run terminó sin resultado' };
    const current = await uow.repos.runs.get(run.id);
    await this.close(run, spec.task.id, spec.step, {
      ok: finalFin.ok,
      error: finalFin.error,
      resumen: finalFin.resumen !== undefined && finalFin.resumen.trim() !== '' ? finalFin.resumen : lastText,
      cancelled: active.cancelReason !== null,
      cancelReason: active.cancelReason,
      uso,
      denegaciones: current?.denegaciones ?? 0,
      exitCode: finalFin.exitCode,
      maxVueltas: spec.maxVueltas ?? 0,
      revisar: spec.task.revisarCambios && (await this.taskChangedFiles(spec.task.id, run.id, cambios)),
    });
  }

  /**
   * Si la tarea dejó cambios para revisar: este run o alguno anterior de la ejecución actual (los que siguen ligados a
   * un paso; los de antes de «Empezar de nuevo» quedan con `stepId` en null).
   */
  private async taskChangedFiles(taskId: string, runId: string, current: RunChanges | null): Promise<boolean> {
    if (current !== null && current.repos.length > 0) return true;
    const { artifacts, uow } = this.deps;
    if (artifacts === undefined) return false;
    for (const previous of await uow.repos.runs.listByTask(taskId)) {
      if (previous.id === runId || !isFinishedCurrentRun(previous)) continue;
      if (((await artifacts.load(previous.id))?.repos.length ?? 0) > 0) return true;
    }
    return false;
  }

  private async estimateCost(run: Run, uso: Uso): Promise<number | undefined> {
    if (this.deps.estimateCost === undefined) return undefined;
    // Un fallo al calcular no puede impedir cerrar el run: queda sin costo.
    return this.deps.estimateCost(run, uso).catch((error: unknown) => {
      this.deps.logger.warn({ err: error, runId: run.id }, 'no se pudo calcular el costo del run');
      return undefined;
    });
  }

  /** Cierra run, paso y tarea de forma atómica y avisa a los suscriptores y a la cola. */
  private async close(
    run: Run,
    taskId: string,
    step: TaskStep | null,
    result: {
      ok: boolean;
      error?: string | undefined;
      resumen?: string | undefined;
      cancelled: boolean;
      cancelReason?: string | null;
      uso: Uso | null;
      denegaciones: number;
      revisar?: boolean;
      /** Código de salida que informó el run (las verificaciones lo usan para saber que el comando corrió y falló). */
      exitCode?: number | undefined;
      maxVueltas: number;
    },
  ): Promise<void> {
    const { uow, bus, logger } = this.deps;
    const failure = result.ok ? undefined : (result.cancelled && result.cancelReason ? `cancelado: ${result.cancelReason}` : result.error);
    // Fuera de la transacción: el cálculo puede leer la lista de precios de la base.
    const costoUsd = result.uso === null ? undefined : (result.uso.costoUsd ?? (await this.estimateCost(run, result.uso)));

    let closedRun: Run | null = null;
    try {
      const closed = await uow.transaction(async (tx) => {
        // Pasos que siguen en el pipeline: se leen DENTRO de la transacción para decidir con el estado real.
        const all = step === null ? [] : await tx.steps.listByTask(taskId);
        const pending = step === null ? [] : all.filter((s) => s.orden > step.orden && s.estado === 'pendiente');
        // Una verificación cuyo comando corrió y falló le devuelve el trabajo al paso del agente anterior, mientras le
        // queden vueltas. Un corte, un tiempo excedido o un comando que no arrancó no se arreglan repitiendo al agente.
        const current = step === null ? null : (all.find((s) => s.id === step.id) ?? null);
        const gate = current !== null && isVerification(current) ? current : null;
        // Un revisor que terminó bien y pide cambios también devuelve el trabajo. Sin veredicto legible, el paso
        // cuenta como uno común: no se frena un pipeline por un bloque que el modelo no escribió.
        const review = current !== null && isReview(current) && result.ok && result.denegaciones === 0 ? readVerdict(result.resumen ?? '') : null;
        const cambios = review?.veredicto === 'cambios';
        const failedCheck = gate !== null && !result.ok && !result.cancelled && result.error !== TIMEOUT_ERROR && result.exitCode !== undefined;
        const target = current !== null && (failedCheck || cambios) && current.vueltas < result.maxVueltas ? loopTarget(all, current) : null;
        const correccion = cambios ? reviewFeedback({ orden: current!.orden, agentId: current!.agentId, cambios: review!.cambios }) : (result.resumen ?? result.error ?? 'La verificación falló.');
        const classified = classifyOutcome({ ...result, hasNext: pending.length > 0, verificacion: gate !== null, devolver: target !== null, cambios });
        // Un paso de agente que FALLÓ (no cancelado ni vencido: eso es `revision`) se reintenta una vez con el agente de
        // respaldo. «Una vez» = ningún run de este paso corrió ya con otro agente en la ejecución actual.
        const respaldo =
          classified.task === 'fallida' && current !== null && gate === null && !(await tx.runs.listByTask(taskId)).some((r) => r.stepId === current.id && r.agentId !== current.agentId)
            ? (this.deps.fallback?.(current) ?? null)
            : null;
        const outcome: Outcome = respaldo === null ? classified : { ...classified, task: 'encolada' };
        const error = respaldo === null || failure === undefined ? failure : `${failure} — se reintenta con el agente de respaldo «${respaldo.agentId}».`;
        const finished = await tx.runs.finish(run.id, outcome.run, {
          ...(costoUsd === undefined ? {} : { costoUsd }),
          ...(result.uso?.tokensIn === undefined ? {} : { tokensIn: result.uso.tokensIn }),
          ...(result.uso?.tokensOut === undefined ? {} : { tokensOut: result.uso.tokensOut }),
          ...(result.uso?.cacheLectura === undefined ? {} : { tokensCacheLectura: result.uso.cacheLectura }),
          ...(result.uso?.cacheEscritura === undefined ? {} : { tokensCacheEscritura: result.uso.cacheEscritura }),
          ...(result.uso?.contexto === undefined ? {} : { contextoTokens: result.uso.contexto }),
          ...(result.resumen === undefined ? {} : { resumen: result.resumen }),
          ...(error === undefined ? {} : { error }),
        });
        if (step !== null) await tx.steps.transition(step.id, outcome.step);
        // El paso que se repitió para corregir ya lo hizo: la corrección no vuelve a mandarse.
        if (step !== null && outcome.step === 'ok' && step.correccion !== null) await tx.steps.setCorreccion(step.id, null);
        if (current !== null && target !== null) await tx.steps.loopBack(current.id, target.id, correccion);
        if (current !== null && respaldo !== null) await tx.steps.switchAgent(current.id, respaldo);
        // Si el pipeline no continúa (falló, se canceló, hubo denegaciones…), lo que quedaba no se ejecutó: `saltado`.
        if (outcome.task !== 'encolada') for (const rest of pending) await tx.steps.transition(rest.id, 'saltado');
        await tx.tasks.transition(taskId, outcome.task);
        return finished;
      });
      bus.publish(run.id, { type: 'run', run: closed });
      closedRun = closed;
    } catch (cause) {
      logger.error({ err: cause, runId: run.id }, 'no se pudo cerrar el run');
    } finally {
      this.deps.onFinished?.(closedRun);
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
