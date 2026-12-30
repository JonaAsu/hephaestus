import type { AgentKeyStore } from '../config/agent-keys';
import type {
  AgentAdapter,
  AgentCapabilities,
  AgentConfig,
  DispatchRequest,
  ProbeResult,
  RunEvent,
  RunHandle,
  SessionInfo,
  TranscriptMessage,
} from '@aisd/core';
import { silentLogger } from '@aisd/core';
import { createDeferred } from '@aisd/adapters';
import { RunEventBus } from '../events/bus';
import { openMemoryDatabase } from '../db/test-helpers';
import type { AppDeps } from '../http/app';
import { createRuntime, type Runtime } from '../runtime';
import type { AdapterEntry } from '../services/adapters';
import type { AgentService } from '../services/agent-service';
import type { ApprovalService } from '../services/approval-service';
import type { PolicyService } from '../services/policy-service';
import type { RunService } from '../services/run-service';
import type { SessionMemoryService } from '../services/session-memory';
import type { SessionService } from '../services/session-service';
import type { SettingsService } from '../services/settings-service';
import type { TaskService } from '../services/task-service';
import type { Worker } from '../services/worker';

export interface ScriptContext {
  request: DispatchRequest;
  /** Resuelve con el motivo cuando alguien llama a cancel(). */
  cancelled: Promise<string>;
}

export type Script = (context: ScriptContext) => AsyncIterable<RunEvent>;

/** Una compuerta que el test abre cuando quiere que el guion avance. */
export function createGate(): { wait: Promise<void>; open(): void } {
  const deferred = createDeferred<void>();
  return { wait: deferred.promise, open: () => deferred.resolve() };
}

export const SESSION_ID = 'sesion-fake-0001';

/** Espera (con tope) a que una condición se cumpla; para observar trabajo asíncrono sin dormir a ciegas. */
export async function waitFor(condition: () => boolean | Promise<boolean>, timeoutMs = 3_000, what = 'la condición'): Promise<void> {
  const started = Date.now();
  while (!(await condition())) {
    if (Date.now() - started > timeoutMs) throw new Error(`Se agotó el tiempo esperando ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

export const quickRun = (texto = 'hecho'): Script =>
  async function* () {
    yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
    yield { tipo: 'texto', texto, parcial: false };
    yield { tipo: 'uso', tokensIn: 10, tokensOut: 5, costoUsd: 0.25 };
    yield { tipo: 'fin', ok: true, resumen: 'terminado' };
  };

export class FakeAdapter implements AgentAdapter {
  readonly capabilities: AgentCapabilities = {
    resume: 'confirmado',
    fork: true,
    modeloPorRun: true,
    esfuerzos: ['low', 'high'],
    aprobacionInteractiva: false,
    reporteCosto: true,
    presupuestoNativo: false,
    modosPermiso: ['manual', 'automatico', 'planificar', 'edicion'],
    renombrarSesion: true,
    eliminarSesion: true,
    leerSesion: true,
  };
  sessions: SessionInfo[] = [];
  /** Conversación de cada sesión (para la memoria de sesiones). */
  transcripts = new Map<string, TranscriptMessage[]>();
  /** Sesiones "abiertas en una terminal" (sessionRef → detalle); solo se expone si el test lo activa. */
  busy: Map<string, string> | null = null;
  requests: DispatchRequest[] = [];
  cancelReasons: string[] = [];
  dispatchThrows: Error | null = null;

  constructor(
    readonly id: string,
    public script: Script = quickRun(),
  ) {}

  probe(_env?: Readonly<Record<string, string>>): Promise<ProbeResult> {
    return Promise.resolve({ saludable: true, version: 'fake' });
  }

  listSessions(): Promise<SessionInfo[]> {
    return Promise.resolve(this.sessions);
  }

  renameSession(sessionRef: string, titulo: string): Promise<void> {
    const session = this.sessions.find((s) => s.sessionRef === sessionRef);
    if (session === undefined) return Promise.reject(new Error(`sesión desconocida: ${sessionRef}`));
    session.titulo = titulo;
    return Promise.resolve();
  }

  deleteSession(sessionRef: string): Promise<void> {
    this.sessions = this.sessions.filter((s) => s.sessionRef !== sessionRef);
    return Promise.resolve();
  }

  readTranscript(sessionRef: string): Promise<TranscriptMessage[]> {
    return Promise.resolve(this.transcripts.get(sessionRef) ?? []);
  }

  busySessions(): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(this.busy ?? new Map());
  }

  dispatch(request: DispatchRequest): RunHandle {
    if (this.dispatchThrows !== null) throw this.dispatchThrows;
    this.requests.push(request);

    const session = createDeferred<string>();
    const cancelled = createDeferred<string>();
    const script = this.script;
    const reasons = this.cancelReasons;

    async function* events(): AsyncGenerator<RunEvent> {
      try {
        for await (const event of script({ request, cancelled: cancelled.promise })) {
          if (event.tipo === 'inicio') session.resolve(event.sessionRef);
          yield event;
        }
      } finally {
        session.reject(new Error('El run terminó sin informar una sesión'));
      }
    }

    return {
      sessionRef: session.promise,
      events: events(),
      cancel: (motivo) => {
        reasons.push(motivo);
        cancelled.resolve(motivo);
        return Promise.resolve();
      },
    };
  }
}

export function agentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
  return {
    id: 'fake',
    tipo: 'claude',
    nombre: 'Agente falso',
    modelos: ['fake'],
    esfuerzos: [],
    auth: {},
    ...overrides,
  } as AgentConfig;
}

export interface Harness {
  db: ReturnType<typeof openMemoryDatabase>;
  uow: ReturnType<typeof openMemoryDatabase>['uow'];
  adapter: FakeAdapter;
  bus: RunEventBus;
  runtime: Runtime;
  service: RunService;
  worker: Worker;
  settings: SettingsService;
  taskService: TaskService;
  sessionService: SessionService;
  sessionMemory: SessionMemoryService;
  policyService: PolicyService;
  agentService: AgentService;
  approvalService: ApprovalService;
  adapters: Map<string, AdapterEntry>;
  projectId: string;
  cwd: string;
  /** Dependencias completas para `buildApp`, con el puerto que el test necesite. */
  appDeps(port: number, extra?: Partial<AppDeps>): AppDeps;
  close(): Promise<void>;
}

export async function createHarness(
  options: { ajustesDeFabrica?: boolean; processEnv?: Record<string, string | undefined>; keys?: AgentKeyStore; secrets?: () => readonly string[]; config?: Partial<AgentConfig>; withComponent?: boolean; pollMs?: number; cwd?: string; artifactsDir?: string; mapsDir?: string; worktreesDir?: string; attachmentsDir?: string; plansDir?: string } = {},
): Promise<Harness> {
  const db = openMemoryDatabase();
  const { uow } = db;
  const domain = await uow.repos.domains.create({ nombre: 'Dominio', color: '#112233' });
  const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'proyecto' });
  const cwd = options.cwd ?? '/tmp/proyecto-fake';
  if (options.withComponent !== false) {
    await uow.repos.components.create({ projectId: project.id, nombre: 'api', tipo: 'api', cwd });
  }

  const adapter = new FakeAdapter('fake');
  const adapters = new Map<string, AdapterEntry>([['fake', { adapter, config: agentConfig(options.config) }]]);
  const bus = new RunEventBus();
  // Sin runtime.start(): no hay temporizadores ni arranque automático; los tests mueven la cola a mano
  // (worker.tick()) o la despiertan con worker.start() cuando quieren probar el comportamiento automático.
  const runtime = createRuntime({
    uow,
    adapters,
    bus,
    logger: silentLogger,
    processEnv: options.processEnv ?? { PATH: '/usr/bin' },
    ...(options.keys === undefined ? {} : { agentKeys: options.keys }),
    ...(options.secrets === undefined ? {} : { secrets: options.secrets }),
    pollMs: options.pollMs ?? 3_600_000,
    ...(options.artifactsDir === undefined ? {} : { artifactsDir: options.artifactsDir }),
    ...(options.mapsDir === undefined ? {} : { mapsDir: options.mapsDir }),
    ...(options.worktreesDir === undefined ? {} : { worktreesDir: options.worktreesDir }),
    ...(options.attachmentsDir === undefined ? {} : { attachmentsDir: options.attachmentsDir }),
    ...(options.plansDir === undefined ? {} : { plansDir: options.plansDir }),
    // El mismo reloj controlable que usa la base: así el tiempo de ejecución y el presupuesto diario son determinísticos.
    now: () => db.clock.now(),
  });

  // Los tests comparan prompts exactos: quien prueba los pasos siguientes los enciende.
  if (options.ajustesDeFabrica !== true) await runtime.settings.update({ sugerenciasTarea: false });

  return {
    db,
    uow,
    adapter,
    bus,
    runtime,
    service: runtime.runService,
    worker: runtime.worker,
    settings: runtime.settings,
    taskService: runtime.taskService,
    sessionService: runtime.sessionService,
    sessionMemory: runtime.sessionMemory,
    policyService: runtime.policyService,
    agentService: runtime.agentService,
    approvalService: runtime.approvalService,
    adapters,
    projectId: project.id,
    cwd,
    appDeps: (port, extra = {}) => ({
      uow,
      adapters,
      runService: runtime.runService,
      taskService: runtime.taskService,
      sessionService: runtime.sessionService,
      sessionMemory: runtime.sessionMemory,
      projectMaps: runtime.projectMaps,
      componentFiles: runtime.componentFiles,
      connections: runtime.connections,
      taskCommits: runtime.taskCommits,
      policyService: runtime.policyService,
      agentService: runtime.agentService,
      agentUsage: runtime.agentUsage,
      approvalService: runtime.approvalService,
      reportService: runtime.reportService,
      historyService: runtime.historyService,
      openAiPrices: { status: () => runtime.openAiPrices.status(), refresh: () => runtime.refreshOpenAiPrices() },
      artifacts: runtime.artifacts,
      settingsService: runtime.settings,
      promptImprover: runtime.promptImprover,
      pipelines: runtime.pipelines,
      lessons: runtime.lessons,
      worktrees: runtime.worktrees,
      taskUndo: runtime.taskUndo,
      budgets: runtime.budgets,
      attachments: runtime.attachments,
      competition: runtime.competition,
      search: runtime.search,
      catalogService: runtime.catalogService,
      dbAdminService: runtime.dbAdminService,
      worker: runtime.worker,
      bus,
      logger: silentLogger,
      port,
      version: 'test',
      ...extra,
    }),
    close: async () => {
      await runtime.stop();
      db.close();
    },
  };
}
