import { resolveConnection, uuidv7, type AgentPatch, type Approval, type Logger, type Run, type Settings, type UnitOfWork } from '@aisd/core';
import type { AgentKeyStore } from './config/agent-keys';
import type { RunEventBus } from './events/bus';
import { ActiveRuns } from './services/active-runs';
import { ApprovalService } from './services/approval-service';
import { AgentService } from './services/agent-service';
import { AgentUsageService } from './services/agent-usage';
import type { AdapterEntry } from './services/adapters';
import { RunExecutor } from './services/executor';
import { RunArtifacts } from './services/run-artifacts';
import { TaskCommitService } from './services/task-commit';
import { PolicyService } from './services/policy-service';
import { ReportService } from './services/report-service';
import { recoverOrphanRuns } from './services/recovery';
import { archiveOldDone, compactOldRuns } from './services/retention';
import { RunService } from './services/run-service';
import { SessionService } from './services/session-service';
import { ComponentFilesService } from './services/component-files';
import { ConnectionsService } from './services/connections';
import { ProjectMapService } from './services/project-map';
import { SessionMemoryService } from './services/session-memory';
import { CatalogService, type CatalogFile } from './services/catalog-service';
import { ChangeFeed } from './services/change-feed';
import { ObsidianSync } from './services/obsidian';
import { WebhookNotifier } from './services/webhook';
import { DbAdminService, type DbAdminDeps } from './services/db-admin';
import { HistoryService } from './services/history-service';
import { OpenAiPrices } from './services/openai-prices';
import { backfillBilling, openAiTokens, pricedByOpenAi } from './services/run-billing';
import { LessonService } from './services/lessons';
import { WorktreeService } from './services/worktrees';
import { TaskUndoService } from './services/task-undo';
import { ProjectBudgetService } from './services/project-budget';
import { SearchService } from './services/search';
import { AttachmentService } from './services/attachments';
import { CompetitionService } from './services/competition';
import { PipelineService } from './services/pipelines';
import { PromptImprover } from './services/prompt-improver';
import { SettingsService } from './services/settings-service';
import { TaskService } from './services/task-service';
import { Worker } from './services/worker';

export interface RuntimeDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  bus: RunEventBus;
  logger: Logger;
  processEnv: Readonly<Record<string, string | undefined>>;
  pollMs?: number;
  now?: () => number;
  /** Carpeta donde se guardan el diff y los cambios de cada run. Omitida = los pipelines no pasan diff. */
  artifactsDir?: string;
  /** Dónde se escriben los mapas completos de los componentes (el agente los lee de ahí); omitido = solo viaja el índice. */
  mapsDir?: string;
  /** Dónde se crean las copias de trabajo de las tareas aisladas; omitido = no se pueden ejecutar aisladas. */
  worktreesDir?: string;
  /** Dónde se guardan los archivos adjuntos de las tareas; omitido = sin adjuntos. */
  attachmentsDir?: string;
  /** Guarda ediciones de agentes en `agents.json`; omitido = solo en memoria. */
  persistAgent?: (agentId: string, patch: AgentPatch) => Promise<void>;
  /** Claves de API cargadas desde la pantalla Agentes (cifradas en disco). */
  agentKeys?: AgentKeyStore;
  /**
   * Todos los valores secretos que conoce el servidor (claves de todos los agentes, token de acceso, contraseña de
   * Postgres). Se tachan de todo lo que un run persiste o muestra, no solo la clave del agente que corre.
   */
  secrets?: () => readonly string[];
  /** Secreto con que se firman los avisos por webhook; omitido = sin avisos. */
  webhookSecret?: () => string;
  /** Cada cuánto el feed de cambios relee la base (tests: un valor alto y `poll()` a mano). */
  feedPollMs?: number;
  /** HTTP del mejorador de prompts; se inyecta en tests. */
  fetchFn?: typeof fetch;
  /** Sincroniza `seeds.json` con las ediciones del catálogo; omitido = solo base de datos. */
  catalogFile?: CatalogFile;
  /** ¿Existe esta carpeta? Se inyecta en tests del catálogo. */
  dirExists?: (path: string) => boolean;
  /** Datos del módulo Base de datos (motor activo, rutas, journal de PG); omitido = módulo deshabilitado. */
  dbAdmin?: Omit<DbAdminDeps, 'active' | 'logger'>;
  /** De dónde se descarga la lista de precios de OpenAI (cada día); omitido = no se descarga sola (tests). */
  openAiPricesUrl?: string;
}

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * Raíz de composición del motor: arma el grafo de servicios una sola vez y los conecta entre sí
 * (un run que termina, un ajuste que cambia o una tarea que se encola despiertan a la cola).
 */
export function createRuntime(deps: RuntimeDeps) {
  const { uow, adapters, bus, logger } = deps;
  const active = new ActiveRuns();
  const settings = new SettingsService(uow);

  // El worker y el ejecutor se referencian mutuamente: el ejecutor avisa cuando un run termina.
  let kick: () => void = () => undefined;
  let enqueueDue: (taskId: string) => Promise<unknown> = () => Promise.resolve();
  const artifacts = deps.artifactsDir === undefined ? undefined : new RunArtifacts(deps.artifactsDir, deps.secrets);
  const openAiPrices = new OpenAiPrices({
    uow,
    settings,
    logger,
    ...(deps.openAiPricesUrl === undefined ? {} : { url: deps.openAiPricesUrl }),
    ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });
  const backfill = () => backfillBilling({ uow, adapters, prices: openAiPrices, logger }).catch((error: unknown) => logger.warn({ err: error }, 'no se pudo completar la facturación de los runs anteriores'));
  // La descarga diaria; con precios nuevos, los runs de Codex que habían quedado sin costo se calculan.
  const refreshPrices = async (): Promise<void> => {
    if (deps.openAiPricesUrl === undefined) return;
    await openAiPrices.refreshIfStale().catch((error: unknown) => logger.warn({ err: error }, 'no se pudieron actualizar los precios de OpenAI'));
    await backfill();
  };
  // El aviso de «permiso pendiente» sale por el webhook, que se crea más abajo: ligadura tardía.
  let onPermission: (approval: Approval) => void = () => undefined;
  const approvalService = new ApprovalService({ uow, bus, settings, logger, onRequested: (approval) => onPermission(approval), ...(deps.now === undefined ? {} : { now: deps.now }) });
  // La memoria se crea después (necesita el mejorador de prompts): ligadura tardía, como la cola.
  let afterRun: (run: Run) => void = () => undefined;
  const connections = new ConnectionsService({ uow, logger, ...(deps.now === undefined ? {} : { now: deps.now }) });
  const lessons = new LessonService({ uow, logger, newId: () => uuidv7(), ...(deps.now === undefined ? {} : { now: deps.now }) });
  const attachments = new AttachmentService({ uow, ...(deps.attachmentsDir === undefined ? {} : { root: deps.attachmentsDir }) });
  const budgets = new ProjectBudgetService({ uow, logger, ...(deps.now === undefined ? {} : { now: deps.now }) });
  const worktrees = new WorktreeService({ uow, active, logger, linkNames: async () => (await settings.get()).aislarEnlaces, ...(deps.worktreesDir === undefined ? {} : { root: deps.worktreesDir }) });
  const executor = new RunExecutor({
    connections,
    uow,
    bus,
    logger,
    active,
    approvals: approvalService,
    onFinished: (run) => {
      kick();
      if (run !== null) afterRun(run);
    },
    ...(artifacts === undefined ? {} : { artifacts }),
    fallback: (step) => {
      const fallbackId = adapters.get(step.agentId)?.config.respaldo;
      const entry = fallbackId === undefined || fallbackId === step.agentId ? undefined : adapters.get(fallbackId);
      if (entry === undefined) return null;
      const modelo = entry.config.modeloDefault ?? resolveConnection(entry.config).modelos[0];
      if (modelo === undefined) return null;
      const modos = entry.adapter.capabilities.modosPermiso ?? [];
      const permisos = step.permisos !== null && modos.includes(step.permisos) ? step.permisos : (entry.config.permisosDefault ?? null);
      return { agentId: entry.config.id, modelo, esfuerzo: entry.config.esfuerzoDefault ?? null, permisos };
    },
    estimateCost: async (run, uso) => {
      if (!pricedByOpenAi(adapters.get(run.agentId))) return undefined;
      const tokens = openAiTokens(uso);
      return tokens === null ? undefined : ((await openAiPrices.costOf(run.modelo, tokens)) ?? undefined);
    },
  });
  const worker = new Worker({
    ...(deps.secrets === undefined ? {} : { secrets: deps.secrets }),
    uow,
    adapters,
    settings,
    active,
    executor,
    logger,
    ...(artifacts === undefined ? {} : { artifacts }),
    processEnv: deps.processEnv,
    ...(deps.pollMs === undefined ? {} : { pollMs: deps.pollMs }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
    // Ligadura tardía: TaskService se crea después (necesita el worker para despertar la cola).
    enqueueDue: (taskId) => enqueueDue(taskId),
    memoryContext: (projectId) => sessionMemory.contextFor(projectId),
    mapContext: (components) => projectMaps.contextFor(components),
    lessonContext: (projectId) => lessons.contextFor(projectId),
    worktrees,
    budgetExhausted: (projectIds) => budgets.exhausted(projectIds),
    attachments: (taskId) => attachments.forPrompt(taskId),
  });
  kick = () => worker.kick();
  settings.onChange(() => worker.kick());

  const runService = new RunService({ uow, adapters, worker, executor, active });
  const taskService = new TaskService({
    uow,
    agents: adapters,
    onQueueChange: () => worker.kick(),
    revisarPorDefecto: async () => (await settings.get()).revisarCambios,
    mapaPorDefecto: async () => (await settings.get()).mapaProyecto,
    sugerenciasPorDefecto: async () => (await settings.get()).sugerenciasTarea,
    dropWorktree: (taskId) => worktrees.drop(taskId),
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });
  enqueueDue = (taskId) => taskService.transition(taskId, 'encolada');
  const sessionService = new SessionService({ uow, agents: adapters, active, beforeDelete: (agentId, sessionRef) => sessionMemory.beforeDelete(agentId, sessionRef) });
  const dbAdminService = deps.dbAdmin === undefined ? null : new DbAdminService({ ...deps.dbAdmin, active, logger });
  const catalogService = new CatalogService({ uow, file: deps.catalogFile, onComponentCreated: (component) => {
      void projectMaps.autoGenerate(component.id);
      void connections.syncProject(component.projectId).catch((error: unknown) => logger.warn({ err: error, projectId: component.projectId }, 'no se pudieron sincronizar las conexiones'));
    }, ...(deps.dirExists === undefined ? {} : { dirExists: deps.dirExists }) });
  const promptImprover = new PromptImprover({
    settings,
    roleTemplate: async (rol) => (await uow.repos.roleTemplates.get(rol))?.plantilla ?? null,
    adapters,
    processEnv: deps.processEnv,
    ...(deps.secrets === undefined ? {} : { secrets: deps.secrets }),
    ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }),
  });
  const pipelines = new PipelineService({ uow, adapters, logger, complete: (instructions, text, options) => promptImprover.complete(instructions, text, options), newId: () => uuidv7(), ...(deps.now === undefined ? {} : { now: deps.now }) });
  const projectMaps = new ProjectMapService({ uow, settings, logger, describer: promptImprover, ...(deps.secrets === undefined ? {} : { secrets: deps.secrets }), ...(deps.mapsDir === undefined ? {} : { mapsDir: deps.mapsDir }) });
  const sessionMemory = new SessionMemoryService({ uow, agents: adapters, settings, logger, summarizer: promptImprover, ...(deps.secrets === undefined ? {} : { secrets: deps.secrets }) });
  afterRun = (run) => {
    void sessionMemory.afterRun(run);
    // Una tarea recurrente que terminó deja programada su próxima ocurrencia.
    void taskService.createNextOccurrence(run.taskId).catch((error: unknown) => logger.warn({ err: error, taskId: run.taskId }, 'no se pudo programar la próxima ocurrencia de la tarea recurrente'));
  };
  const taskCommits = new TaskCommitService({ uow, settings, active, taskService, worktrees, ...(artifacts === undefined ? {} : { artifacts }) });
  const componentFiles = new ComponentFilesService({ uow, ...(deps.secrets === undefined ? {} : { secrets: deps.secrets }) });
  const competition = new CompetitionService({ uow, adapters, taskService, logger, newId: () => uuidv7(), ...(deps.now === undefined ? {} : { now: deps.now }) });
  const taskUndo = new TaskUndoService({ uow, active, worktrees, ...(artifacts === undefined ? {} : { artifacts }), ...(deps.now === undefined ? {} : { now: deps.now }) });
  const sweepMemory = () => void sessionMemory.sweep().catch((error: unknown) => logger.warn({ err: error }, 'Memoria: falló el barrido de sesiones'));
  const agentService = new AgentService({
    uow,
    adapters,
    logger,
    processEnv: deps.processEnv,
    ...(deps.persistAgent === undefined ? {} : { persist: deps.persistAgent }),
    ...(deps.agentKeys === undefined ? {} : { keys: deps.agentKeys }),
  });
  const reportService = new ReportService({ uow });
  const agentUsage = new AgentUsageService({ uow, adapters, settings, logger, processEnv: deps.processEnv, ...(deps.now === undefined ? {} : { now: deps.now }) });
  const historyService = new HistoryService({
    uow,
    ...(deps.dirExists === undefined ? {} : { dirExists: deps.dirExists }),
    ...(deps.now === undefined ? {} : { now: deps.now }),
  });
  const policyService = new PolicyService({ uow, hasAgent: (id) => adapters.has(id) });

  // Cambios de tareas para afuera (avisos, vault): un único lector de la base al que se suscribe cada consumidor.
  const changeFeed = new ChangeFeed({ uow, logger, ...(deps.feedPollMs === undefined ? {} : { pollMs: deps.feedPollMs }) });
  const webhook =
    deps.webhookSecret === undefined
      ? null
      : new WebhookNotifier({ uow, settings, logger, secret: deps.webhookSecret, ...(deps.fetchFn === undefined ? {} : { fetchFn: deps.fetchFn }), ...(deps.now === undefined ? {} : { now: deps.now }) });
  if (webhook !== null) changeFeed.subscribe((event) => webhook.handle(event));
  if (webhook !== null) onPermission = (approval) => void webhook.permission(approval).catch((error: unknown) => logger.warn({ err: error }, 'webhook: no se pudo armar el aviso de permiso pendiente'));
  const obsidian = new ObsidianSync({ uow, settings, logger, ...(deps.now === undefined ? {} : { now: deps.now }) });
  changeFeed.subscribe((event) => obsidian.handle(event));
  // Lo que obliga a resincronizar el vault entero. Una sola definición: al arrancar se armaba sin `notasApp` y el primer
  // cambio de cualquier ajuste (hasta pausar la cola) reescribía todas las notas.
  const vaultKey = (s: Settings): string => `${s.notasApp}\u0000${s.obsidianVault}\u0000${s.obsidianCarpeta}`;
  let vaultConfig = '';
  settings.onChange((s) => {
    const next = vaultKey(s);
    if (next !== vaultConfig) {
      vaultConfig = next;
      void obsidian.reconfigure();
    }
  });

  let retentionTimer: NodeJS.Timeout | undefined;

  return {
    active,
    artifacts,
    settings,
    executor,
    worker,
    runService,
    taskService,
    sessionService,
    sessionMemory,
    projectMaps,
    connections,
    componentFiles,
    taskCommits,
    policyService,
    agentService,
    agentUsage,
    approvalService,
    reportService,
    historyService,
    openAiPrices,
    /** Descarga los precios de OpenAI ahora y calcula el costo de los runs que habían quedado sin él. */
    async refreshOpenAiPrices() {
      const status = await openAiPrices.refresh();
      await backfill();
      return status;
    },
    promptImprover,
    pipelines,
    lessons,
    worktrees,
    taskUndo,
    budgets,
    attachments,
    competition,
    search: new SearchService({ uow }),
    catalogService,
    dbAdminService,
    changeFeed,
    webhook,
    obsidian,

    /**
     * Arranque: recupera los runs que quedaron huérfanos (el server murió con ellos corriendo), lo que
     * quedó ENCOLADO se retoma solo (la cola vive en la base, no en memoria), y se poda lo viejo.
     */
    async start(): Promise<void> {
      await approvalService.recoverAtBoot();
      await recoverOrphanRuns(uow, logger);
      await compactOldRuns({ uow, settings, logger, artifacts, ...(deps.now === undefined ? {} : { now: deps.now }) }).catch((error: unknown) =>
        logger.warn({ err: error }, 'no se pudo podar las ejecuciones antiguas'),
      );
      await archiveOldDone({ uow, settings, logger, ...(deps.now === undefined ? {} : { now: deps.now }) }).catch((error: unknown) =>
        logger.warn({ err: error }, 'no se pudieron archivar las tareas hechas antiguas'),
      );
      retentionTimer = setInterval(() => {
        void compactOldRuns({ uow, settings, logger, artifacts }).catch((error: unknown) => logger.warn({ err: error }, 'falló la poda periódica'));
        void archiveOldDone({ uow, settings, logger }).catch((error: unknown) => logger.warn({ err: error }, 'falló el archivado periódico'));
        sweepMemory();
        void worktrees.prune().catch(() => undefined);
        void refreshPrices();
      }, RETENTION_INTERVAL_MS);
      retentionTimer.unref();
      void worktrees.prune().catch(() => undefined);
      void attachments.prune().catch(() => undefined);
      worker.start();
      await changeFeed.start();
      const initial = await settings.get();
      vaultConfig = vaultKey(initial);
      void obsidian.fullSync();
      // Memoria de las sesiones de terminal: en segundo plano (puede resumir con un modelo y tardar).
      sweepMemory();
      // Facturación de los runs viejos y precios de OpenAI, en segundo plano (la descarga depende de la red).
      void backfill().then(refreshPrices);
      // Estado inicial de los agentes en segundo plano: un proveedor lento no demora el arranque.
      void agentService.probeAll().catch((error: unknown) => logger.warn({ err: error }, 'falló el chequeo inicial de agentes'));
    },

    /** Apagado ordenado: no arranca nada nuevo, cancela lo que corre y espera a que cierre. */
    async stop(motivo = 'servidor detenido'): Promise<void> {
      worker.stop();
      changeFeed.stop();
      obsidian.stop();
      if (retentionTimer !== undefined) clearInterval(retentionTimer);
      await worker.idle();
      for (const run of active.list()) await executor.cancel(run.runId, motivo).catch(() => undefined);
      await executor.drain();
      await approvalService.shutdown();
    },
  };
}

export type Runtime = ReturnType<typeof createRuntime>;
