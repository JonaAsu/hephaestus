import type {
  Approval,
  AgentState,
  AgentStateInput,
  ComponentTipo,
  Domain,
  Facturacion,
  Project,
  ProjectComponent,
  Policy,
  RoleTemplate,
  Run,
  RunEventRow,
  SessionBinding,
  ProjectMap,
  SessionMemory,
  StepTipo,
  Task,
  TaskCommit,
  TaskStep,
} from '../entities';
import type { PermisoModo } from './agent-adapter';
import type { NewPlanMessage, PlanMessage, PlanMessagePatch } from '../plan-chat';
import type { PlanCost, NewPlan, Plan, PlanPatch, PlanVersion, PlanVersionOrigen } from '../plans';
import type { ApprovalEstado, RunEstado, StepEstado, TaskEstado } from '../states';

/**
 * Puertos de persistencia. Toda la capa de datos (SQLite y PostgreSQL) se implementa
 * contra estas interfaces: el resto del sistema nunca importa un driver.
 *
 * Todas las firmas son async aunque SQLite sea síncrono, para que portar a otro motor no cambie
 * ningún llamador.
 */

/** La fila cambió por otro actor entre la lectura y la escritura (transición concurrente). */
export class StaleStateError extends Error {
  constructor(
    readonly entity: string,
    readonly id: string,
    readonly expected: string,
  ) {
    super(`${entity} ${id}: el estado ya no es "${expected}" (modificado concurrentemente)`);
    this.name = 'StaleStateError';
  }
}

export class NotFoundError extends Error {
  constructor(
    readonly entity: string,
    readonly id: string,
  ) {
    super(`${entity} no encontrado: ${id}`);
    this.name = 'NotFoundError';
  }
}

export interface DomainRepo {
  list(): Promise<Domain[]>;
  get(id: string): Promise<Domain | null>;
  findByNombre(nombre: string): Promise<Domain | null>;
  create(input: { nombre: string; color: string; orden?: number }): Promise<Domain>;
  update(id: string, patch: { nombre?: string; color?: string }): Promise<Domain>;
  /** Borra el dominio. Quien llama debe asegurarse de que no tenga proyectos (la base los borraría en cascada). */
  delete(id: string): Promise<void>;
}

export interface ProjectRepo {
  list(domainId?: string): Promise<Project[]>;
  get(id: string): Promise<Project | null>;
  findByNombre(domainId: string, nombre: string): Promise<Project | null>;
  create(input: { domainId: string; nombre: string; descripcion?: string }): Promise<Project>;
  /** `descripcion: null` la borra; `domainId` lo mueve a otro dominio (quien llama valida que exista y que no choque el nombre). */
  update(id: string, patch: { nombre?: string; descripcion?: string | null; domainId?: string }): Promise<Project>;
  /** Borra el proyecto y, EN CASCADA, sus componentes, vínculos, tareas y ejecuciones. */
  delete(id: string): Promise<void>;
}

export interface ComponentRepo {
  listByProject(projectId: string): Promise<ProjectComponent[]>;
  findByNombre(projectId: string, nombre: string): Promise<ProjectComponent | null>;
  get(id: string): Promise<ProjectComponent | null>;
  create(input: { projectId: string; nombre: string; tipo: ComponentTipo; cwd: string; url?: string | null; verificacion?: string | null }): Promise<ProjectComponent>;
  update(id: string, patch: { nombre?: string; tipo?: ComponentTipo; cwd?: string; url?: string | null; verificacion?: string | null }): Promise<ProjectComponent>;
  delete(id: string): Promise<void>;
}

export interface BindingRepo {
  /** El binding activo del agente para el proyecto, si existe. */
  activeFor(agentId: string, projectId: string): Promise<SessionBinding | null>;
  listByProject(projectId: string): Promise<SessionBinding[]>;
  /** Todos los bindings activos (para mostrar a qué proyectos está vinculada cada sesión). */
  listActive(): Promise<SessionBinding[]>;
  get(id: string): Promise<SessionBinding | null>;
  /** Crea un binding activo; desactiva el anterior del mismo (agente, proyecto). Atómico en una transacción. */
  bind(input: { agentId: string; projectId: string; sessionRef: string; cwd: string; titulo?: string }): Promise<SessionBinding>;
  deactivate(id: string): Promise<void>;
}

/**
 * Sesiones archivadas EN EL DASHBOARD. El agente no tiene noción de archivo, así que es una marca
 * local por (agente, sesión): la sesión se oculta de la lista sin tocar sus archivos.
 */
export interface SessionArchiveRepo {
  /** Refs archivadas del agente. */
  listRefs(agentId: string): Promise<string[]>;
  /** Idempotente en ambos sentidos: archivar lo ya archivado (o desarchivar lo que no está) no falla. */
  setArchived(agentId: string, sessionRef: string, archivada: boolean): Promise<void>;
}

export type SessionMemoryInput = Omit<SessionMemory, 'id' | 'actualizadaAt'>;

export interface SessionMemoryRepo {
  get(agentId: string, sessionRef: string): Promise<SessionMemory | null>;
  /** Crea o reemplaza la memoria de (agente, sesión). */
  save(input: SessionMemoryInput): Promise<SessionMemory>;
  /** Las más recientes de un proyecto (la más nueva primero). */
  listByProject(projectId: string, limit: number): Promise<SessionMemory[]>;
  /** Cuándo se guardó la memoria de cada sesión del agente (sessionRef → epoch-ms). */
  savedAtByAgent(agentId: string): Promise<Map<string, number>>;
}

export type ProjectMapInput = Omit<ProjectMap, 'id' | 'generadaAt'>;

export interface ProjectMapRepo {
  get(componentId: string): Promise<ProjectMap | null>;
  listByProject(projectId: string): Promise<ProjectMap[]>;
  /** Crea o reemplaza el mapa del componente. */
  save(input: ProjectMapInput): Promise<ProjectMap>;
}

export interface PlanRepo {
  /** Crea el plan en `borrador`, versión 1, junto con esa primera versión. */
  create(input: NewPlan): Promise<Plan>;
  get(id: string): Promise<Plan | null>;
  /** Del más reciente al más viejo (por última modificación). */
  list(filter?: { projectId?: string }): Promise<Plan[]>;
  update(id: string, patch: PlanPatch): Promise<Plan>;
  remove(id: string): Promise<void>;
  addVersion(input: { planId: string; numero: number; contenido: Plan['contenido']; origen: PlanVersionOrigen }): Promise<PlanVersion>;
  /** De la más nueva a la más vieja. */
  listVersions(planId: string): Promise<PlanVersion[]>;
  getVersion(planId: string, numero: number): Promise<PlanVersion | null>;
  addMessage(input: NewPlanMessage): Promise<PlanMessage>;
  updateMessage(id: string, patch: PlanMessagePatch): Promise<PlanMessage>;
  /** De la más vieja a la más nueva. */
  listMessages(planId: string): Promise<PlanMessage[]>;
  /** ¿El planificador está respondiendo en este plan? */
  isThinking(planId: string): Promise<boolean>;
  /** Cierra como `interrumpido` los turnos que quedaron a medias (al arrancar). Devuelve cuántos. */
  interruptThinking(): Promise<number>;
  /** Lo gastado por las ejecuciones de sus tareas y por su conversación. */
  cost(planId: string): Promise<PlanCost>;
}

export interface TaskCommitRepo {
  add(input: Omit<TaskCommit, 'id' | 'createdAt'>): Promise<TaskCommit>;
  /** Los commits de la tarea, del más viejo al más nuevo. */
  listByTask(taskId: string): Promise<TaskCommit[]>;
}

export interface TaskFilter {
  projectId?: string;
  estado?: TaskEstado;
}

export interface ArchiveFilter {
  /** Busca en título y descripción (sin distinguir mayúsculas). */
  texto?: string;
  projectId?: string;
  /** Solo de estos proyectos (p. ej. los de un dominio). Vacío = ninguno. */
  projectIds?: readonly string[];
  limit: number;
  offset: number;
}

/** De qué plan sale una tarea y qué lugar ocupa en él. */
export interface TaskPlanRef {
  id: string;
  fase: string;
  clave: string;
  orden: number;
}

export interface TaskRepo {
  create(input: { projectId: string; titulo: string; descripcion: string; componentIds?: string[]; revisarCambios?: boolean; usarMapa?: boolean; pedirSugerencias?: boolean; aislar?: boolean; criterios?: string; repetirCadaDias?: number | null; repetida?: boolean; plan?: TaskPlanRef }): Promise<Task>;
  get(id: string): Promise<Task | null>;
  list(filter?: TaskFilter): Promise<Task[]>;
  /** Las tareas creadas por estos planes, INCLUIDAS las archivadas, en el orden de cada plan. */
  listByPlans(planIds: readonly string[]): Promise<Task[]>;
  /**
   * Borra una tarea que NUNCA se ejecutó (sin runs) y no está en la cola; devuelve false (sin tocarla) si no cumple.
   * Es la única baja de tareas: lo ejecutado queda como historial.
   */
  deleteUnrun(id: string): Promise<boolean>;
  /** Cambia el lugar de una tarea en su plan (fase y orden); null = deja de ser del plan. No cuenta como un cambio de la tarea. */
  setPlanPlace(id: string, place: { fase: string; orden: number } | null): Promise<void>;
  /** Estas tareas, INCLUIDAS las archivadas (para nombrar runs viejos: exportación, informes). Ids repetidos o inexistentes se ignoran. */
  listByIds(ids: readonly string[]): Promise<Task[]>;
  /**
   * Tareas con `updatedAt` POSTERIOR a `sinceMs`, de la más vieja a la más nueva (desempate por id), hasta `limit`.
   * Incluye las archivadas: archivar también es un cambio. Es lo que lee el feed de cambios (avisos, vault).
   */
  listChangedSince(sinceMs: number, limit: number): Promise<Task[]>;
  update(id: string, patch: { titulo?: string; descripcion?: string; orden?: number; componentIds?: string[]; programadaAt?: number | null; promptMejorado?: string | null; revisarCambios?: boolean; usarMapa?: boolean; pedirSugerencias?: boolean; aislar?: boolean; criterios?: string; repetirCadaDias?: number | null; repetida?: boolean }): Promise<Task>;
  /**
   * Relaciona las tareas (en el orden dado) bajo un grupo NUEVO, sacándolas antes del grupo que tuvieran.
   * Un grupo que queda con una sola tarea se disuelve. Devuelve el id del grupo.
   */
  relate(ids: readonly string[]): Promise<string>;
  /** Saca la tarea de su relación; si el grupo queda con una sola tarea, también lo disuelve. */
  unrelate(id: string): Promise<void>;
  /** Quita un componente de los `componentIds` de las tareas del proyecto (al borrarlo). Devuelve cuántas tareas tocó. */
  removeComponentId(projectId: string, componentId: string): Promise<number>;
  /** Archiva (saca del tablero) / desarchiva, con la hora del reloj de la base. Solo el servicio valida el estado. */
  setArchived(id: string, archivada: boolean): Promise<Task>;
  /** Archiva todas las HECHAS (no archivadas) actualizadas antes de `cutoff`. Devuelve cuántas. */
  archiveDoneBefore(cutoff: number): Promise<number>;
  /** Archivadas, de la más reciente a la más vieja, con el total que matchea el filtro (para paginar). */
  listArchived(filter: ArchiveFilter): Promise<{ tasks: Task[]; total: number }>;
  /** Cuántas archivadas tiene cada proyecto con el texto y los proyectos del filtro (ignora `projectId`, `limit` y `offset`). */
  countArchivedByProject(filter: Pick<ArchiveFilter, 'texto' | 'projectIds'>): Promise<Array<{ projectId: string; total: number }>>;
  /**
   * Cambia de estado validando la máquina de estados y con compare-and-swap sobre el estado
   * actual (StaleStateError si cambió). Fija `enqueuedAt` al entrar en `encolada` y lo limpia al salir.
   */
  transition(id: string, to: TaskEstado): Promise<Task>;
  /** Encoladas en orden FIFO (por enqueuedAt) para repoblar la cola tras un reinicio. */
  listEnqueued(): Promise<Task[]>;
}

export interface NewStep {
  /** Omitido = `agente`. En un paso de `verificacion`, agente, rol y modelo son los fijos de `verificationStep()`. */
  tipo?: StepTipo;
  agentId: string;
  rol: string;
  modelo: string;
  esfuerzo?: string;
  budgetUsd?: number;
  /** Sesión destino elegida explícitamente por la persona; omitida = la vinculada al proyecto o una nueva. */
  sessionRef?: string;
  /** Ejecutar en una copia de la sesión en vez de continuarla. */
  fork?: boolean;
  /** Modo de permisos del run; omitido = manual. */
  permisos?: PermisoModo;
  /** Cambios pedidos en una revisión (ver `TaskStep.instrucciones`). */
  instrucciones?: string;
}

export interface StepRepo {
  /** Reemplaza los pasos de la tarea (solo válido mientras ninguno haya arrancado). */
  replaceForTask(taskId: string, steps: NewStep[]): Promise<TaskStep[]>;
  /** Agrega un paso pendiente al final del pipeline (los cambios pedidos en una revisión). */
  append(taskId: string, step: NewStep): Promise<TaskStep>;
  listByTask(taskId: string): Promise<TaskStep[]>;
  /**
   * Reemplaza los pasos por copias nuevas en estado `pendiente` (misma configuración, sin sesión fija
   * de ejecución). Es lo que ocurre al reabrir una tarea ya ejecutada: los runs previos conservan su
   * historial ligado a la tarea (su `stepId` queda en null).
   */
  resetForTask(taskId: string): Promise<TaskStep[]>;
  /** Pasos de varias tareas en una sola consulta (evita N+1 al armar el tablero). */
  listByTasks(taskIds: readonly string[]): Promise<TaskStep[]>;
  /**
   * Prepara la reanudación de un pipeline: todo paso que no terminó bien (fallo, cancelado, saltado) vuelve a
   * `pendiente`; los `ok` se conservan. Devuelve los pasos resultantes en orden.
   */
  resumeUnfinished(taskId: string): Promise<TaskStep[]>;
  setSession(id: string, sessionRef: string | null): Promise<void>;
  setFork(id: string, fork: boolean): Promise<void>;
  /** El paso pasa a otro agente (respaldo): cambia agente, modelo, esfuerzo y permisos, y suelta la sesión fija. */
  switchAgent(id: string, to: { agentId: string; modelo: string; esfuerzo: string | null; permisos: PermisoModo | null }): Promise<void>;
  /** Fija o borra la corrección pendiente de un paso. */
  setCorreccion(id: string, correccion: string | null): Promise<void>;
  /**
   * Una verificación (`gateId`) falló y devuelve el trabajo: el paso `targetId` y todos los que hay hasta la
   * verificación (ella incluida) vuelven a `pendiente`, el destino recibe la corrección y la verificación suma una
   * vuelta. Los pasos posteriores no se tocan. Devuelve los pasos de la tarea en orden.
   */
  loopBack(gateId: string, targetId: string, correccion: string): Promise<TaskStep[]>;
  transition(id: string, to: StepEstado): Promise<TaskStep>;
}

export interface NewRun {
  taskId: string;
  stepId?: string;
  agentId: string;
  sessionRef?: string;
  cwd: string;
  modelo: string;
  esfuerzo?: string;
  claveSerializacion: string;
  /** El prompt exacto enviado (ya redactado). */
  prompt?: string;
  /** Cómo se paga el agente con la conexión que usa este run (ver `facturacionOf`). */
  facturacion?: Facturacion;
}

/** Una página del historial de un proyecto: runs del más nuevo al más viejo. */
export interface ProjectRunsFilter {
  /** Busca en el prompt, la respuesta final, el error y el título de la tarea (sin distinguir mayúsculas). */
  texto?: string;
  /** Solo runs en este estado. */
  estado?: RunEstado;
  /** Solo runs de este agente. */
  agentId?: string;
  /** Solo runs de esta tarea. */
  taskId?: string;
  /** Rango [desde, hasta) sobre el INICIO del run, en epoch-ms. */
  desde?: number;
  hasta?: number;
  limit: number;
  offset: number;
}

export interface ProjectActivityRow {
  projectId: string;
  /** Inicio del run más reciente. */
  ultimaAt: number;
  runs: number;
}

export interface RunFinish {
  exitCode?: number;
  costoUsd?: number;
  tokensIn?: number;
  tokensOut?: number;
  tokensCacheLectura?: number;
  tokensCacheEscritura?: number;
  contextoTokens?: number;
  resumen?: string;
  error?: string;
}

/** Rango de fechas [desde, hasta) sobre el INICIO del run, en epoch-ms. Omitido = sin ese límite. */
export interface DateRange {
  desde?: number;
  hasta?: number;
}

/** Consumo agregado de un agente en un proyecto. */
export interface RunUsageRow {
  projectId: string;
  agentId: string;
  runs: number;
  ok: number;
  fallidos: number;
  /** Suma de `costoUsd` de los runs pagados por uso que lo informaron (los demás no suman: no es lo mismo que "costó 0"). */
  costoUsd: number;
  /** Cuántos runs pagados por uso informaron costo. */
  runsConCosto: number;
  /** Lo mismo para los runs con `facturacion = 'suscripcion'` (equivalente en precio de API). */
  equivalenteUsd: number;
  runsConEquivalente: number;
  tokensIn: number;
  /** Parte de `tokensIn` leída de la caché. */
  tokensCache: number;
  tokensOut: number;
  /** Tiempo de ejecución de los runs terminados, en ms. */
  tiempoMs: number;
  denegaciones: number;
}

export interface RunRepo {
  /** Consumo agrupado por proyecto y agente (una sola consulta; no se cargan los runs). */
  usageSummary(range: DateRange): Promise<RunUsageRow[]>;
  /** Runs del rango, del más viejo al más nuevo. */
  listBetween(range: DateRange): Promise<Run[]>;
  create(input: NewRun): Promise<Run>;
  get(id: string): Promise<Run | null>;
  listByEstado(estado: RunEstado): Promise<Run[]>;
  listByTask(taskId: string): Promise<Run[]>;
  /** El run más reciente de cada tarea (las que no tienen run no aparecen). */
  latestByTasks(taskIds: readonly string[]): Promise<Run[]>;
  /** Milisegundos de ejecución acumulados por los runs que arrancaron desde `sinceMs` (los activos cuentan hasta `nowMs`). */
  wallTimeSince(sinceMs: number, nowMs: number): Promise<number>;
  /**
   * Compacta los runs TERMINADOS antes de `beforeMs` que aún no lo estaban: borra sus eventos (lo pesado) y marca
   * `compactadaAt`; el run con su prompt y su respuesta final se conserva. Devuelve los ids compactados.
   */
  compactFinishedBefore(beforeMs: number): Promise<string[]>;
  /** Runs de las tareas de un proyecto (archivadas incluidas), del más nuevo al más viejo, con el total. */
  listByProject(projectId: string, filter: ProjectRunsFilter): Promise<{ runs: Run[]; total: number }>;
  /** Última actividad y cantidad de runs por proyecto (solo los que tienen alguno). */
  activityByProject(): Promise<ProjectActivityRow[]>;
  setProcess(id: string, proc: { pid: number; procStartedAt: number }): Promise<void>;
  setSessionRef(id: string, sessionRef: string): Promise<void>;
  setGitBaseRef(id: string, ref: string): Promise<void>;
  /** Completa la facturación de los runs viejos de un agente (anteriores a la columna). Devuelve cuántos tocó. */
  fillFacturacion(agentId: string, facturacion: Facturacion): Promise<number>;
  /** Runs terminados de estos agentes que informaron tokens pero no costo (para calcularlo después). */
  listSinCosto(agentIds: readonly string[]): Promise<Run[]>;
  /** Registra el costo calculado de un run que no lo tenía (nunca pisa uno informado). */
  setCostoCalculado(id: string, costoUsd: number): Promise<boolean>;
  addDenegacion(id: string): Promise<void>;
  /** Contexto informado por el último run de cada sesión del agente que lo midió (sessionRef → tokens). */
  contextBySession(agentId: string): Promise<Map<string, number>>;
  /** Runs que usaron esa sesión del agente, del más viejo al más nuevo. */
  listBySession(agentId: string, sessionRef: string): Promise<Run[]>;
  /** Transición a un estado terminal con compare-and-swap sobre `corriendo`. */
  finish(id: string, to: Exclude<RunEstado, 'corriendo'>, data?: RunFinish): Promise<Run>;
}

export interface NewRunEvent {
  tipo: string;
  payload: unknown;
  ts?: number;
}

export interface RunEventRepo {
  /** Agrega eventos asignando `seq` contiguo (1, 2, 3…) por run. Devuelve las filas creadas. */
  append(runId: string, events: NewRunEvent[]): Promise<RunEventRow[]>;
  /** Eventos con seq > desdeSeq, en orden. Base del catch-up de la consola. */
  list(runId: string, options?: { desdeSeq?: number; limit?: number }): Promise<RunEventRow[]>;
  lastSeq(runId: string): Promise<number>;
}

export interface PolicyRepo {
  upsert(input: { agentId?: string; projectId?: string; autoApprove: string[] }): Promise<Policy>;
  /** Política efectiva: gana la más específica (agente+proyecto > proyecto > agente > global). */
  resolve(agentId: string, projectId: string): Promise<string[]>;
  list(): Promise<Policy[]>;
  remove(id: string): Promise<void>;
}

export interface TemplateInput {
  rol: string;
  titulo: string;
  descripcion: string;
  plantilla: string;
}

export interface RoleTemplateRepo {
  get(rol: string): Promise<RoleTemplate | null>;
  /** Ordenadas por título (las sin título, por su nombre). */
  list(): Promise<RoleTemplate[]>;
  /** Crea o reemplaza por `rol`. */
  upsert(input: TemplateInput): Promise<RoleTemplate>;
  /** true si existía. */
  remove(rol: string): Promise<boolean>;
  /** Inserta solo las que aún no existen por `rol` (no pisa ediciones del usuario); devuelve cuántas insertó. */
  insertMissing(templates: readonly TemplateInput[]): Promise<number>;
}

export interface SettingsRepo {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  all(): Promise<Record<string, string>>;
}

export interface AgentStateRepo {
  get(agentId: string): Promise<AgentState | null>;
  list(): Promise<AgentState[]>;
  /** Guarda el resultado de un probe (pisa el anterior) y le pone la hora actual. */
  record(agentId: string, state: AgentStateInput): Promise<AgentState>;
}

export interface NewApproval {
  runId: string;
  tool: string;
  payload?: unknown;
  /** epoch-ms en que se deniega sola si nadie responde. */
  expiraAt: number;
}

export interface ApprovalRepo {
  create(input: NewApproval): Promise<Approval>;
  get(id: string): Promise<Approval | null>;
  /** Todas las pendientes, de la más antigua a la más reciente. */
  listPending(): Promise<Approval[]>;
  listByRun(runId: string): Promise<Approval[]>;
  /** Resuelve una pendiente con compare-and-swap: si ya estaba resuelta falla (InvalidTransition / StaleState). */
  decide(id: string, to: Exclude<ApprovalEstado, 'pendiente'>, motivo?: string): Promise<Approval>;
  /** Pasa a `expirado` las pendientes (de un run, o todas) y devuelve las que cambiaron. */
  expirePending(filter: { runId?: string }, motivo: string): Promise<Approval[]>;
}

export interface Repos {
  domains: DomainRepo;
  projects: ProjectRepo;
  components: ComponentRepo;
  bindings: BindingRepo;
  sessionArchive: SessionArchiveRepo;
  sessionMemory: SessionMemoryRepo;
  projectMaps: ProjectMapRepo;
  taskCommits: TaskCommitRepo;
  plans: PlanRepo;
  tasks: TaskRepo;
  steps: StepRepo;
  runs: RunRepo;
  runEvents: RunEventRepo;
  policies: PolicyRepo;
  roleTemplates: RoleTemplateRepo;
  settings: SettingsRepo;
  agentStates: AgentStateRepo;
  approvals: ApprovalRepo;
}

/**
 * Unidad de trabajo. Contrato: dentro de `transaction`, el callback puede hacer `await` de
 * llamadas a repos y de cualquier otra cosa; la implementación garantiza que ninguna otra
 * operación de base de datos se intercale mientras la transacción está abierta.
 * Si el callback lanza, se hace rollback completo.
 */
export interface UnitOfWork {
  readonly repos: Repos;
  transaction<T>(work: (repos: Repos) => Promise<T>): Promise<T>;
}
