import { sql } from 'drizzle-orm';
import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { ApprovalEstado, ComponentTipo, Facturacion, FileDescription, PermisoModo, RunEstado, StepEstado, StepTipo, TaskEstado, PlanContent, PlanEstado, PlanExecution, PlanSnapshot, PlanMessage, PlanMessageEstado, PlanOrigen, PlanReference, PlanVersionOrigen } from '@aisd/core';
import { bool, jsonText, pk, ref, timestampMs } from './columns';

export const domains = sqliteTable('domains', {
  id: pk(),
  nombre: text('nombre').notNull().unique(),
  color: text('color').notNull(),
  orden: integer('orden').notNull().default(0),
});

export const projects = sqliteTable(
  'projects',
  {
    id: pk(),
    domainId: ref('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    descripcion: text('descripcion'),
    createdAt: timestampMs('created_at').notNull(),
  },
  (t) => [uniqueIndex('projects_domain_nombre_uq').on(t.domainId, t.nombre)],
);

/** Sesiones archivadas en el dashboard: una marca local, el almacén del agente no se toca. */
export const sessionArchive = sqliteTable(
  'session_archive',
  {
    id: pk(),
    agentId: text('agent_id').notNull(),
    sessionRef: text('session_ref').notNull(),
    archivadoAt: timestampMs('archivado_at').notNull(),
  },
  (t) => [uniqueIndex('session_archive_agent_ref_uq').on(t.agentId, t.sessionRef)],
);

/** Memoria de cada sesión (bitácora y resumen), para no perderla cuando el agente borre la transcripción. */
export const sessionMemory = sqliteTable(
  'session_memory',
  {
    id: pk(),
    agentId: text('agent_id').notNull(),
    sessionRef: text('session_ref').notNull(),
    projectId: ref('project_id').references(() => projects.id, { onDelete: 'set null' }),
    titulo: text('titulo'),
    cwd: text('cwd').notNull(),
    bitacora: text('bitacora').notNull(),
    resumen: text('resumen'),
    mensajesLeidos: integer('mensajes_leidos').notNull().default(0),
    cubreHasta: timestampMs('cubre_hasta').notNull(),
    actualizadaAt: timestampMs('actualizada_at').notNull(),
  },
  (t) => [uniqueIndex('session_memory_agent_ref_uq').on(t.agentId, t.sessionRef), index('session_memory_project_idx').on(t.projectId, t.actualizadaAt)],
);

export const components = sqliteTable(
  'components',
  {
    id: pk(),
    projectId: ref('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    tipo: text('tipo').$type<ComponentTipo>().notNull(),
    cwd: text('cwd').notNull(),
    url: text('url'),
    verificacion: text('verificacion'),
  },
  (t) => [uniqueIndex('components_project_nombre_uq').on(t.projectId, t.nombre)],
);

/** Mapa de cada componente (escaneo del repo): un índice corto para el prompt y el mapa completo. Se borra con su componente. */
export const projectMaps = sqliteTable(
  'project_maps',
  {
    id: pk(),
    projectId: ref('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    componentId: ref('component_id')
      .notNull()
      .references(() => components.id, { onDelete: 'cascade' }),
    commit: text('commit'),
    archivos: integer('archivos').notNull().default(0),
    indice: text('indice').notNull(),
    mapa: text('mapa').notNull(),
    descripciones: jsonText<Record<string, FileDescription>>('descripciones').notNull().default({}),
    generadaAt: timestampMs('generada_at').notNull(),
  },
  (t) => [uniqueIndex('project_maps_component_uq').on(t.componentId), index('project_maps_project_idx').on(t.projectId)],
);

export const sessionBindings = sqliteTable(
  'session_bindings',
  {
    id: pk(),
    agentId: text('agent_id').notNull(),
    projectId: ref('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sessionRef: text('session_ref').notNull(),
    cwd: text('cwd').notNull(),
    titulo: text('titulo'),
    activo: bool('activo').notNull().default(true),
    updatedAt: timestampMs('updated_at').notNull(),
  },
  (t) => [
    // Un único binding ACTIVO por (agente, proyecto): la regla 9/10 de la cola depende de esto.
    uniqueIndex('session_bindings_activo_uq')
      .on(t.agentId, t.projectId)
      .where(sql`${t.activo} = 1`),
    index('session_bindings_project_idx').on(t.projectId),
  ],
);

/** Planes: plan → fases → tareas. La estructura vigente va en `contenido`; cada cambio deja una fila en `plan_versions`. */
export const plans = sqliteTable(
  'plans',
  {
    id: pk(),
    projectId: ref('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    nombre: text('nombre').notNull(),
    origen: text('origen').$type<PlanOrigen>().notNull(),
    estado: text('estado').$type<PlanEstado>().notNull().default('borrador'),
    componentIds: jsonText<string[]>('component_ids').notNull().default([]),
    referencias: jsonText<PlanReference[]>('referencias').notNull().default([]),
    contenido: jsonText<PlanContent>('contenido').notNull(),
    version: integer('version').notNull().default(1),
    agentId: text('agent_id'),
    modelo: text('modelo'),
    ejecucion: jsonText<PlanExecution>('ejecucion'),
    aprobado: jsonText<PlanSnapshot>('aprobado'),
    createdAt: timestampMs('created_at').notNull(),
    updatedAt: timestampMs('updated_at').notNull(),
  },
  (t) => [index('plans_project_idx').on(t.projectId, t.updatedAt)],
);

export const planVersions = sqliteTable(
  'plan_versions',
  {
    id: pk(),
    planId: ref('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    numero: integer('numero').notNull(),
    contenido: jsonText<PlanContent>('contenido').notNull(),
    origen: text('origen').$type<PlanVersionOrigen>().notNull(),
    createdAt: timestampMs('created_at').notNull(),
  },
  (t) => [uniqueIndex('plan_versions_plan_numero_uq').on(t.planId, t.numero)],
);

/** La conversación con el planificador de un plan. */
export const planMessages = sqliteTable(
  'plan_messages',
  {
    id: pk(),
    planId: ref('plan_id')
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    autor: text('autor').$type<PlanMessage['autor']>().notNull(),
    texto: text('texto').notNull(),
    estado: text('estado').$type<PlanMessageEstado>().notNull(),
    cambios: text('cambios'),
    aviso: text('aviso'),
    version: integer('version'),
    agentId: text('agent_id'),
    modelo: text('modelo'),
    sessionRef: text('session_ref'),
    costoUsd: real('costo_usd'),
    facturacion: text('facturacion').$type<Facturacion>(),
    createdAt: timestampMs('created_at').notNull(),
    endedAt: timestampMs('ended_at'),
  },
  (t) => [index('plan_messages_plan_idx').on(t.planId, t.createdAt)],
);

export const tasks = sqliteTable(
  'tasks',
  {
    id: pk(),
    projectId: ref('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    titulo: text('titulo').notNull(),
    descripcion: text('descripcion').notNull().default(''),
    promptMejorado: text('prompt_mejorado'),
    estado: text('estado').$type<TaskEstado>().notNull().default('backlog'),
    orden: integer('orden').notNull().default(0),
    componentIds: jsonText<string[]>('component_ids').notNull().default([]),
    enqueuedAt: timestampMs('enqueued_at'),
    relacionId: text('relacion_id'),
    relacionOrden: integer('relacion_orden'),
    programadaAt: timestampMs('programada_at'),
    archivadaAt: timestampMs('archivada_at'),
    revisarCambios: bool('revisar_cambios').notNull().default(false),
    usarMapa: bool('usar_mapa').notNull().default(false),
    pedirSugerencias: bool('pedir_sugerencias').notNull().default(false),
    /** Corre en una copia de trabajo propia (git worktree) en vez de la carpeta del proyecto. */
    aislar: bool('aislar').notNull().default(false),
    criterios: text('criterios').notNull().default(''),
    repetirCadaDias: integer('repetir_cada_dias'),
    repetida: bool('repetida').notNull().default(false),
    /** Plan que la creó: si el plan se elimina, la tarea queda suelta. */
    planId: ref('plan_id').references(() => plans.id, { onDelete: 'set null' }),
    planFase: text('plan_fase'),
    planClave: text('plan_clave'),
    planOrden: integer('plan_orden'),
    createdAt: timestampMs('created_at').notNull(),
    updatedAt: timestampMs('updated_at').notNull(),
  },
  (t) => [
    index('tasks_project_estado_idx').on(t.projectId, t.estado),
    index('tasks_enqueued_idx').on(t.enqueuedAt),
    index('tasks_relacion_idx').on(t.relacionId),
    index('tasks_archivada_idx').on(t.archivadaAt),
    index('tasks_plan_idx').on(t.planId, t.planOrden),
    // listChangedSince (tablero en vivo) y el archivo automático filtran por última modificación.
    index('tasks_updated_idx').on(t.updatedAt),
  ],
);

export const taskCommits = sqliteTable(
  'task_commits',
  {
    id: pk(),
    taskId: ref('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    raiz: text('raiz').notNull(),
    rama: text('rama').notNull(),
    commit: text('commit_sha').notNull(),
    archivos: jsonText<string[]>('archivos').notNull().default([]),
    createdAt: timestampMs('created_at').notNull(),
  },
  (t) => [index('task_commits_task_idx').on(t.taskId, t.createdAt)],
);

export const taskSteps = sqliteTable(
  'task_steps',
  {
    id: pk(),
    taskId: ref('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    orden: integer('orden').notNull(),
    agentId: text('agent_id').notNull(),
    rol: text('rol').notNull(),
    modelo: text('modelo').notNull(),
    esfuerzo: text('esfuerzo'),
    sessionRef: text('session_ref'),
    budgetUsd: real('budget_usd'),
    fork: bool('fork').notNull().default(false),
    permisos: text('permisos').$type<PermisoModo>(),
    instrucciones: text('instrucciones'),
    tipo: text('tipo').$type<StepTipo>().notNull().default('agente'),
    correccion: text('correccion'),
    vueltas: integer('vueltas').notNull().default(0),
    estado: text('estado').$type<StepEstado>().notNull().default('pendiente'),
  },
  (t) => [uniqueIndex('task_steps_task_orden_uq').on(t.taskId, t.orden)],
);

export const runs = sqliteTable(
  'runs',
  {
    id: pk(),
    taskId: ref('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    stepId: ref('step_id').references(() => taskSteps.id, { onDelete: 'set null' }),
    agentId: text('agent_id').notNull(),
    sessionRef: text('session_ref'),
    cwd: text('cwd').notNull(),
    modelo: text('modelo').notNull(),
    esfuerzo: text('esfuerzo'),
    estado: text('estado').$type<RunEstado>().notNull().default('corriendo'),
    claveSerializacion: text('clave_serializacion').notNull(),
    pid: integer('pid'),
    procStartedAt: timestampMs('proc_started_at'),
    denegaciones: integer('denegaciones').notNull().default(0),
    gitBaseRef: text('git_base_ref'),
    startedAt: timestampMs('started_at').notNull(),
    endedAt: timestampMs('ended_at'),
    exitCode: integer('exit_code'),
    costoUsd: real('costo_usd'),
    facturacion: text('facturacion').$type<Facturacion>(),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    tokensCacheLectura: integer('tokens_cache_lectura'),
    tokensCacheEscritura: integer('tokens_cache_escritura'),
    contextoTokens: integer('contexto_tokens'),
    resumen: text('resumen'),
    error: text('error'),
    prompt: text('prompt'),
    compactadaAt: timestampMs('compactada_at'),
  },
  (t) => [
    index('runs_estado_idx').on(t.estado),
    index('runs_task_idx').on(t.taskId),
    // Presupuesto diario (cada ciclo del worker), informes por rango y orden de los runs de una tarea.
    index('runs_started_idx').on(t.startedAt),
    // Runs y contexto de una sesión.
    index('runs_agent_session_idx').on(t.agentId, t.sessionRef),
  ],
);

export const runEvents = sqliteTable(
  'run_events',
  {
    id: pk(),
    runId: ref('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    ts: timestampMs('ts').notNull(),
    tipo: text('tipo').notNull(),
    payload: jsonText<unknown>('payload'),
  },
  (t) => [uniqueIndex('run_events_run_seq_uq').on(t.runId, t.seq)],
);

export const approvals = sqliteTable(
  'approvals',
  {
    id: pk(),
    runId: ref('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    tool: text('tool').notNull(),
    payloadJson: jsonText<unknown>('payload_json'),
    estado: text('estado').$type<ApprovalEstado>().notNull().default('pendiente'),
    /** Cuándo la pidió el agente y cuándo se deniega sola si nadie responde. */
    solicitadoAt: timestampMs('solicitado_at').notNull().default(0),
    expiraAt: timestampMs('expira_at').notNull().default(0),
    decididoAt: timestampMs('decidido_at'),
    /** Por qué se denegó o venció (lo que se le responde al agente). */
    motivo: text('motivo'),
  },
  (t) => [index('approvals_run_estado_idx').on(t.runId, t.estado)],
);

export const policies = sqliteTable(
  'policies',
  {
    id: pk(),
    // '' = "cualquiera". Se usa un centinela y no NULL porque en un índice único los NULL son todos
    // distintos entre sí (se duplicarían las políticas globales) y los índices por expresión
    // (coalesce) no son portables ni los genera bien drizzle-kit. Los repos mapean ''↔null.
    agentId: text('agent_id').notNull().default(''),
    projectId: text('project_id').notNull().default(''),
    autoApprove: jsonText<string[]>('auto_approve').notNull(),
  },
  (t) => [uniqueIndex('policies_scope_uq').on(t.agentId, t.projectId)],
);

// Plantillas: las «de rol» y los que antes eran «prompts guardados» (tabla saved_prompts, migrada acá).
export const roleTemplates = sqliteTable('role_templates', {
  id: pk(),
  rol: text('rol').notNull().unique(),
  titulo: text('titulo').notNull().default(''),
  descripcion: text('descripcion').notNull().default(''),
  plantilla: text('plantilla').notNull(),
  updatedAt: timestampMs('updated_at').notNull(),
});

export const agentState = sqliteTable('agent_state', {
  agentId: text('agent_id').primaryKey(),
  saludable: bool('saludable').notNull().default(false),
  version: text('version'),
  modelosDetectados: jsonText<string[]>('modelos_detectados'),
  ultimoProbeAt: timestampMs('ultimo_probe_at'),
  detalle: text('detalle'),
});

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
