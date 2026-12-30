import { appPath } from './base';
import type {
  ProjectLesson,
  PipelinePlan,
  PipelinePreset,
  PipelineStep,
  PermisoModo,
  AgentCapabilities,
  AgentPatch,
  Approval,
  AgentView,
  AgentUsage,
  ArchivePage,
  CatalogView,
  Domain,
  CostReport,
  OpenAiPricesStatus,
  ApprovalView,
  RunChanges,
  TaskReview,
  CommitPreview,
  IsolatedState,
  UndoPreview,
  ProjectBudget,
  EffectivenessReport,
  SearchResults,
  TaskAttachment,
  CompetitionGroup,
  UndoResult,
  CommitRequest,
  CommitResult,
  TaskCommit,
  BoardCard,
  EnqueueResult,
  Policy,
  Project,
  QueueStatus,
  ProjectComponent,
  Run,
  RunEventRow,
  SessionBinding,
  SessionMemory,
  SessionView,
  Settings,
  SettingKey,
  Task,
  TaskEstado,
  TaskStep,
  ProjectActivity,
  ProjectHistoryPage,
  ProjectOverview,
  ProjectMapState,
  ProjectMapView,
  ComponentDirListing,
  ComponentDocList,
  ComponentFileView,
  ConnectionsSyncResult,
  DbPermiso,
  ExtraBase,
  ProjectMcpServer,
  WholeServer,
  ConnectionsView,
  DbHost,
  ComponentGitDiff,
  ComponentGitStatus,
  ProjectSessionLink,
  ProjectUsage,
  RunEstado,
} from '@aisd/core';
import { t } from '../i18n';

export type { ProjectAlert, ProjectOverview, ProjectSessionLink, ProjectUsage, ProjectUsageTotals } from '@aisd/core';

/** Filtros del historial de un proyecto (GET /projects/:id/historial). `desde`/`hasta` = epoch-ms sobre el inicio del run. */
export interface ProjectHistoryFilter {
  texto?: string;
  limit?: number;
  offset?: number;
  estado?: RunEstado;
  agentId?: string;
  taskId?: string;
  desde?: number;
  hasta?: number;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly detalles?: Array<{ campo: string; mensaje: string }>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface AgentSummary {
  id: string;
  tipo: string;
  nombre: string;
  modelos: string[];
  esfuerzos: string[];
  rolDefault: string | null;
  /** Con qué arranca una tarea nueva con este agente (null = el primer modelo / el esfuerzo del agente / preguntar). */
  modeloDefault: string | null;
  esfuerzoDefault: string | null;
  permisosDefault: PermisoModo | null;
  capacidades: AgentCapabilities;
}

export interface ProjectSummary extends Project {
  dominio: { id: string; nombre: string; color: string; orden: number } | null;
  componentes: ProjectComponent[];
}

export interface DispatchInput {
  projectId: string;
  agentId: string;
  prompt: string;
  modelo: string;
  esfuerzo?: string;
  sessionRef?: string;
  budgetUsd?: number;
  titulo?: string;
}

export interface AgentStepInput {
  /** `revision`: su veredicto decide si el pipeline sigue o le devuelve el trabajo al agente anterior. */
  tipo?: 'agente' | 'revision';
  agentId: string;
  rol: string;
  modelo: string;
  esfuerzo?: string;
  budgetUsd?: number;
  sessionRef?: string;
  fork?: boolean;
  permisos?: PermisoModo;
}

/** Un paso de agente o uno de verificación (corre el comando de verificación de los componentes; no lleva nada más). */
export type StepInput = AgentStepInput | { tipo: 'verificacion' };

/** Definición de un ajuste tal como la publica el servidor (la pantalla se arma a partir de esto). */
export type SettingDefinition =
  | { tipo: 'int'; def: number; min: number; max: number; etiqueta: string; ayuda: string; unidad?: string }
  | { tipo: 'bool'; def: boolean; etiqueta: string; ayuda: string; soloSi?: { ajuste: string; vacio: boolean; motivo: string } }
  | {
      tipo: 'text';
      def: string;
      maxLen: number;
      etiqueta: string;
      ayuda: string;
      placeholder?: string;
      formato?: 'url' | 'ruta' | 'carpeta' | 'agente' | 'modelo';
      agenteDe?: string;
      opciones?: Array<{ valor: string; etiqueta: string }>;
      soloSi?: { ajuste: string; vacio: boolean; motivo: string };
    };

export interface SettingsResponse {
  valores: Settings;
  definiciones: Record<SettingKey, SettingDefinition>;
}

export interface TaskInput {
  projectId: string;
  titulo: string;
  descripcion: string;
  componentIds?: string[];
  promptMejorado?: string;
  programadaAt?: number;
  revisarCambios?: boolean;
  usarMapa?: boolean;
  pedirSugerencias?: boolean; aislar?: boolean;
  criterios?: string;
  repetirCadaDias?: number | null;
  paso?: StepInput;
  pasos?: StepInput[];
}

export interface TaskPatchInput {
  titulo?: string;
  descripcion?: string;
  componentIds?: string[];
  promptMejorado?: string | null;
  programadaAt?: number | null;
  revisarCambios?: boolean;
  usarMapa?: boolean;
  pedirSugerencias?: boolean; aislar?: boolean;
  criterios?: string;
  repetirCadaDias?: number | null;
  paso?: StepInput | null;
  pasos?: StepInput[];
}

/** Otra tarea del grupo de relación (GET /tasks/:id/related). */
export interface RelatedTask {
  id: string;
  titulo: string;
  estado: TaskEstado;
  relacionOrden: number | null;
}

export type DbMotor = 'sqlite' | 'postgres';

export interface DbStatus {
  motor: DbMotor;
  archivoConfig: string;
  sqlite: { ruta: string; bytes: number | null };
  postgres: { configurado: boolean; host?: string; port?: number; database?: string; user?: string; ssl?: boolean; passwordGuardada: boolean };
}

export interface PgTestResult {
  ok: boolean;
  version?: string;
  migraciones?: { aplicadas: number; total: number };
  error?: string;
}

export interface TransferResult {
  tablas: Record<string, number>;
  total: number;
  ms: number;
  origen: DbMotor;
  destino: DbMotor;
}

export interface TaskDetail extends Task {
  pasos: TaskStep[];
  runs: Run[];
  commits: TaskCommit[];
}

export interface RunChangesResponse {
  cambios: RunChanges | null;
  /** Primeras líneas del diff completo. */
  diff: string | null;
  truncado: boolean;
}

/** Una plantilla (el marco del prompt de un paso): con variables, o un texto fijo (los antiguos prompts guardados). */
export interface RoleSummary {
  rol: string;
  /** '' = se muestra el `rol`. */
  titulo: string;
  descripcion: string;
  plantilla: string;
}

/** Lo necesario para armar el prompt del primer paso sin ejecutarlo. */
export interface PromptPreviewInput {
  titulo: string;
  descripcion: string;
  promptMejorado?: string | null;
  rol: string;
  projectId?: string;
  componentIds?: string[];
  criterios?: string;
}

/** Estado del acceso desde otra máquina: `requerido` = esta conexión necesita token; `autenticado` = ya lo tiene. */
export interface AccessState {
  requerido: boolean;
  autenticado: boolean;
}

/** Evento que dispara cualquier 401: la puerta de acceso lo escucha y pide el token. */
export const ACCESS_REQUIRED_EVENT = 'aisd:acceso-requerido';

export interface Health {
  ok: boolean;
  version: string;
  schemaVersion: string | null;
  runsActivos: number;
}

/**
 * Tope de una lectura (GET). Tras suspender la Mac o perder la red, una conexión puede quedar muerta sin avisar: sin tope,
 * el pedido no termina nunca, la consulta se queda «cargando» para siempre y React Query no lanza otra mientras ese
 * pedido siga en curso (la pantalla se congela hasta recargar). Las escrituras no llevan tope: pueden tardar de verdad
 * (mejorar un prompt con un agente) y un reintento duplicaría el cambio.
 */
export const READ_TIMEOUT_MS = 30_000;

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isRead = (init?.method ?? 'GET').toUpperCase() === 'GET' && init?.signal == null;
  const controller = isRead ? new AbortController() : undefined;
  const timer = controller === undefined ? undefined : setTimeout(() => controller.abort(), READ_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(appPath(path), {
      ...init,
      ...(controller === undefined ? {} : { signal: controller.signal }),
      headers: { ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }), ...init?.headers },
    });
  } catch (error) {
    if (controller?.signal.aborted === true) throw new ApiError(0, t('El servidor no respondió a tiempo.'));
    throw error;
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new Event(ACCESS_REQUIRED_EVENT));
    let message = `Error ${response.status}`;
    let detalles: ApiError['detalles'];
    try {
      const body = (await response.json()) as { message?: string; detalles?: ApiError['detalles'] };
      message = body.message ?? message;
      detalles = body.detalles;
    } catch {
      // cuerpo no JSON: se deja el mensaje genérico
    }
    throw new ApiError(response.status, message, detalles);
  }
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

function queryString(values: Record<string, number | string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== '') params.set(key, String(value));
  }
  return params.size === 0 ? '' : `?${params.toString()}`;
}

export const api = {
  health: () => request<Health>('/api/v1/health'),
  access: () => request<AccessState>('/api/v1/acceso'),
  login: (token: string) => request<void>('/api/v1/acceso', json('POST', { token })),
  logout: () => request<void>('/api/v1/acceso', json('DELETE')),
  exportRunsUrl: (query: string) => appPath(`/api/v1/export/runs${query}`),
  agents: () => request<AgentView[]>('/api/v1/agents'),
  probeAgent: (id: string) => request<AgentView>(`/api/v1/agents/${id}/probe`, json('POST')),
  agentUsage: (id: string, refrescar = false) => request<AgentUsage>(`/api/v1/agents/${id}/uso${refrescar ? '?refrescar=1' : ''}`),
  probeAllAgents: () => request<AgentView[]>('/api/v1/agents/probe', json('POST')),
  /** La clave viaja una sola vez en este PUT; la respuesta nunca la trae de vuelta. */
  setAgentKey: (id: string, valor: string) => request<AgentView>(`/api/v1/agents/${id}/key`, json('PUT', { valor })),
  clearAgentKey: (id: string) => request<AgentView>(`/api/v1/agents/${id}/key`, json('DELETE')),
  updateAgent: (id: string, patch: AgentPatch) => request<AgentView>(`/api/v1/agents/${id}`, json('PATCH', patch)),
  roles: () => request<RoleSummary[]>('/api/v1/roles'),
  setRole: (rol: string, body: { plantilla: string; titulo?: string; descripcion?: string }) => request<RoleSummary>(`/api/v1/roles/${encodeURIComponent(rol)}`, json('PUT', body)),
  deleteRole: (rol: string) => request<void>(`/api/v1/roles/${encodeURIComponent(rol)}`, json('DELETE')),
  projects: () => request<ProjectSummary[]>('/api/v1/projects'),

  sessions: (agentId: string) => request<SessionView[]>(`/api/v1/sessions?agentId=${encodeURIComponent(agentId)}`),
  bind: (input: { agentId: string; projectId: string; sessionRef: string }) =>
    request<SessionBinding>('/api/v1/bindings', json('POST', input)),
  unbind: (bindingId: string) => request<void>(`/api/v1/bindings/${bindingId}`, json('DELETE')),
  updateSession: (agentId: string, sessionRef: string, patch: { titulo?: string; archivada?: boolean }) =>
    request<void>(`/api/v1/sessions/${encodeURIComponent(agentId)}/${encodeURIComponent(sessionRef)}`, json('PATCH', patch)),
  deleteSession: (agentId: string, sessionRef: string) =>
    request<void>(`/api/v1/sessions/${encodeURIComponent(agentId)}/${encodeURIComponent(sessionRef)}`, json('DELETE')),
  sessionMemory: (agentId: string, sessionRef: string) =>
    request<{ memoria: SessionMemory | null }>(`/api/v1/sessions/${encodeURIComponent(agentId)}/${encodeURIComponent(sessionRef)}/memoria`),
  /** Guarda la memoria ahora, leyendo todo lo disponible. `aviso`: se guardó, pero el resumen falló. */
  saveSessionMemory: (agentId: string, sessionRef: string) =>
    request<{ memoria: SessionMemory; aviso?: string }>(`/api/v1/sessions/${encodeURIComponent(agentId)}/${encodeURIComponent(sessionRef)}/memoria`, json('POST')),

  board: () => request<BoardCard[]>('/api/v1/board'),
  tasks: () => request<Task[]>('/api/v1/tasks'),
  task: (id: string) => request<TaskDetail>(`/api/v1/tasks/${id}`),
  createTask: (input: TaskInput) => request<Task>('/api/v1/tasks', json('POST', input)),
  updateTask: (id: string, patch: TaskPatchInput) => request<Task>(`/api/v1/tasks/${id}`, json('PATCH', patch)),
  transition: (id: string, to: TaskEstado) => request<Task>(`/api/v1/tasks/${id}/transition`, json('POST', { to })),
  taskReview: (id: string) => request<TaskReview>(`/api/v1/tasks/${id}/revision`),
  /** `recordar`: además guarda el comentario como lección del proyecto (`avisoLeccion` explica si no se pudo). */
  requestChanges: (id: string, comentario: string, recordar = false) => request<Task & { avisoLeccion?: string }>(`/api/v1/tasks/${id}/cambios`, json('POST', { comentario, ...(recordar ? { recordar: true } : {}) })),
  projectBudget: (projectId: string) => request<ProjectBudget>(`/api/v1/projects/${projectId}/presupuesto`),
  setProjectBudget: (projectId: string, limiteUsd: number | null) => request<ProjectBudget>(`/api/v1/projects/${projectId}/presupuesto`, json('PUT', { limiteUsd })),
  lessons: (projectId: string) => request<ProjectLesson[]>(`/api/v1/projects/${projectId}/lecciones`),
  addLesson: (projectId: string, texto: string) => request<ProjectLesson>(`/api/v1/projects/${projectId}/lecciones`, json('POST', { texto })),
  deleteLesson: (projectId: string, id: string) => request<void>(`/api/v1/projects/${projectId}/lecciones/${id}`, json('DELETE')),
  competition: (id: string) => request<{ grupo: CompetitionGroup | null }>(`/api/v1/tasks/${id}/competencia`),
  startCompetition: (id: string, agentIds: string[]) => request<{ grupo: CompetitionGroup }>(`/api/v1/tasks/${id}/competencia`, json('POST', { rivales: agentIds.map((agentId) => ({ agentId })) })),
  attachments: (id: string) => request<TaskAttachment[]>(`/api/v1/tasks/${id}/adjuntos`),
  addAttachment: (id: string, nombre: string, contenido: string) => request<TaskAttachment[]>(`/api/v1/tasks/${id}/adjuntos`, json('POST', { nombre, contenido })),
  removeAttachment: (id: string, nombre: string) => request<TaskAttachment[]>(`/api/v1/tasks/${id}/adjuntos/${encodeURIComponent(nombre)}`, json('DELETE')),
  attachmentUrl: (id: string, nombre: string) => appPath(`/api/v1/tasks/${encodeURIComponent(id)}/adjuntos/${encodeURIComponent(nombre)}`),
  undoPreview: (id: string) => request<UndoPreview>(`/api/v1/tasks/${id}/deshacer`),
  undoTask: (id: string) => request<UndoResult>(`/api/v1/tasks/${id}/deshacer`, json('POST')),
  isolatedState: (id: string) => request<IsolatedState>(`/api/v1/tasks/${id}/copia`),
  applyIsolated: (id: string) => request<IsolatedState>(`/api/v1/tasks/${id}/copia/aplicar`, json('POST')),
  discardIsolated: (id: string) => request<IsolatedState>(`/api/v1/tasks/${id}/copia`, json('DELETE')),
  commitPreview: (id: string) => request<CommitPreview>(`/api/v1/tasks/${id}/commit`),
  commitTask: (id: string, body: CommitRequest) => request<CommitResult>(`/api/v1/tasks/${id}/commit`, json('POST', body)),
  enqueue: (ids: string[]) => request<{ resultados: EnqueueResult[] }>('/api/v1/tasks/enqueue', json('POST', { ids })),
  dbStatus: () => request<DbStatus>('/api/v1/db'),
  dbSavePostgres: (input: { host: string; port: number; database: string; user: string; password?: string; ssl?: boolean }) =>
    request<DbStatus>('/api/v1/db/postgres', json('PUT', input)),
  dbTestPostgres: () => request<PgTestResult>('/api/v1/db/postgres/probar', json('POST')),
  dbMigrate: () => request<{ aplicadas: number; total: number }>('/api/v1/db/postgres/migrar', json('POST')),
  dbTransfer: (input: { destino: DbMotor; reemplazar?: boolean }) => request<TransferResult>('/api/v1/db/transferir', json('POST', input)),
  dbSetMotor: (motor: DbMotor) => request<{ motor: DbMotor; requiereReinicio: boolean }>('/api/v1/db/motor', json('POST', { motor })),
  archiveTask: (id: string) => request<Task>(`/api/v1/tasks/${id}/archive`, json('POST')),
  unarchiveTask: (id: string) => request<Task>(`/api/v1/tasks/${id}/unarchive`, json('POST')),
  archiveAllDone: () => request<{ archivadas: number }>('/api/v1/tasks/archive-done', json('POST')),
  archive: (filter: { texto?: string; projectId?: string; dominioId?: string; limit?: number; offset?: number }) =>
    request<ArchivePage>(`/api/v1/archive${queryString(filter)}`),
  relate: (ids: string[]) => request<{ relacionId: string }>('/api/v1/tasks/relations', json('PUT', { ids })),
  unrelate: (id: string) => request<void>(`/api/v1/tasks/${id}/relation`, json('DELETE')),
  related: (id: string) => request<RelatedTask[]>(`/api/v1/tasks/${id}/related`),
  catalog: () => request<CatalogView>('/api/v1/catalog'),
  createDomain: (input: { nombre: string; color: string }) => request<Domain>('/api/v1/domains', json('POST', input)),
  updateDomain: (id: string, patch: { nombre?: string; color?: string }) => request<Domain>(`/api/v1/domains/${id}`, json('PATCH', patch)),
  deleteDomain: (id: string) => request<void>(`/api/v1/domains/${id}`, json('DELETE')),
  createProject: (input: { domainId: string; nombre: string; descripcion?: string }) => request<Project>('/api/v1/projects', json('POST', input)),
  /** `domainId` mueve el proyecto a otro dominio. */
  updateProject: (id: string, patch: { nombre?: string; descripcion?: string | null; domainId?: string }) => request<Project>(`/api/v1/projects/${id}`, json('PATCH', patch)),
  deleteProject: (id: string) => request<{ tareas: number }>(`/api/v1/projects/${id}`, json('DELETE')),
  pipelines: () => request<PipelinePreset[]>('/api/v1/pipelines'),
  savePipeline: (input: { nombre: string; descripcion?: string; pasos: PipelineStep[] }) => request<PipelinePreset>('/api/v1/pipelines', json('POST', input)),
  deletePipeline: (id: string) => request<void>(`/api/v1/pipelines/${id}`, json('DELETE')),
  /** Propuesta de pipeline para una tarea (no crea ni ejecuta nada). */
  proposePipeline: (input: { projectId: string; titulo: string; descripcion: string; criterios?: string; componentIds?: string[] }) => request<PipelinePlan>('/api/v1/pipelines/proponer', json('POST', input)),
  createComponent: (projectId: string, input: { nombre: string; tipo: string; cwd: string; url?: string | null; verificacion?: string | null }) =>
    request<ProjectComponent>(`/api/v1/projects/${projectId}/components`, json('POST', input)),
  updateComponent: (id: string, patch: { nombre?: string; tipo?: string; cwd?: string; url?: string | null; verificacion?: string | null }) =>
    request<ProjectComponent>(`/api/v1/components/${id}`, json('PATCH', patch)),
  deleteComponent: (id: string) => request<{ tareasLimpiadas: number }>(`/api/v1/components/${id}`, json('DELETE')),
  vistaPreviaPrompt: (input: PromptPreviewInput) => request<{ prompt: string; conPlantilla: boolean; usaMejorado: boolean }>('/api/v1/prompt/vista-previa', json('POST', input)),
  mejorarPrompt: (input: { titulo: string; descripcion: string; rol?: string; otrosRoles?: string[] }) =>
    request<{ prompt: string }>('/api/v1/prompt/mejorar', json('POST', input)),

  run: (id: string) => request<Run>(`/api/v1/runs/${id}`),
  projectHistory: (projectId: string, filter: ProjectHistoryFilter) =>
    request<ProjectHistoryPage>(`/api/v1/projects/${encodeURIComponent(projectId)}/historial${queryString({ ...filter })}`),
  projectSummary: (projectId: string) => request<ProjectOverview>(`/api/v1/projects/${encodeURIComponent(projectId)}/resumen`),
  /** El índice y el mapa completo guardados de un componente (404 si todavía no hay). */
  projectMap: (projectId: string, componentId: string) => request<ProjectMapView>(`/api/v1/projects/${encodeURIComponent(projectId)}/mapa/${encodeURIComponent(componentId)}`),
  componentDir: (projectId: string, componentId: string, ruta: string) =>
    request<ComponentDirListing>(`/api/v1/projects/${encodeURIComponent(projectId)}/componentes/${encodeURIComponent(componentId)}/archivos?ruta=${encodeURIComponent(ruta)}`),
  componentFile: (projectId: string, componentId: string, ruta: string) =>
    request<ComponentFileView>(`/api/v1/projects/${encodeURIComponent(projectId)}/componentes/${encodeURIComponent(componentId)}/archivo?ruta=${encodeURIComponent(ruta)}`),
  componentDocs: (projectId: string, componentId: string) => request<ComponentDocList>(`/api/v1/projects/${encodeURIComponent(projectId)}/componentes/${encodeURIComponent(componentId)}/documentos`),
  componentGit: (projectId: string, componentId: string) => request<ComponentGitStatus>(`/api/v1/projects/${encodeURIComponent(projectId)}/componentes/${encodeURIComponent(componentId)}/git`),
  componentGitChange: (projectId: string, componentId: string, ruta: string) =>
    request<ComponentGitDiff>(`/api/v1/projects/${encodeURIComponent(projectId)}/componentes/${encodeURIComponent(componentId)}/git/cambio?ruta=${encodeURIComponent(ruta)}`),
  componentGitCommit: (projectId: string, componentId: string, hash: string) =>
    request<ComponentGitDiff>(`/api/v1/projects/${encodeURIComponent(projectId)}/componentes/${encodeURIComponent(componentId)}/git/commit/${encodeURIComponent(hash)}`),
  connections: () => request<ConnectionsView>('/api/v1/conexiones'),
  addDbHost: (body: Omit<DbHost, 'id'>) => request<DbHost>('/api/v1/conexiones/hosts', json('POST', body)),
  updateDbHost: (id: string, body: Omit<DbHost, 'id'>) => request<DbHost>(`/api/v1/conexiones/hosts/${encodeURIComponent(id)}`, json('PUT', body)),
  removeDbHost: (id: string) => request<void>(`/api/v1/conexiones/hosts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  setConnection: (componentId: string, body: { host: string; base: string }) => request<void>(`/api/v1/conexiones/componentes/${encodeURIComponent(componentId)}`, json('PUT', body)),
  resetConnection: (componentId: string) => request<void>(`/api/v1/conexiones/componentes/${encodeURIComponent(componentId)}`, { method: 'DELETE' }),
  setExtraBases: (projectId: string, adicionales: ExtraBase[]) => request<ConnectionsSyncResult>(`/api/v1/conexiones/proyectos/${encodeURIComponent(projectId)}/adicionales`, json('PUT', { adicionales })),
  setWholeServers: (projectId: string, servidores: WholeServer[]) => request<ConnectionsSyncResult>(`/api/v1/conexiones/proyectos/${encodeURIComponent(projectId)}/servidores`, json('PUT', { servidores })),
  setDbPermissions: (projectId: string, host: string, permisos: DbPermiso[]) => request<ConnectionsSyncResult>(`/api/v1/conexiones/proyectos/${encodeURIComponent(projectId)}/permisos`, json('PUT', { host, permisos })),
  projectMcp: (projectId: string) => request<ProjectMcpServer[]>(`/api/v1/conexiones/proyectos/${encodeURIComponent(projectId)}`),
  syncConnections: (projectId: string) => request<ConnectionsSyncResult>(`/api/v1/conexiones/proyectos/${encodeURIComponent(projectId)}/sincronizar`, { method: 'POST' }),
  projectMapState: (projectId: string) => request<{ componentes: ProjectMapState[] }>(`/api/v1/projects/${encodeURIComponent(projectId)}/mapa`),
  /** Regenera el mapa de un componente o, sin `componentId`, el de todos; los que no se pudieron escanear vuelven en `errores`. */
  generateProjectMap: (projectId: string, componentId?: string) =>
    request<{ maps: Array<{ componentId: string }>; errores: Array<{ componentId: string; mensaje: string }>; avisos: string[] }>(`/api/v1/projects/${encodeURIComponent(projectId)}/mapa`, json('POST', componentId === undefined ? {} : { componentId })),
  projectSessions: (projectId: string) => request<ProjectSessionLink[]>(`/api/v1/projects/${encodeURIComponent(projectId)}/sesiones`),
  /** Sin rango = los últimos 30 días. */
  projectUsage: (projectId: string, range: { desde?: number; hasta?: number } = {}) =>
    request<ProjectUsage>(`/api/v1/projects/${encodeURIComponent(projectId)}/consumo${queryString(range)}`),
  projectActivity: () => request<ProjectActivity[]>('/api/v1/projects/actividad'),
  search: (q: string) => request<SearchResults>(`/api/v1/buscar?q=${encodeURIComponent(q)}`),
  effectiveness: (range: { desde?: number; hasta?: number }) => request<EffectivenessReport>(`/api/v1/reports/eficacia${queryString(range)}`),
  costs: (range: { desde?: number; hasta?: number }) => request<CostReport>(`/api/v1/reports/costs${queryString(range)}`),
  openAiPrices: () => request<OpenAiPricesStatus>('/api/v1/precios/openai'),
  refreshOpenAiPrices: () => request<OpenAiPricesStatus>('/api/v1/precios/openai', json('POST')),
  approvals: () => request<ApprovalView[]>('/api/v1/approvals'),
  decideApproval: (id: string, decision: 'permitir' | 'denegar', motivo?: string) =>
    request<Approval>(`/api/v1/approvals/${id}/decision`, json('POST', { decision, ...(motivo === undefined ? {} : { motivo }) })),
  runChanges: (id: string, lineas = 1000) => request<RunChangesResponse>(`/api/v1/runs/${id}/changes?lineas=${lineas}`),
  runEvents: (id: string, desdeSeq = 0) => request<RunEventRow[]>(`/api/v1/runs/${id}/events?desdeSeq=${desdeSeq}`),
  dispatch: (input: DispatchInput) => request<{ taskId: string; runId: string }>('/api/v1/dispatch', json('POST', input)),
  cancelRun: (id: string) => request<{ ok: boolean }>(`/api/v1/runs/${id}/cancel`, json('POST')),

  queue: () => request<QueueStatus>('/api/v1/queue'),
  pauseQueue: () => request<QueueStatus>('/api/v1/queue/pause', json('POST')),
  resumeQueue: () => request<QueueStatus>('/api/v1/queue/resume', json('POST')),
  setFork: (taskId: string, fork: boolean) => request<void>(`/api/v1/tasks/${taskId}/fork`, json('POST', { fork })),

  settings: () => request<SettingsResponse>('/api/v1/settings'),
  updateSettings: (patch: Partial<Settings>) => request<SettingsResponse>('/api/v1/settings', json('PATCH', patch)),

  policies: () => request<Policy[]>('/api/v1/policies'),
  setPolicy: (input: { agentId?: string; projectId?: string; autoApprove: string[] }) =>
    request<Policy>('/api/v1/policies', json('PUT', input)),
  removePolicy: (id: string) => request<void>(`/api/v1/policies/${id}`, json('DELETE')),
};
