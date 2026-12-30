import type { ConnectionsView, DbHost, ProjectMcpServer } from '@aisd/core';
import { vi } from 'vitest';
import { SETTING_DEFS, TASK_ESTADOS, type AgentUsage, type CostReport, type OpenAiPricesStatus, type ProjectMapState, type ProjectOverview, type ProjectSessionLink, type ProjectUsage, defaultSettings, validateSettingsPatch, type AgentView, type ApprovalView, type BoardCard, type EnqueueResult, type Policy, type ProjectHistoryItem, type QueueStatus, type Run, type SessionMemory, type SessionView, type Settings, type TaskEstado, type TaskReview, type TaskStep, type CommitPreview, type IsolatedState, type UndoPreview, type ProjectBudget, type EffectivenessReport, type SearchResults, type TaskAttachment, type CompetitionGroup, type PipelinePlan, type PipelinePreset, type ProjectLesson } from '@aisd/core';
import type { AgentSummary, DbStatus, Health, ProjectSummary, RoleSummary, RunChangesResponse, TaskDetail } from '../api/client';

/** API falsa en memoria: responde como el servidor y registra cada llamada para poder verificarla. */

export interface Call {
  method: string;
  path: string;
  body?: unknown;
}

export interface FakeState {
  agents: AgentSummary[];
  /** Estado del módulo Base de datos. */
  db: DbStatus;
  /** Tareas archivadas (fuera del tablero). */
  archived: BoardCard[];
  projects: ProjectSummary[];
  roles: RoleSummary[];
  /** Lecciones por id de proyecto. */
  lessons: Record<string, ProjectLesson[]>;
  /** Pipelines guardados. */
  pipelines: PipelinePreset[];
  /** Lo que responde el planificador (`POST /pipelines/proponer`); null = el motor no está configurado (400). */
  pipelinePlan: PipelinePlan | null;
  /** Historial de ejecuciones por id de proyecto (el más nuevo primero). */
  history: Record<string, ProjectHistoryItem[]>;
  /** GET /projects/:id/resumen por id de proyecto; lo no listado se arma con `defaultOverview` (tablero, archivo e historial). */
  summaries: Record<string, ProjectOverview>;
  /** GET /projects/:id/sesiones por id de proyecto; lo no listado sale de los `vinculos` de `sessions` (todos activos). */
  projectSessions: Record<string, ProjectSessionLink[]>;
  /** GET /conexiones; los hosts se agregan, editan y borran de verdad. */
  connections: ConnectionsView;
  /** GET /conexiones/proyectos/:id */
  projectMcp: ProjectMcpServer[];
  /** GET /projects/:id/mapa por id de proyecto; lo no listado sale sin mapa en todos sus componentes. POST lo marca al día. */
  projectMaps: Record<string, ProjectMapState[]>;
  /** GET …/git de los componentes: false = la carpeta no está en un repo. */
  gitRepo: boolean;
  /** Componentes cuyo escaneo falla al regenerar el mapa (id → mensaje). */
  mapErrors: Record<string, string>;
  /** Con descripciones activadas, el mapa recién generado trae 9 archivos descriptos. */
  mapDescribed: boolean;
  /** Avisos que devuelve «regenerar» (p. ej. el motor no pudo describir todo). */
  mapAvisos: string[];
  /** GET /projects/:id/consumo por id de proyecto; lo no listado se arma con `defaultUsage` desde el historial. */
  usage: Record<string, ProjectUsage>;
  board: BoardCard[];
  sessions: SessionView[];
  /** Memoria guardada por "agente/sesión"; POST la arma con `memoryOnSave` o falla con 400 si no hay. */
  memories: Record<string, SessionMemory>;
  /** Lo que devuelve «Guardar memoria» por "agente/sesión" (sin entrada = «nada que guardar»). */
  memoryOnSave: Record<string, { memoria: Omit<SessionMemory, 'actualizadaAt'>; aviso?: string }>;
  policies: Policy[];
  details: Record<string, Partial<TaskDetail>>;
  health: Health;
  /** Estado del acceso remoto (`GET /acceso`); el token válido para `POST /acceso`. */
  acceso: { requerido: boolean; autenticado: boolean; token: string;
  };
  settings: Settings;
  queue: QueueStatus;
  /** Resultado por id para POST /tasks/enqueue; lo no listado se encola bien. */
  enqueueResults: Record<string, EnqueueResult>;
  /** Respuestas de error forzadas por "MÉTODO /ruta" (p. ej. 'POST /api/v1/tasks'). */
  failures: Record<string, { status: number; message: string }>;
  /** Qué cambia en cada agente cuando se lo chequea (por id). */
  probeResults: Record<string, Partial<AgentView>>;
  /** Respuesta de /runs/:id/changes por id de run. */
  changes: Record<string, RunChangesResponse>;
  /** GET /tasks/:id/revision por id de tarea (lo no listado: sin runs con cambios). */
  reviews: Record<string, TaskReview>;
  /** Presupuesto mensual por id de proyecto (lo no listado: sin tope y sin gasto). */
  budgets: Record<string, ProjectBudget>;
  /** GET /tasks/:id/deshacer por id de tarea (lo no listado: nada para deshacer). POST lo vacía. */
  undo: Record<string, UndoPreview>;
  /** GET /tasks/:id/copia por id de tarea (lo no listado: sin copia). Aplicar la deja `aplicada`; descartar, `sin-copia`. */
  isolated: Record<string, IsolatedState>;
  /** GET /tasks/:id/commit por id de tarea (lo no listado: apagado y sin repos). POST responde con lo pedido. */
  commitPreviews: Record<string, CommitPreview>;
  /** Solicitudes de permiso pendientes. */
  approvals: ApprovalView[];
  /** Planes guardados (la vista completa de cada uno) y sus versiones. */
  /** Grupo de competencia por id de tarea (lo no listado: no compite). */
  competitions: Record<string, CompetitionGroup>;
  /** Adjuntos por id de tarea. */
  attachments: Record<string, TaskAttachment[]>;
  /** Respuesta de /buscar (la misma para cualquier texto). */
  search: Omit<SearchResults, 'q'>;
  /** Respuesta de /reports/eficacia. */
  effectiveness: EffectivenessReport;
  /** Respuesta de /reports/costs. */
  costReport: CostReport;
  /** Uso de cada agente (/agents/:id/uso); sin entrada, un uso vacío sin datos del plan. */
  agentUsage: Record<string, AgentUsage>;
  /** Estado de la lista de precios de OpenAI (/precios/openai); el POST la marca como recién descargada. */
  openAiPrices: OpenAiPricesStatus;
  /** Dominios sin proyectos (el catálogo los muestra igual). */
  emptyDomains: Array<{ id: string; nombre: string; color: string; orden: number }>;
}

export const claudeAgent: AgentSummary = {
  id: 'claude',
  tipo: 'claude',
  nombre: 'Claude Code',
  modelos: ['haiku', 'sonnet', 'opus'],
  esfuerzos: ['low', 'medium', 'high'],
  rolDefault: 'implementar',
  modeloDefault: null,
  esfuerzoDefault: null,
  permisosDefault: null,
  capacidades: { resume: 'confirmado', fork: true, modeloPorRun: true, esfuerzos: ['low', 'medium', 'high'], aprobacionInteractiva: true, reporteCosto: true, presupuestoNativo: true, modosPermiso: ['manual', 'automatico', 'planificar', 'edicion'], renombrarSesion: true, eliminarSesion: true },
};

/** Un agente completo como lo devuelve /agents (con estado de chequeo, autenticación y capacidades). */
export function agentView(overrides: Partial<AgentView> = {}): AgentView {
  return {
    ...claudeAgent,
    respaldo: null,
    ejecutable: null,
    auth: { modo: 'suscripcion', envKey: null, envKeyPresente: null },
    conexion: { activa: 'cli', disponibles: ['cli'], apiEnvKey: null, apiEnvKeyPresente: null },
    clave: null,
    runner: null,
    estado: null,
    discrepancias: null,
    ...overrides,
  };
}

export const codexAgent: AgentSummary = { ...claudeAgent, id: 'codex', tipo: 'codex', nombre: 'Codex CLI', modelos: ['gpt-6-luna'], esfuerzos: ['low', 'high'], rolDefault: 'revisar', capacidades: { ...claudeAgent.capacidades, fork: false, reporteCosto: false, aprobacionInteractiva: false, presupuestoNativo: false } };

export const projectTienda: ProjectSummary = {
  id: 'p-tienda',
  domainId: 'd-interno',
  nombre: 'tienda',
  descripcion: null,
  createdAt: 1,
  dominio: { id: 'd-interno', nombre: 'Interno', color: '#7fb5ff', orden: 0 },
  componentes: [
    { id: 'c-api', projectId: 'p-tienda', nombre: 'api-tienda', tipo: 'api', cwd: '/x/projects/Interno/api-tienda', url: null, verificacion: null },
    { id: 'c-web', projectId: 'p-tienda', nombre: 'tienda', tipo: 'front', cwd: '/x/projects/Interno/tienda', url: null, verificacion: null },
  ],
};

export const projectBlog: ProjectSummary = {
  id: 'p-blog',
  domainId: 'd-personal',
  nombre: 'blog',
  descripcion: null,
  createdAt: 1,
  dominio: { id: 'd-personal', nombre: 'Personal', color: '#c9a6ff', orden: 1 },
  componentes: [{ id: 'c-blog', projectId: 'p-blog', nombre: 'api-blog', tipo: 'api', cwd: '/x/projects/Personal/api-blog', url: null, verificacion: null }],
};

let seq = 0;
export function makeCard(overrides: Partial<BoardCard> = {}): BoardCard {
  seq += 1;
  const card: BoardCard = {
    id: `t${seq}`,
    titulo: `Tarea ${seq}`,
    descripcion: '',
    promptMejorado: null,
    estado: 'backlog',
    orden: seq,
    enqueuedAt: null,
    programadaAt: null,
    relacion: null,
    createdAt: seq,
    updatedAt: seq,
    componentIds: [],
    revisarCambios: false,
    usarMapa: false,
    pedirSugerencias: false,
    aislar: false,
    plan: null,
    criterios: '',
    repetirCadaDias: null,
    proyecto: { id: 'p-tienda', nombre: 'tienda' },
    dominio: { id: 'd-interno', nombre: 'Interno', color: '#7fb5ff' },
    paso: { id: `s${seq}`, agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const },
    totalPasos: 1,
    pasos: [],
    ultimoRun: null,
    ...overrides,
  };
  // Por defecto los pasos son los de la tarjeta (un pipeline de un paso), salvo que el test los defina.
  if (overrides.pasos === undefined) card.pasos = card.paso ? [{ ...card.paso, orden: 1, estado: 'pendiente', instrucciones: null, vueltas: 0, corrigiendo: false }] : [];
  return card;
}

let historySeq = 0;
/** Una ejecución del historial de un proyecto (por defecto: ok, con prompt exacto y respuesta). */
export function makeHistoryItem(overrides: { run?: Partial<ProjectHistoryItem['run']>; tarea?: Partial<ProjectHistoryItem['tarea']> } & Partial<Omit<ProjectHistoryItem, 'run' | 'tarea'>> = {}): ProjectHistoryItem {
  historySeq += 1;
  const { run, tarea, ...rest } = overrides;
  return {
    run: { id: `hr${historySeq}`, agentId: 'claude', sessionRef: null, modelo: 'sonnet', esfuerzo: null, estado: 'ok', startedAt: 1_700_000_000_000, endedAt: 1_700_000_060_000, costoUsd: 0.25, facturacion: 'suscripcion', tokensIn: 10, tokensOut: 20, error: null, compactada: false, ...run },
    prompt: 'Revisá el horno',
    promptExacto: true,
    respuesta: 'El horno anda bien.',
    tarea: { id: `ht${historySeq}`, titulo: `Tarea ${historySeq}`, estado: 'hecha', archivada: false, pedirSugerencias: true, ...tarea },
    paso: { orden: 1, total: 1, rol: 'implementar' },
    ...rest,
  };
}

export function makeRun(overrides: Partial<Run> = {}): Run {
  return {
    id: 'r1',
    taskId: 't1',
    stepId: null,
    agentId: 'claude',
    sessionRef: 'sess',
    cwd: '/x',
    modelo: 'sonnet',
    esfuerzo: null,
    estado: 'ok',
    claveSerializacion: 'k',
    pid: null,
    procStartedAt: null,
    denegaciones: 0,
    gitBaseRef: null,
    startedAt: 1_000,
    endedAt: 5_000,
    exitCode: null,
    costoUsd: 0.12,
    facturacion: 'suscripcion',
    tokensIn: null,
    tokensOut: null,
    tokensCacheLectura: null,
    tokensCacheEscritura: null,
    contextoTokens: null,
    resumen: null,
    error: null,
    prompt: null,
    compactadaAt: null,
    ...overrides,
  };
}

export function makeSession(overrides: Partial<SessionView> = {}): SessionView {
  return {
    agentId: 'claude',
    archivada: false,
    sessionRef: 'sess-1',
    cwd: '/x/projects/Interno',
    titulo: 'Auditoría api-tienda',
    ultimaActividad: Date.now() - 3_600_000,
    vinculos: [],
    ...overrides,
  };
}

/** Resumen falso de un proyecto, coherente con el resto del estado: tareas del tablero, archivadas, historial y componentes. */
export function defaultOverview(state: FakeState, projectId: string): ProjectOverview {
  const tareas = Object.fromEntries(TASK_ESTADOS.map((e) => [e, 0])) as Record<TaskEstado, number>;
  for (const c of state.board) if (c.proyecto.id === projectId) tareas[c.estado] += 1;
  const items = state.history[projectId] ?? [];
  const ok = items.filter((i) => i.run.estado === 'ok').length;
  const corriendo = items.filter((i) => i.run.estado === 'corriendo').length;
  const project = state.projects.find((p) => p.id === projectId);
  const conCosto = items.filter((i) => i.run.costoUsd !== null && i.run.facturacion !== 'suscripcion');
  const conEquivalente = items.filter((i) => i.run.costoUsd !== null && i.run.facturacion === 'suscripcion');
  const ultimo = items[0];
  return {
    projectId,
    tareas,
    archivadas: state.archived.filter((c) => c.proyecto.id === projectId).length,
    runs: { total: items.length, ok, fallidos: items.length - ok - corriendo, corriendo },
    ultimos30: {
      runs: items.length,
      costoUsd: conCosto.length === 0 ? null : conCosto.reduce((n, i) => n + (i.run.costoUsd ?? 0), 0),
      equivalenteUsd: conEquivalente.length === 0 ? null : conEquivalente.reduce((n, i) => n + (i.run.costoUsd ?? 0), 0),
      tokensIn: items.reduce((n, i) => n + (i.run.tokensIn ?? 0), 0),
      tokensCache: 0,
      tokensOut: items.reduce((n, i) => n + (i.run.tokensOut ?? 0), 0),
    },
    ultimoRun: ultimo === undefined ? null : { id: ultimo.run.id, estado: ultimo.run.estado, startedAt: ultimo.run.startedAt, agentId: ultimo.run.agentId, tareaTitulo: ultimo.tarea.titulo },
    alertas: [
      ...(project?.dominio == null ? [{ tipo: 'sinDominio' as const, detalle: 'El dominio del proyecto ya no existe.' }] : []),
      ...(project === undefined || project.componentes.length === 0 ? [{ tipo: 'sinComponentes' as const, detalle: 'El proyecto no tiene componentes.' }] : []),
      // Como el catálogo falso: una ruta con «missing» no existe.
      ...(project?.componentes ?? []).filter((c) => c.cwd.includes('missing')).map((c) => ({ tipo: 'cwdInexistente' as const, detalle: `La carpeta de «${c.nombre}» no existe: ${c.cwd}` })),
    ],
  };
}

const fakeDay = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Consumo falso de un proyecto en [desde, hasta), desde su historial (un día por fecha local, también los vacíos). */
export function defaultUsage(state: FakeState, projectId: string, desde: number, hasta: number): ProjectUsage {
  const items = (state.history[projectId] ?? []).filter((i) => i.run.startedAt >= desde && i.run.startedAt < hasta);
  type Acc = { runs: number; ok: number; costoUsd: number | null; equivalenteUsd: number | null; tokensIn: number; tokensCache: number; tokensOut: number; duracionMs: number };
  const add = (acc: Acc, i: ProjectHistoryItem) => {
    acc.runs += 1;
    if (i.run.estado === 'ok') acc.ok += 1;
    if (i.run.costoUsd !== null && i.run.facturacion === 'suscripcion') acc.equivalenteUsd = (acc.equivalenteUsd ?? 0) + i.run.costoUsd;
    else if (i.run.costoUsd !== null) acc.costoUsd = (acc.costoUsd ?? 0) + i.run.costoUsd;
    acc.tokensIn += i.run.tokensIn ?? 0;
    acc.tokensOut += i.run.tokensOut ?? 0;
    if (i.run.endedAt !== null) acc.duracionMs += Math.max(0, i.run.endedAt - i.run.startedAt);
  };
  const empty = (): Acc => ({ runs: 0, ok: 0, costoUsd: null, equivalenteUsd: null, tokensIn: 0, tokensCache: 0, tokensOut: 0, duracionMs: 0 });
  const dias = new Map<string, Acc>();
  const cursor = new Date(desde);
  cursor.setHours(0, 0, 0, 0);
  const ultimo = fakeDay(hasta - 1);
  for (let n = 0; n < 400; n += 1) {
    const dia = fakeDay(cursor.getTime());
    dias.set(dia, empty());
    if (dia >= ultimo) break;
    cursor.setDate(cursor.getDate() + 1);
  }
  const agentes = new Map<string, Acc>();
  for (const i of items) {
    const dia = dias.get(fakeDay(i.run.startedAt));
    if (dia) add(dia, i);
    const a = agentes.get(i.run.agentId) ?? empty();
    add(a, i);
    agentes.set(i.run.agentId, a);
  }
  return {
    desde,
    hasta,
    porDia: [...dias].map(([dia, t]) => ({ dia, runs: t.runs, ok: t.ok, costoUsd: t.costoUsd, equivalenteUsd: t.equivalenteUsd, tokensIn: t.tokensIn, tokensCache: t.tokensCache, tokensOut: t.tokensOut })),
    porAgente: [...agentes].map(([agentId, t]) => ({ agentId, ...t })).sort((a, b) => b.runs - a.runs || a.agentId.localeCompare(b.agentId)),
  };
}

const ZERO = { runs: 0, ok: 0, fallidos: 0, costoUsd: 0, runsConCosto: 0, equivalenteUsd: 0, runsConEquivalente: 0, tokensIn: 0, tokensCache: 0, tokensOut: 0, tiempoMs: 0, denegaciones: 0 };
export function emptyAgentUsage(agentId: string, over: Partial<AgentUsage> = {}): AgentUsage {
  return { agentId, plan: null, planMotivo: 'sin-datos', planError: null, hoy: { ...ZERO }, semana: { ...ZERO }, topes: { presupuestoDiarioMin: 0, usoDiarioMin: 0 }, ...over };
}

export function defaultState(): FakeState {
  return {
    agents: [claudeAgent, codexAgent],
    // Copias: las pruebas del catálogo MUTAN los proyectos y no deben contaminar a las demás.
    projects: structuredClone([projectTienda, projectBlog]),
    db: {
      motor: 'sqlite',
      archivoConfig: '/x/data/db.json',
      sqlite: { ruta: '/x/data/dashboard.db', bytes: 1_048_576 },
      postgres: { configurado: false, passwordGuardada: false },
    },
    archived: [],
    connections: { hosts: [], conexiones: [], sinClasificar: [], adicionales: [], servidoresCompletos: [] },
    projectMcp: [],
    emptyDomains: [],
    lessons: {},
    pipelines: [],
    pipelinePlan: null,
    roles: [
      { rol: 'implementar', titulo: 'Implementar', descripcion: '', plantilla: 'Tarea: {{titulo}}\n\n{{descripcion}}' },
      { rol: 'revisar', titulo: 'Revisar', descripcion: '', plantilla: 'Revisá {{titulo}}\n\n{{handoff}}' },
      { rol: 'tests', titulo: '', descripcion: '', plantilla: 'Tarea: {{titulo}}\n\n{{handoff}}' },
      { rol: 'seguridad', titulo: 'Auditoría de seguridad', descripcion: 'Busca vulnerabilidades.', plantilla: 'Auditá la seguridad del proyecto.' },
    ],
    history: {},
    summaries: {},
    projectSessions: {},
    projectMaps: {},
    mapErrors: {},
    gitRepo: true,
    mapDescribed: false,
    mapAvisos: [],
    usage: {},
    board: [],
    sessions: [],
    memories: {},
    memoryOnSave: {},
    policies: [],
    details: {},
    health: { ok: true, version: 'test', schemaVersion: '2', runsActivos: 0 },
    acceso: { requerido: false, autenticado: true, token: 'token-de-prueba' },
    settings: defaultSettings(),
    queue: { pausada: false, motivoPausa: null, paralelismo: 3, activos: [], esperando: [], usoDiarioMin: 0, presupuestoDiarioMin: 0 },
    enqueueResults: {},
    failures: {},
    probeResults: {},
    changes: {},
    reviews: {},
    isolated: {},
    undo: {},
    competitions: {},
    attachments: {},
    search: { tareas: [], archivadas: [], proyectos: [], ejecuciones: [] },
    effectiveness: { desde: null, hasta: null, porModelo: [], porPlantilla: [] },
    budgets: {},
    commitPreviews: {},
    approvals: [],
    costReport: { rango: { desde: null, hasta: null }, total: { runs: 0, ok: 0, fallidos: 0, costoUsd: 0, runsConCosto: 0, equivalenteUsd: 0, runsConEquivalente: 0, tokensIn: 0, tokensCache: 0, tokensOut: 0, tiempoMs: 0, denegaciones: 0 }, dominios: [], agentes: [] },
    openAiPrices: { actualizadoAt: null, fuente: 'incluidos', modelos: 5, automatica: true, error: null },
    agentUsage: {},
  };
}

export interface FakeApi {
  state: FakeState;
  calls: Call[];
  fetch: ReturnType<typeof vi.fn>;
  /** Llamadas de escritura (todo menos GET), para verificar efectos. */
  writes: () => Call[];
  find: (method: string, pathPrefix: string) => Call[];
}

// Como una red real: cada respuesta es una COPIA (si devolviera las mismas referencias que luego muta,
// React Query nunca vería un cambio).
const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => (body === undefined ? undefined : structuredClone(body)) }) as Response;

export function installFakeApi(overrides: Partial<FakeState> = {}): FakeApi {
  const state: FakeState = { ...defaultState(), ...overrides };
  const calls: Call[] = [];
  let created = 0;

  const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const url = new URL(input, 'http://localhost');
    const path = url.pathname;
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, any>) : undefined;
    calls.push({ method, path: path + url.search, ...(body === undefined ? {} : { body }) });

    const forced = state.failures[`${method} ${path}`];
    if (forced) return json(forced.status, { message: forced.message });

    const card = (id: string) => state.board.find((c) => c.id === id);

    if (path === '/api/v1/acceso') {
      if (method === 'GET') return json(200, {
        requerido: state.acceso.requerido, autenticado: state.acceso.autenticado,
      });
      if (method === 'POST') {
        if (body?.['token'] !== state.acceso.token) return json(401, { message: 'Token incorrecto.' });
        state.acceso.autenticado = true;
        return json(204, undefined);
      }
    }
    if (method === 'GET') {
      if (path === '/api/v1/health') return json(200, state.health);
      if (path === '/api/v1/agents') return json(200, state.agents.map((a) => ({ conexion: { activa: 'cli', disponibles: ['cli'], apiEnvKey: null, apiEnvKeyPresente: null }, ...a })));
      if (path === '/api/v1/roles') return json(200, state.roles);
      if (path === '/api/v1/projects') return json(200, state.projects);
      if (path === '/api/v1/board') return json(200, state.board);
      if (path === '/api/v1/sessions') return json(200, state.sessions.filter((s) => s.agentId === url.searchParams.get('agentId')));
      if (path === '/api/v1/policies') return json(200, state.policies);
      if (path === '/api/v1/queue') return json(200, state.queue);
      if (path === '/api/v1/settings') return json(200, { valores: state.settings, definiciones: SETTING_DEFS });
      if (path === '/api/v1/approvals') return json(200, state.approvals);
      if (path === '/api/v1/buscar') return json(200, { q: url.searchParams.get('q') ?? '', ...state.search });
      if (path === '/api/v1/reports/eficacia') return json(200, state.effectiveness);
      if (path === '/api/v1/reports/costs') return json(200, state.costReport);
      if (path === '/api/v1/precios/openai') return json(200, state.openAiPrices);
      const usoRoute = path.match(/^\/api\/v1\/agents\/([^/]+)\/uso$/);
      if (usoRoute) return json(200, state.agentUsage[usoRoute[1]!] ?? emptyAgentUsage(usoRoute[1]!));
      const changesRoute = path.match(/^\/api\/v1\/runs\/([^/]+)\/changes$/);
      if (changesRoute) return json(200, state.changes[changesRoute[1]!] ?? { cambios: null, diff: null, truncado: false });
      const detail = path.match(/^\/api\/v1\/tasks\/([^/]+)$/);
      if (detail) {
        const c = card(detail[1]!);
        if (!c) return json(404, { message: 'tarea no encontrada' });
        const extra = state.details[c.id] ?? {};
        return json(200, { ...c, pasos: [] as TaskStep[], runs: [] as Run[], commits: [], ...extra });
      }
    }

    if (method === 'POST' && path === '/api/v1/precios/openai') {
      state.openAiPrices = { ...state.openAiPrices, actualizadoAt: Date.now(), fuente: 'https://precios.test/lista.json', modelos: 120, error: null };
      return json(200, state.openAiPrices);
    }

    if (method === 'POST' && path === '/api/v1/tasks') {
      created += 1;
      const projectId = body!['projectId'] as string;
      const project = state.projects.find((p) => p.id === projectId);
      const pasosBody = (body!['pasos'] as Array<Record<string, any>> | undefined) ?? (body!['paso'] ? [body!['paso'] as Record<string, any>] : []);
      const paso = pasosBody[0];
      const newCard = makeCard({
        id: `nueva-${created}`,
        titulo: body!['titulo'],
        descripcion: body!['descripcion'] ?? '',
        proyecto: { id: projectId, nombre: project?.nombre ?? '?' },
        dominio: project?.dominio ?? null,
        componentIds: body!['componentIds'] ?? [],
        revisarCambios: body!['revisarCambios'] ?? false,
        usarMapa: body!['usarMapa'] ?? false,
        pedirSugerencias: body!['pedirSugerencias'] ?? false,
        aislar: body!['aislar'] ?? false,
        criterios: body!['criterios'] ?? '',
        repetirCadaDias: body!['repetirCadaDias'] ?? null,
        totalPasos: pasosBody.length,
        pasos: pasosBody.map((p, i) => ({ id: `s-nueva-${created}-${i + 1}`, orden: i + 1, agentId: p['agentId'], rol: p['rol'], modelo: p['modelo'], esfuerzo: p['esfuerzo'] ?? null, sessionRef: p['sessionRef'] ?? null, budgetUsd: p['budgetUsd'] ?? null, fork: p['fork'] ?? false, permisos: p['permisos'] ?? null, tipo: 'agente' as const, vueltas: 0, corrigiendo: false, instrucciones: null, estado: 'pendiente' as const })),
        paso: paso ? { id: `s-nueva-${created}`, agentId: paso['agentId'], rol: paso['rol'], modelo: paso['modelo'], esfuerzo: paso['esfuerzo'] ?? null, sessionRef: paso['sessionRef'] ?? null, budgetUsd: paso['budgetUsd'] ?? null, fork: paso['fork'] ?? false, permisos: paso['permisos'] ?? null, tipo: 'agente' as const } : null,
      });
      state.board.push(newCard);
      return json(201, newCard);
    }

    if (method === 'POST' && path === '/api/v1/agents/probe') {
      for (const a of state.agents as AgentView[]) Object.assign(a, state.probeResults[a.id] ?? {});
      return json(200, state.agents);
    }
    const keyRoute = path.match(/^\/api\/v1\/agents\/([^/]+)\/key$/);
    if (keyRoute && (method === 'PUT' || method === 'DELETE')) {
      const agent = (state.agents as AgentView[]).find((a) => a.id === keyRoute[1]);
      if (!agent?.clave) return json(400, { message: 'Este agente no usa clave de API.' });
      agent.clave = { ...agent.clave, presente: method === 'PUT', origen: method === 'PUT' ? 'guardada' : null };
      return json(200, agent);
    }
    const agentRoute = path.match(/^\/api\/v1\/agents\/([^/]+)(\/probe)?$/);
    if (agentRoute && (method === 'POST' || method === 'PATCH')) {
      const agent = (state.agents as AgentView[]).find((a) => a.id === agentRoute[1]);
      if (!agent) return json(404, { message: 'agente no encontrado' });
      if (method === 'POST') Object.assign(agent, state.probeResults[agent.id] ?? {});
      else {
        const { conexion, ...rest } = body as { conexion?: 'cli' | 'api' };
        Object.assign(agent, rest);
        if (conexion !== undefined) agent.conexion = { ...agent.conexion, activa: conexion };
      }
      return json(200, agent);
    }

    const decision = path.match(/^\/api\/v1\/approvals\/([^/]+)\/decision$/);
    if (method === 'POST' && decision) {
      const found = state.approvals.find((a) => a.id === decision[1]);
      if (!found) return json(409, { message: 'La solicitud de permiso ya fue resuelta (puede haber vencido).' });
      state.approvals = state.approvals.filter((a) => a.id !== found.id);
      return json(200, { ...found, estado: body!['decision'] === 'permitir' ? 'permitido' : 'denegado' });
    }

    const roleRoute = path.match(/^\/api\/v1\/roles\/([^/]+)$/);
    if (roleRoute) {
      const rol = decodeURIComponent(roleRoute[1]!);
      const found = state.roles.find((r) => r.rol === rol);
      if (method === 'PUT') {
        const saved = { rol, titulo: body!['titulo'] ?? found?.titulo ?? '', descripcion: body!['descripcion'] ?? found?.descripcion ?? '', plantilla: body!['plantilla'] };
        state.roles = [...state.roles.filter((r) => r.rol !== rol), saved];
        return json(200, saved);
      }
      if (method === 'DELETE') {
        if (found === undefined) return json(404, { message: `plantilla no encontrada: ${rol}` });
        state.roles = state.roles.filter((r) => r.rol !== rol);
        return json(204, undefined);
      }
    }

    if (method === 'PATCH' && path === '/api/v1/settings') {
      const result = validateSettingsPatch(body ?? {});
      if (!result.ok) return json(400, { message: `Ajustes inválidos — ${Object.entries(result.errors).map(([k, m]) => `${k}: ${m}`).join('; ')}.` });
      Object.assign(state.settings, result.value);
      state.queue.paralelismo = state.settings.paralelismo;
      return json(200, { valores: state.settings, definiciones: SETTING_DEFS });
    }

    if (method === 'POST' && (path === '/api/v1/queue/pause' || path === '/api/v1/queue/resume')) {
      const pausar = path.endsWith('pause');
      state.settings.colaPausada = pausar;
      state.queue.pausada = pausar;
      state.queue.motivoPausa = pausar ? 'manual' : null;
      return json(200, state.queue);
    }

    const fork = path.match(/^\/api\/v1\/tasks\/([^/]+)\/fork$/);
    if (method === 'POST' && fork) {
      const c = card(fork[1]!);
      if (!c) return json(404, { message: 'tarea no encontrada' });
      if (c.paso) c.paso.fork = Boolean(body!['fork']);
      return json(204, undefined);
    }

    if (method === 'POST' && path === '/api/v1/tasks/enqueue') {
      const ids = body!['ids'] as string[];
      const resultados = ids.map((id) => {
        const forcedResult = state.enqueueResults[id];
        if (forcedResult) return forcedResult;
        const c = card(id);
        if (c) c.estado = 'encolada';
        return { id, ok: true };
      });
      return json(200, { resultados });
    }

    const reviewRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)\/revision$/);
    if (method === 'GET' && reviewRoute) return json(200, state.reviews[reviewRoute[1]!] ?? { runs: [] });

    const competitionRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)\/competencia$/);
    if (competitionRoute) {
      const id = competitionRoute[1]!;
      if (method === 'POST') {
        const rivales = body!['rivales'] as Array<{ agentId: string }>;
        const own = card(id);
        state.competitions[id] = {
          id: 'g1',
          tareas: [
            { id, titulo: own?.titulo ?? id, estado: own?.estado ?? 'backlog', archivada: false, agentId: own?.paso?.agentId ?? null, modelo: own?.paso?.modelo ?? null },
            ...rivales.map((r, i) => ({ id: `${id}-r${i + 1}`, titulo: `${own?.titulo ?? id} · ${r.agentId}`, estado: own?.estado ?? ('backlog' as const), archivada: false, agentId: r.agentId, modelo: null })),
          ],
        };
      }
      return json(200, { grupo: state.competitions[id] ?? null });
    }

    const attachmentRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)\/adjuntos(?:\/([^/]+))?$/);
    if (attachmentRoute) {
      const id = attachmentRoute[1]!;
      const current = state.attachments[id] ?? [];
      if (method === 'POST') {
        const nombre = String(body!['nombre']);
        state.attachments[id] = [...current.filter((a) => a.nombre !== nombre), { nombre, bytes: Math.floor((String(body!['contenido']).length * 3) / 4), ruta: `/datos/adjuntos/${id}/${nombre}`, createdAt: 0 }];
      }
      if (method === 'DELETE') state.attachments[id] = current.filter((a) => a.nombre !== decodeURIComponent(attachmentRoute[2] ?? ''));
      return json(200, state.attachments[id] ?? current);
    }

    const undoRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)\/deshacer$/);
    if (undoRoute) {
      const nada: UndoPreview = { disponible: false, motivo: 'La tarea no dejó cambios para deshacer.', repos: [] };
      const current = state.undo[undoRoute[1]!] ?? nada;
      if (method === 'GET') return json(200, current);
      state.undo[undoRoute[1]!] = nada;
      return json(200, { repos: current.repos.map((r) => ({ raiz: r.raiz, archivos: r.archivos.length })) });
    }

    const isolatedRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)\/copia(\/aplicar)?$/);
    if (isolatedRoute) {
      const id = isolatedRoute[1]!;
      const current = state.isolated[id] ?? { aislar: card(id)?.aislar ?? false, estado: 'sin-copia' as const, repos: [] };
      if (method === 'POST') state.isolated[id] = { ...current, estado: 'aplicada', repos: current.repos.map((r) => ({ ...r, archivos: [] })) };
      if (method === 'DELETE') state.isolated[id] = { ...current, estado: 'sin-copia', repos: [] };
      return json(200, state.isolated[id] ?? current);
    }

    const commitRoute = path.match(/^\/api\/v1\/tasks\/([^/]+)\/commit$/);
    if (commitRoute) {
      if (method === 'GET') return json(200, state.commitPreviews[commitRoute[1]!] ?? { modo: '', repos: [], commits: [] });
      const c = card(commitRoute[1]!);
      if (!c) return json(404, { message: 'no existe' });
      if (body!['aprobar'] === true && c.estado === 'revision') c.estado = 'hecha';
      const repos = body!['repos'] as Array<{ raiz: string; rama: string; rutas: string[] }>;
      return json(200, { task: c, commits: repos.map((r, i) => ({ raiz: r.raiz, rama: r.rama, commit: `${i}`.padEnd(40, 'c'), archivos: r.rutas })) });
    }

    const cambios = path.match(/^\/api\/v1\/tasks\/([^/]+)\/cambios$/);
    if (method === 'POST' && cambios) {
      const c = card(cambios[1]!);
      if (!c) return json(404, { message: 'no existe' });
      if (c.estado !== 'revision') return json(409, { message: `Solo se piden cambios a una tarea en Revisión (esta está "${c.estado}").` });
      const last = c.pasos.at(-1);
      if (last) c.pasos.push({ ...last, id: `${last.id}-cambios`, orden: last.orden + 1, rol: 'directo', estado: 'pendiente', instrucciones: String(body!['comentario']).trim() });
      c.totalPasos = c.pasos.length;
      c.estado = 'encolada';
      return json(200, c);
    }

    const transition = path.match(/^\/api\/v1\/tasks\/([^/]+)\/transition$/);
    if (method === 'POST' && transition) {
      const c = card(transition[1]!);
      if (!c) return json(404, { message: 'tarea no encontrada' });
      c.estado = body!['to'] as TaskEstado;
      return json(200, c);
    }

    const patch = path.match(/^\/api\/v1\/tasks\/([^/]+)$/);
    if (method === 'PATCH' && patch) {
      const c = card(patch[1]!);
      if (!c) return json(404, { message: 'tarea no encontrada' });
      Object.assign(c, {
        titulo: body!['titulo'] ?? c.titulo,
        descripcion: body!['descripcion'] ?? c.descripcion,
        promptMejorado: body!['promptMejorado'] !== undefined ? body!['promptMejorado'] : c.promptMejorado,
        revisarCambios: body!['revisarCambios'] ?? c.revisarCambios,
        usarMapa: body!['usarMapa'] ?? c.usarMapa,
        pedirSugerencias: body!['pedirSugerencias'] ?? c.pedirSugerencias,
        aislar: body!['aislar'] ?? c.aislar,
        criterios: body!['criterios'] ?? c.criterios,
        repetirCadaDias: body!['repetirCadaDias'] === undefined ? c.repetirCadaDias : body!['repetirCadaDias'],
      });
      return json(200, c);
    }

    // --- catálogo (módulo Proyectos) ---
    const domainsNow = () => {
      const byId = new Map<string, { id: string; nombre: string; color: string; orden: number }>();
      for (const p of state.projects) if (p.dominio) byId.set(p.dominio.id, { id: p.dominio.id, nombre: p.dominio.nombre, color: p.dominio.color, orden: p.dominio.orden });
      for (const d of state.emptyDomains) byId.set(d.id, d);
      return [...byId.values()].sort((a, b) => a.orden - b.orden);
    };
    if (method === 'GET' && path === '/api/v1/projects/actividad') {
      return json(
        200,
        Object.entries(state.history)
          .filter(([, items]) => items.length > 0)
          .map(([projectId, items]) => ({ projectId, ultimaAt: Math.max(...items.map((i) => i.run.startedAt)), runs: items.length })),
      );
    }
    const historyRoute = path.match(/^\/api\/v1\/projects\/([^/]+)\/historial$/);
    if (method === 'GET' && historyRoute) {
      const projectId = decodeURIComponent(historyRoute[1]!);
      const project = state.projects.find((p) => p.id === projectId);
      if (!project) return json(404, { message: `proyecto no encontrado: ${projectId}` });
      const texto = (url.searchParams.get('texto') ?? '').toLowerCase();
      const limit = Number(url.searchParams.get('limit') ?? 20);
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const estado = url.searchParams.get('estado');
      const agentId = url.searchParams.get('agentId');
      const taskId = url.searchParams.get('taskId');
      const desde = url.searchParams.has('desde') ? Number(url.searchParams.get('desde')) : null;
      const hasta = url.searchParams.has('hasta') ? Number(url.searchParams.get('hasta')) : null;
      const matches = (state.history[projectId] ?? []).filter(
        (i) =>
          (texto === '' || [i.prompt, i.respuesta, i.run.error, i.tarea.titulo].some((x) => (x ?? '').toLowerCase().includes(texto))) &&
          (estado === null || i.run.estado === estado) &&
          (agentId === null || i.run.agentId === agentId) &&
          (taskId === null || i.tarea.id === taskId) &&
          (desde === null || i.run.startedAt >= desde) &&
          (hasta === null || i.run.startedAt < hasta),
      );
      return json(200, {
        proyecto: { id: project.id, nombre: project.nombre, dominio: project.dominio ? { nombre: project.dominio.nombre, color: project.dominio.color } : null },
        total: matches.length,
        items: matches.slice(offset, offset + limit),
      });
    }
    if (path === '/api/v1/conexiones' && method === 'GET') return json(200, state.connections);
    if (/^\/api\/v1\/conexiones\/proyectos\/[^/]+$/.test(path) && method === 'GET') return json(200, state.projectMcp);
    if (/^\/api\/v1\/conexiones\/proyectos\/[^/]+\/permisos$/.test(path) && method === 'PUT') {
      const { host, permisos } = body as { host: string; permisos: ProjectMcpServer['hosts'][number]['permisos'] };
      for (const server of state.projectMcp) for (const item of server.hosts) if (item.host === host) item.permisos = permisos;
      return json(200, { escritos: [], avisos: [] });
    }
    const wholeRoute = path.match(/^\/api\/v1\/conexiones\/proyectos\/([^/]+)\/servidores$/);
    if (wholeRoute && method === 'PUT') {
      const projectId = wholeRoute[1]!;
      const items = (body as { servidores: Array<{ host: string }> }).servidores;
      state.connections.servidoresCompletos = [...state.connections.servidoresCompletos.filter((a) => a.projectId !== projectId), ...items.map((a) => ({ ...a, projectId, mcp: state.connections.hosts.find((h) => h.host === a.host)?.mcp ?? null }))];
      return json(200, { escritos: [], avisos: [] });
    }
    const extrasRoute = path.match(/^\/api\/v1\/conexiones\/proyectos\/([^/]+)\/adicionales$/);
    if (extrasRoute && method === 'PUT') {
      const projectId = extrasRoute[1]!;
      const items = (body as { adicionales: Array<{ host: string; base: string }> }).adicionales;
      state.connections.adicionales = [...state.connections.adicionales.filter((a) => a.projectId !== projectId), ...items.map((a) => ({ ...a, projectId, mcp: state.connections.hosts.find((h) => h.host === a.host)?.mcp ?? null }))];
      return json(200, { escritos: [], avisos: [] });
    }
    if (path === '/api/v1/conexiones/hosts' && method === 'POST') {
      const host = { id: `h-${state.connections.hosts.length + 1}`, ...(body as Omit<DbHost, 'id'>) };
      state.connections.hosts.push(host);
      state.connections.sinClasificar = state.connections.sinClasificar.filter((s) => s.host !== host.host);
      return json(201, host);
    }
    const hostRoute = path.match(/^\/api\/v1\/conexiones\/hosts\/([^/]+)$/);
    if (hostRoute) {
      if (method === 'DELETE') {
        state.connections.hosts = state.connections.hosts.filter((h) => h.id !== hostRoute[1]);
        return json(204, undefined);
      }
      state.connections.hosts = state.connections.hosts.map((h) => (h.id === hostRoute[1] ? { ...h, ...(body as Omit<DbHost, 'id'>) } : h));
      return json(200, state.connections.hosts.find((h) => h.id === hostRoute[1]));
    }
    const connectionRoute = path.match(/^\/api\/v1\/conexiones\/componentes\/([^/]+)$/);
    if (connectionRoute) {
      state.connections.conexiones = state.connections.conexiones.map((c) => {
        if (c.componentId !== connectionRoute[1]) return c;
        if (method === 'DELETE') return { ...c, difiere: false, guardada: c.detectada?.host != null && c.detectada.base !== null ? { host: c.detectada.host, base: c.detectada.base, appEnv: c.detectada.appEnv, manual: false, actualizadaAt: 1_000 } : null };
        const { host, base } = body as { host: string; base: string };
        return { ...c, guardada: { host, base, appEnv: null, manual: true, actualizadaAt: 1_000 } };
      });
      return json(204, undefined);
    }
    if (/^\/api\/v1\/conexiones\/proyectos\/[^/]+\/sincronizar$/.test(path) && method === 'POST') return json(200, { escritos: ['/x/.mcp.json'], avisos: [] });
    const componentGit = path.match(/^\/api\/v1\/projects\/[^/]+\/componentes\/[^/]+\/git(\/cambio|\/commit\/[^/]+)?$/);
    if (method === 'GET' && componentGit) {
      if (componentGit[1] === undefined) {
        if (!state.gitRepo) return json(200, { repo: false, rama: null, adelante: null, atras: null, cambios: [], ocultos: 0, commits: [], ramas: [], ramasOmitidas: 0 });
        return json(200, {
          repo: true, rama: 'develop', adelante: 2, atras: 0, ocultos: 1,
          cambios: [{ ruta: 'src/horno.ts', rutaAnterior: null, estado: 'modificado', preparado: false }, { ruta: 'nuevo.md', rutaAnterior: null, estado: 'nuevo', preparado: true }],
          commits: [{ hash: 'abc1234def', corto: 'abc1234', autor: 'Horno', fecha: 1_000, mensaje: 'feat: pan nuevo' }],
          ramas: [
            { nombre: 'develop', actual: true, remota: false, fecha: 3_000 },
            { nombre: 'feature/pan', actual: false, remota: false, fecha: 2_000 },
            { nombre: 'origin/hotfix', actual: false, remota: true, fecha: 1_000 },
          ],
          ramasOmitidas: 0,
        });
      }
      const archivo = componentGit[1] === '/cambio' ? (url.searchParams.get('ruta') ?? '') : 'commit.ts';
      return json(200, { truncado: false, diff: `diff --git a/${archivo} b/${archivo}\n--- a/${archivo}\n+++ b/${archivo}\n@@ -1 +1 @@\n-viejo\n+nuevo\n` });
    }
    const componentFiles = path.match(/^\/api\/v1\/projects\/[^/]+\/componentes\/[^/]+\/(archivos|archivo|documentos)$/);
    if (method === 'GET' && componentFiles) {
      const ruta = url.searchParams.get('ruta') ?? '';
      if (componentFiles[1] === 'documentos') return json(200, { rutas: ['README.md', 'docs/guia.md'], truncado: false });
      if (componentFiles[1] === 'archivos') {
        return json(200, ruta === ''
          ? { ruta, truncado: false, entradas: [{ nombre: 'docs', ruta: 'docs', tipo: 'carpeta', tamano: null }, { nombre: 'README.md', ruta: 'README.md', tipo: 'archivo', tamano: 2048 }, { nombre: 'logo.png', ruta: 'logo.png', tipo: 'archivo', tamano: 10 }] }
          : { ruta, truncado: false, entradas: [{ nombre: 'guia.md', ruta: 'docs/guia.md', tipo: 'archivo', tamano: 20 }] });
      }
      if (ruta === 'logo.png') return json(200, { ruta, tamano: 10, modificadoAt: 1_000, markdown: false, binario: true, truncado: false, contenido: null });
      return json(200, { ruta, tamano: 2048, modificadoAt: 1_000, markdown: ruta.endsWith('.md'), binario: false, truncado: false, contenido: `# Título de ${ruta}\n\nCuerpo del horno.` });
    }
    const projectMapView = path.match(/^\/api\/v1\/projects\/([^/]+)\/mapa\/([^/]+)$/);
    if (method === 'GET' && projectMapView) {
      const projectId = decodeURIComponent(projectMapView[1]!);
      const componentId = decodeURIComponent(projectMapView[2]!);
      const mapa = (state.projectMaps[projectId] ?? []).find((m) => m.componentId === componentId)?.map;
      if (mapa == null) return json(404, { message: `mapa no encontrado: ${componentId}` });
      const nombre = state.projects.find((p) => p.id === projectId)?.componentes.find((c) => c.id === componentId)?.nombre ?? '?';
      return json(200, { componentId, nombre, commit: mapa.commit, archivos: mapa.archivos, descritos: mapa.descritos, generadaAt: mapa.generadaAt, indice: `# Mapa de ${nombre}\n\n- src/: 3 archivos`, mapa: `# Mapa de ${nombre}\n\n- src/main.ts — 10 líneas · exporta arrancar`, archivo: `/datos/mapas/${componentId}.md` });
    }
    const projectMap = path.match(/^\/api\/v1\/projects\/([^/]+)\/mapa$/);
    if (projectMap) {
      const projectId = decodeURIComponent(projectMap[1]!);
      const project = state.projects.find((p) => p.id === projectId);
      if (project === undefined) return json(404, { message: `proyecto no encontrado: ${projectId}` });
      const current = (): ProjectMapState[] => state.projectMaps[projectId] ?? project.componentes.map((c) => ({ componentId: c.id, map: null, commitActual: 'abc', vigente: false }));
      if (method === 'GET') return json(200, { componentes: current() });
      if (method === 'POST') {
        const wanted = body?.['componentId'] as string | undefined;
        const targets = project.componentes.filter((c) => wanted === undefined || c.id === wanted);
        const errores = targets.flatMap((c) => (state.mapErrors[c.id] === undefined ? [] : [{ componentId: c.id, mensaje: state.mapErrors[c.id]! }]));
        const ok = targets.filter((c) => state.mapErrors[c.id] === undefined);
        state.projectMaps[projectId] = current().map((m) => (ok.some((c) => c.id === m.componentId) ? { ...m, vigente: true, map: { id: `m-${m.componentId}`, commit: 'abc', archivos: 12, descritos: state.mapDescribed ? 9 : 0, generadaAt: Date.now() } } : m));
        return json(200, { maps: ok.map((c) => ({ componentId: c.id })), errores, avisos: state.mapAvisos });
      }
    }
    const projectDetail = path.match(/^\/api\/v1\/projects\/([^/]+)\/(resumen|sesiones|consumo)$/);
    if (method === 'GET' && projectDetail) {
      const projectId = decodeURIComponent(projectDetail[1]!);
      if (!state.projects.some((p) => p.id === projectId)) return json(404, { message: `proyecto no encontrado: ${projectId}` });
      if (projectDetail[2] === 'resumen') return json(200, state.summaries[projectId] ?? defaultOverview(state, projectId));
      if (projectDetail[2] === 'sesiones') {
        return json(
          200,
          state.projectSessions[projectId] ??
            state.sessions.flatMap((sess) =>
              sess.vinculos
                .filter((v) => v.projectId === projectId)
                .map((v) => ({ id: v.bindingId, agentId: sess.agentId, sessionRef: sess.sessionRef, cwd: sess.cwd, titulo: sess.titulo ?? null, activo: true, updatedAt: sess.ultimaActividad })),
            ),
        );
      }
      const hasta = url.searchParams.has('hasta') ? Number(url.searchParams.get('hasta')) : Date.now();
      const desde = url.searchParams.has('desde') ? Number(url.searchParams.get('desde')) : hasta - 30 * 24 * 60 * 60 * 1000;
      if (desde >= hasta) return json(400, { message: 'El rango es inválido: "desde" debe ser anterior a "hasta".' });
      return json(200, state.usage[projectId] ?? defaultUsage(state, projectId, desde, hasta));
    }
    if (method === 'GET' && path === '/api/v1/catalog') {
      return json(200, {
        archivo: { ruta: '/x/seeds.json', existe: true },
        dominios: domainsNow().map((d) => ({
          ...d,
          proyectos: state.projects
            .filter((p) => p.dominio?.id === d.id)
            .map((p) => {
              const tasks = state.board.filter((c) => c.proyecto.id === p.id);
              return {
                id: p.id,
                nombre: p.nombre,
                descripcion: p.descripcion,
                tareas: tasks.length,
                tareasActivas: tasks.filter((c) => c.estado === 'encolada' || c.estado === 'ejecutando').length,
                vinculos: state.sessions.reduce((n, sess) => n + sess.vinculos.filter((v) => v.projectId === p.id).length, 0),
                componentes: p.componentes.map((c) => ({ id: c.id, nombre: c.nombre, tipo: c.tipo, cwd: c.cwd, cwdExiste: !c.cwd.includes('missing'), url: c.url })),
              };
            }),
        })),
      });
    }
    if (method === 'POST' && path === '/api/v1/dispatch') return json(202, { taskId: 't-despacho', runId: 'run-despacho' });
    if (method === 'POST' && path === '/api/v1/domains') {
      if (domainsNow().some((d) => d.nombre === body!['nombre'])) return json(409, { message: `Ya existe un dominio "${body!['nombre']}".` });
      const dom = { id: `d-nuevo-${state.emptyDomains.length + 1}`, nombre: body!['nombre'] as string, color: body!['color'] as string, orden: domainsNow().length };
      state.emptyDomains.push(dom);
      return json(201, dom);
    }
    const domainOp = path.match(/^\/api\/v1\/domains\/([^/]+)$/);
    if (domainOp && (method === 'PATCH' || method === 'DELETE')) {
      const dom = domainsNow().find((d) => d.id === domainOp[1]);
      if (!dom) return json(404, { message: 'dominio no encontrado' });
      if (method === 'DELETE') {
        state.emptyDomains = state.emptyDomains.filter((d) => d.id !== dom.id);
        return json(204, undefined);
      }
      const apply = (target: { nombre: string; color: string }) => Object.assign(target, { nombre: body!['nombre'] ?? target.nombre, color: body!['color'] ?? target.color });
      for (const p of state.projects) if (p.dominio?.id === dom.id) apply(p.dominio);
      for (const d of state.emptyDomains) if (d.id === dom.id) apply(d);
      return json(200, { ...dom, ...(body as object) });
    }
    if (method === 'POST' && path === '/api/v1/projects') {
      const dom = domainsNow().find((d) => d.id === body!['domainId']);
      if (!dom) return json(404, { message: 'dominio no encontrado' });
      if (state.projects.some((p) => p.dominio?.id === dom.id && p.nombre === body!['nombre'])) return json(409, { message: `"${dom.nombre}" ya tiene un proyecto "${body!['nombre']}".` });
      const project = { id: `p-nuevo-${state.projects.length + 1}`, domainId: dom.id, nombre: body!['nombre'] as string, descripcion: (body!['descripcion'] as string | undefined) ?? null, createdAt: 1, dominio: dom, componentes: [] } as ProjectSummary;
      state.projects.push(project);
      return json(201, project);
    }
    const projectOp = path.match(/^\/api\/v1\/projects\/([^/]+)$/);
    if (projectOp && (method === 'PATCH' || method === 'DELETE')) {
      const project = state.projects.find((p) => p.id === projectOp[1]);
      if (!project) return json(404, { message: 'proyecto no encontrado' });
      if (method === 'DELETE') {
        const tareas = state.board.filter((c) => c.proyecto.id === project.id).length;
        state.board = state.board.filter((c) => c.proyecto.id !== project.id);
        state.projects = state.projects.filter((p) => p !== project);
        return json(200, { tareas });
      }
      if (body!['domainId'] !== undefined && body!['domainId'] !== project.dominio?.id) {
        const destino = domainsNow().find((d) => d.id === body!['domainId']);
        if (!destino) return json(404, { message: 'dominio no encontrado' });
        const nombre = (body!['nombre'] as string | undefined) ?? project.nombre;
        if (state.projects.some((p) => p !== project && p.dominio?.id === destino.id && p.nombre === nombre)) return json(409, { message: `"${destino.nombre}" ya tiene un proyecto "${nombre}".` });
        // El dominio de origen sigue existiendo aunque quede vacío (como en el servidor).
        if (project.dominio && !state.projects.some((p) => p !== project && p.dominio?.id === project.dominio!.id) && !state.emptyDomains.some((d) => d.id === project.dominio!.id)) {
          state.emptyDomains.push({ ...project.dominio });
        }
        state.emptyDomains = state.emptyDomains.filter((d) => d.id !== destino.id);
        Object.assign(project, { domainId: destino.id, dominio: { ...destino } });
      }
      Object.assign(project, { nombre: body!['nombre'] ?? project.nombre, descripcion: body!['descripcion'] !== undefined ? body!['descripcion'] : project.descripcion });
      return json(200, project);
    }
    const addComponent = path.match(/^\/api\/v1\/projects\/([^/]+)\/components$/);
    if (method === 'POST' && addComponent) {
      const project = state.projects.find((p) => p.id === addComponent[1]);
      if (!project) return json(404, { message: 'proyecto no encontrado' });
      if (!String(body!['cwd']).startsWith('/')) return json(400, { message: `La ruta debe ser absoluta (empieza con /): "${body!['cwd']}".` });
      const component = { id: `c-nuevo-${project.componentes.length + 1}`, projectId: project.id, nombre: body!['nombre'] as string, tipo: body!['tipo'] as 'api', cwd: body!['cwd'] as string, url: (body!['url'] as string | undefined) ?? null, verificacion: null };
      project.componentes.push(component);
      return json(201, component);
    }
    const componentOp = path.match(/^\/api\/v1\/components\/([^/]+)$/);
    if (componentOp && (method === 'PATCH' || method === 'DELETE')) {
      const project = state.projects.find((p) => p.componentes.some((c) => c.id === componentOp[1]));
      const component = project?.componentes.find((c) => c.id === componentOp[1]);
      if (!project || !component) return json(404, { message: 'componente no encontrado' });
      if (method === 'DELETE') {
        project.componentes = project.componentes.filter((c) => c !== component);
        return json(200, { tareasLimpiadas: 0 });
      }
      Object.assign(component, { nombre: body!['nombre'] ?? component.nombre, tipo: body!['tipo'] ?? component.tipo, cwd: body!['cwd'] ?? component.cwd, ...('url' in body! ? { url: body!['url'] } : {}) });
      return json(200, component);
    }

    if (path === '/api/v1/db' && method === 'GET') return json(200, state.db);
    if (path === '/api/v1/db/postgres' && method === 'PUT') {
      if (!body!['password'] && !state.db.postgres.passwordGuardada) return json(400, { message: 'Falta la contraseña (no hay una guardada).' });
      state.db.postgres = {
        configurado: true,
        host: body!['host'],
        port: body!['port'],
        database: body!['database'],
        user: body!['user'],
        ssl: body!['ssl'] === true,
        passwordGuardada: true,
      };
      return json(200, state.db);
    }
    if (path === '/api/v1/db/postgres/probar' && method === 'POST') {
      return json(200, { ok: true, version: '16.4', migraciones: { aplicadas: 0, total: 1 } });
    }
    if (path === '/api/v1/db/postgres/migrar' && method === 'POST') return json(200, { aplicadas: 1, total: 1 });
    if (path === '/api/v1/db/transferir' && method === 'POST') {
      return json(200, { tablas: { tasks: 3 }, total: 42, ms: 1200, origen: state.db.motor, destino: body!['destino'] });
    }
    if (path === '/api/v1/db/motor' && method === 'POST') {
      const requiereReinicio = body!['motor'] !== state.db.motor;
      return json(200, { motor: body!['motor'], requiereReinicio });
    }

    const archiveOp = path.match(/^\/api\/v1\/tasks\/([^/]+)\/(archive|unarchive)$/);
    if (method === 'POST' && archiveOp) {
      const [, taskId, op] = archiveOp;
      if (op === 'archive') {
        const card = state.board.find((c) => c.id === taskId);
        if (!card) return json(404, { message: 'tarea no encontrada' });
        if (card.estado !== 'hecha') return json(409, { message: `Solo se archivan tareas hechas (esta está "${card.estado}").` });
        state.board = state.board.filter((c) => c !== card);
        state.archived.unshift(card);
        return json(200, card);
      }
      const card = state.archived.find((c) => c.id === taskId);
      if (!card) return json(404, { message: 'tarea no encontrada' });
      state.archived = state.archived.filter((c) => c !== card);
      state.board.push(card);
      return json(200, card);
    }
    if (method === 'POST' && path === '/api/v1/tasks/archive-done') {
      const done = state.board.filter((c) => c.estado === 'hecha');
      state.board = state.board.filter((c) => c.estado !== 'hecha');
      state.archived.unshift(...done);
      return json(200, { archivadas: done.length });
    }
    if (method === 'GET' && path === '/api/v1/archive') {
      const texto = (url.searchParams.get('texto') ?? '').toLowerCase();
      const projectId = url.searchParams.get('projectId') ?? '';
      const dominioId = url.searchParams.get('dominioId') ?? '';
      const limit = Number(url.searchParams.get('limit') ?? 50);
      const byTextAndDomain = state.archived.filter(
        (c) => (dominioId === '' || c.dominio?.id === dominioId) && (texto === '' || c.titulo.toLowerCase().includes(texto) || c.descripcion.toLowerCase().includes(texto)),
      );
      const matches = byTextAndDomain.filter((c) => projectId === '' || c.proyecto.id === projectId);
      const proyectos = [...new Map(byTextAndDomain.map((c) => [c.proyecto.id, c])).values()].map((c) => ({
        id: c.proyecto.id,
        nombre: c.proyecto.nombre,
        dominio: c.dominio ? { id: c.dominio.id, nombre: c.dominio.nombre, color: c.dominio.color } : null,
        total: byTextAndDomain.filter((x) => x.proyecto.id === c.proyecto.id).length,
      }));
      return json(200, {
        total: matches.length,
        proyectos,
        items: matches.slice(0, limit).map((c) => ({
          id: c.id,
          titulo: c.titulo,
          descripcion: c.descripcion,
          proyecto: c.proyecto,
          dominio: c.dominio ? { nombre: c.dominio.nombre, color: c.dominio.color } : null,
          archivadaAt: c.updatedAt,
          createdAt: c.createdAt,
          ultimoRun: c.ultimoRun,
        })),
      });
    }

    const budgetOf = path.match(/^\/api\/v1\/projects\/([^/]+)\/presupuesto$/);
    if (budgetOf) {
      const current = state.budgets[budgetOf[1]!] ?? { limiteUsd: null, gastadoUsd: 0, desde: 0, agotado: false };
      if (method === 'PUT') {
        const limiteUsd = body!['limiteUsd'] as number | null;
        state.budgets[budgetOf[1]!] = { ...current, limiteUsd, agotado: limiteUsd !== null && current.gastadoUsd >= limiteUsd };
      }
      return json(200, state.budgets[budgetOf[1]!] ?? current);
    }

    const lessonsOf = path.match(/^\/api\/v1\/projects\/([^/]+)\/lecciones(?:\/([^/]+))?$/);
    if (lessonsOf) {
      const [, projectId, lessonId] = lessonsOf as unknown as [string, string, string | undefined];
      const list = state.lessons[projectId] ?? [];
      if (method === 'GET') return json(200, list);
      if (method === 'POST') {
        const lesson: ProjectLesson = { id: `l-${list.length + 1}`, texto: String(body!['texto']).trim(), origen: 'manual', taskId: null, createdAt: Date.now() };
        state.lessons[projectId] = [lesson, ...list];
        return json(201, lesson);
      }
      if (method === 'DELETE') {
        state.lessons[projectId] = list.filter((l) => l.id !== lessonId);
        return json(204, null);
      }
    }
    if (method === 'GET' && path === '/api/v1/pipelines') return json(200, state.pipelines);
    if (method === 'POST' && path === '/api/v1/pipelines') {
      const saved: PipelinePreset = { id: `pl-${state.pipelines.length + 1}`, nombre: body!['nombre'] as string, descripcion: '', pasos: body!['pasos'] as PipelinePreset['pasos'], updatedAt: 1 };
      state.pipelines = [...state.pipelines.filter((p) => p.nombre !== saved.nombre), saved];
      return json(201, saved);
    }
    if (method === 'POST' && path === '/api/v1/pipelines/proponer') {
      return state.pipelinePlan === null ? json(400, { message: 'El servidor de mejora no está configurado.' }) : json(200, state.pipelinePlan);
    }
    const pipelineId = path.match(/^\/api\/v1\/pipelines\/([^/]+)$/);
    if (method === 'DELETE' && pipelineId) {
      state.pipelines = state.pipelines.filter((p) => p.id !== pipelineId[1]);
      return json(204, null);
    }

    if (method === 'POST' && path === '/api/v1/prompt/vista-previa') {
      // Una versión mínima de buildPrompt (servidor): variables reemplazadas, sin paso anterior, y el pedido al final si
      // la plantilla no usa {{descripcion}}.
      const pedido = ((body!['promptMejorado'] || body!['descripcion']) as string).trim();
      const role = state.roles.find((r) => r.rol === body!['rol']);
      const project = state.projects.find((p) => p.id === body!['projectId']);
      const ids = (body!['componentIds'] as string[] | undefined) ?? [];
      const componentes = (project?.componentes ?? []).filter((c) => ids.length === 0 || ids.includes(c.id)).map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`).join('\n');
      let prompt = pedido;
      if (role !== undefined) {
        prompt = role.plantilla
          .replace(/\n?\{\{handoff\}\}\n?/g, '\n')
          .replace('{{titulo}}', body!['titulo'] as string)
          .replace('{{descripcion}}', pedido)
          .replace('{{componentes}}', componentes || '(sin componentes registrados)')
          .trim();
        if (!role.plantilla.includes('{{descripcion}}') && pedido !== '') prompt = `${prompt}\n\n## Lo que pide la tarea\n\n${pedido}`;
      }
      return json(200, { prompt, conPlantilla: role !== undefined, usaMejorado: Boolean(body!['promptMejorado']) });
    }

    if (method === 'POST' && path === '/api/v1/prompt/mejorar') {
      if (!body!['descripcion']) return json(400, { message: 'Escribí una descripción antes de mejorarla.' });
      return json(200, { prompt: `MEJORADO: ${body!['descripcion']}` });
    }

    if (method === 'PUT' && path === '/api/v1/tasks/relations') {
      const ids = body!['ids'] as string[];
      const relacionId = `rel-${ids.length}-${ids[0]}`;
      ids.forEach((id, index) => {
        const card = state.board.find((c) => c.id === id);
        if (card) card.relacion = { id: relacionId, orden: index + 1, total: ids.length };
      });
      return json(200, { relacionId });
    }

    const unrelate = path.match(/^\/api\/v1\/tasks\/([^/]+)\/relation$/);
    if (method === 'DELETE' && unrelate) {
      const card = state.board.find((c) => c.id === unrelate[1]);
      if (!card) return json(404, { message: 'tarea no encontrada' });
      card.relacion = null;
      return json(204, undefined);
    }

    const related = path.match(/^\/api\/v1\/tasks\/([^/]+)\/related$/);
    if (method === 'GET' && related) {
      const card = state.board.find((c) => c.id === related[1]);
      if (!card) return json(404, { message: 'tarea no encontrada' });
      const others = card.relacion
        ? state.board
            .filter((c) => c.relacion?.id === card.relacion!.id && c.id !== card.id)
            .map((c) => ({ id: c.id, titulo: c.titulo, estado: c.estado, relacionOrden: c.relacion!.orden }))
            .sort((a, b) => (a.relacionOrden ?? 0) - (b.relacionOrden ?? 0))
        : [];
      return json(200, others);
    }

    if (method === 'POST' && path === '/api/v1/bindings') {
      const session = state.sessions.find((s) => s.sessionRef === body!['sessionRef']);
      const project = state.projects.find((p) => p.id === body!['projectId']);
      if (!session || !project) return json(404, { message: 'no encontrado' });
      const binding = { id: `b-${session.vinculos.length + 1}`, agentId: body!['agentId'], projectId: project.id, sessionRef: session.sessionRef, cwd: session.cwd, titulo: session.titulo ?? null, activo: true, updatedAt: 1 };
      session.vinculos.push({ bindingId: binding.id, projectId: project.id, proyecto: project.nombre, dominio: project.dominio ? { nombre: project.dominio.nombre, color: project.dominio.color } : null });
      return json(201, binding);
    }

    const unbind = path.match(/^\/api\/v1\/bindings\/([^/]+)$/);
    if (method === 'DELETE' && unbind) {
      for (const s of state.sessions) s.vinculos = s.vinculos.filter((v) => v.bindingId !== unbind[1]);
      return json(204, undefined);
    }

    const memoryOp = path.match(/^\/api\/v1\/sessions\/([^/]+)\/([^/]+)\/memoria$/);
    if (memoryOp && (method === 'GET' || method === 'POST')) {
      const key = `${decodeURIComponent(memoryOp[1]!)}/${decodeURIComponent(memoryOp[2]!)}`;
      if (method === 'GET') return json(200, { memoria: state.memories[key] ?? null });
      const next = state.memoryOnSave[key];
      if (next === undefined) return json(400, { message: 'Nada que guardar: la sesión no tiene runs del dashboard ni conversación.' });
      const memoria = { ...next.memoria, actualizadaAt: Date.now() };
      state.memories[key] = memoria;
      const session = state.sessions.find((s) => `${s.agentId}/${s.sessionRef}` === key);
      if (session) session.memoriaAt = memoria.actualizadaAt;
      return json(200, next.aviso === undefined ? { memoria } : { memoria, aviso: next.aviso });
    }

    const sessionOp = path.match(/^\/api\/v1\/sessions\/([^/]+)\/([^/]+)$/);
    if (sessionOp && (method === 'PATCH' || method === 'DELETE')) {
      const ref = decodeURIComponent(sessionOp[2]!);
      const session = state.sessions.find((s) => s.agentId === decodeURIComponent(sessionOp[1]!) && s.sessionRef === ref);
      if (!session) return json(404, { message: `sesión no encontrada: ${ref}` });
      if (method === 'DELETE') {
        state.sessions = state.sessions.filter((s) => s !== session);
        return json(204, undefined);
      }
      if (body!['titulo'] !== undefined) session.titulo = body!['titulo'];
      if (body!['archivada'] !== undefined) session.archivada = body!['archivada'];
      return json(204, undefined);
    }

    if (method === 'PUT' && path === '/api/v1/policies') {
      const agentId = (body!['agentId'] as string | undefined) ?? null;
      const projectId = (body!['projectId'] as string | undefined) ?? null;
      const existing = state.policies.find((p) => p.agentId === agentId && p.projectId === projectId);
      if (existing) existing.autoApprove = body!['autoApprove'];
      else state.policies.push({ id: `pol-${state.policies.length + 1}`, agentId, projectId, autoApprove: body!['autoApprove'] });
      return json(200, existing ?? state.policies.at(-1));
    }

    const removePolicy = path.match(/^\/api\/v1\/policies\/([^/]+)$/);
    if (method === 'DELETE' && removePolicy) {
      state.policies = state.policies.filter((p) => p.id !== removePolicy[1]);
      return json(204, undefined);
    }

    return json(404, { message: `sin ruta en la API falsa: ${method} ${path}` });
  });

  vi.stubGlobal('fetch', fetchMock);
  return {
    state,
    calls,
    fetch: fetchMock,
    // La vista previa del prompt es un POST que no cambia nada (solo arma texto): no cuenta como escritura.
    writes: () => calls.filter((c) => c.method !== 'GET' && c.path !== '/api/v1/prompt/vista-previa' && c.path !== '/api/v1/pipelines/proponer'),
    find: (method, prefix) => calls.filter((c) => c.method === method && c.path.startsWith(prefix)),
  };
}
