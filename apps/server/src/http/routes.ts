import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError, TEMPLATE_LIMITS, TEMPLATE_NOMBRE, SETTING_DEFS, isFlagSafe, PERMISO_MODOS, verificationStep,
  TASK_ESTADOS, RUN_ESTADOS, type AgentPatch, type Logger, type NewStep, type OpenAiPricesStatus, type UnitOfWork, DB_ENTORNOS, DB_PERMISOS } from '@aisd/core';
import type { AdapterEntry } from '../services/adapters';
import type { AgentService } from '../services/agent-service';
import type { AgentUsageService } from '../services/agent-usage';
import { toCsv, type ReportService } from '../services/report-service';
import type { ApprovalService } from '../services/approval-service';
import type { HistoryService } from '../services/history-service';
import { ValidationError } from '../services/errors';
import { noteApp, projectContext } from '../services/obsidian';
import type { ComponentFilesService } from '../services/component-files';
import type { ConnectionsService } from '../services/connections';
import { buildPrompt, componentAccess, DIRECT_ROLE } from '../services/prompt';
import type { RunArtifacts } from '../services/run-artifacts';
import type { RunService } from '../services/run-service';
import type { SettingsService } from '../services/settings-service';
import type { CatalogService } from '../services/catalog-service';
import type { DbAdminService } from '../services/db-admin';
import type { PromptImprover } from '../services/prompt-improver';
import type { Worker } from '../services/worker';
import type { PolicyService } from '../services/policy-service';
import type { SessionMemoryService } from '../services/session-memory';
import type { SessionService } from '../services/session-service';
import { MAX_COMMENT_CHARS, type TaskService } from '../services/task-service';
import { taskReview } from '../services/review';
import type { ProjectMapService } from '../services/project-map';
import { MAX_COMMIT_MESSAGE, type TaskCommitService } from '../services/task-commit';
import type { WorktreeService } from '../services/worktrees';
import type { TaskUndoService } from '../services/task-undo';
import type { ProjectBudgetService } from '../services/project-budget';
import type { SearchService } from '../services/search';
import { ATTACHMENT_LIMITS, type AttachmentService } from '../services/attachments';
import { MAX_RIVALES, type CompetitionService } from '../services/competition';
import type { PipelineService } from '../services/pipelines';
import type { LessonService } from '../services/lessons';

export interface RouteDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  runService: RunService;
  taskService: TaskService;
  sessionService: SessionService;
  sessionMemory: SessionMemoryService;
  projectMaps: ProjectMapService;
  componentFiles: ComponentFilesService;
  connections: ConnectionsService;
  taskCommits: TaskCommitService;
  policyService: PolicyService;
  agentService: AgentService;
  agentUsage: AgentUsageService;
  approvalService: ApprovalService;
  reportService: ReportService;
  historyService: HistoryService;
  /** Lista de precios de OpenAI (valor de los runs de Codex): estado y descarga a pedido. */
  openAiPrices: { status: () => Promise<OpenAiPricesStatus>; refresh: () => Promise<OpenAiPricesStatus> };
  /** Diff y cambios de cada run; sin esto `/runs/:id/changes` responde sin datos. */
  artifacts?: RunArtifacts | undefined;
  settingsService: SettingsService;
  promptImprover: PromptImprover;
  pipelines: PipelineService;
  lessons: LessonService;
  worktrees: WorktreeService;
  taskUndo: TaskUndoService;
  budgets: ProjectBudgetService;
  search: SearchService;
  attachments: AttachmentService;
  competition: CompetitionService;
  catalogService: CatalogService;
  /** null = el servidor corre sin módulo de base de datos (p. ej. en tests). */
  dbAdminService: DbAdminService | null;
  worker: Worker;
  logger: Logger;
  version: string;
}

const id = z.string().min(1);
/** Valores que acaban en la línea de comandos de un CLI: nunca pueden empezar con "-" (serían una opción). */
const cliToken = z.string().refine(isFlagSafe, 'no puede empezar con "-", tener espacios ni superar los 200 caracteres');

const idParams = z.object({ id });

const agentStepSchema = z.strictObject({
  // `revision`: un paso de agente cuyo veredicto decide si el pipeline sigue o devuelve el trabajo.
  tipo: z.enum(['agente', 'revision']).optional(),
  agentId: id,
  rol: id,
  modelo: cliToken,
  esfuerzo: cliToken.optional(),
  budgetUsd: z.number().positive().optional(),
  sessionRef: cliToken.optional(),
  fork: z.boolean().optional(),
  permisos: z.enum(PERMISO_MODOS).optional(),
});
/** Un paso de agente o uno de verificación (`{ tipo: 'verificacion' }`: no lleva nada más). */
const stepSchema = z.union([agentStepSchema, z.strictObject({ tipo: z.literal('verificacion') }).transform(() => verificationStep())]);

/** Epoch-ms plausible (2020–2100): descarta segundos-desde-epoch y typos de fecha. */
const epochMs = z.number().int().min(1_577_836_800_000).max(4_102_444_800_000);

export const createTaskSchema = z.strictObject({
  projectId: id,
  titulo: z.string().min(1).max(200),
  descripcion: z.string().max(100_000).default(''),
  componentIds: z.array(id).max(50).optional(),
  promptMejorado: z.string().min(1).max(100_000).nullable().optional(),
  programadaAt: epochMs.nullable().optional(),
  revisarCambios: z.boolean().optional(),
  usarMapa: z.boolean().optional(),
  pedirSugerencias: z.boolean().optional(),
  aislar: z.boolean().optional(),
  criterios: z.string().max(10_000).optional(),
  repetirCadaDias: z.number().int().min(1).max(365).nullable().optional(),
  paso: stepSchema.optional(),
  pasos: z.array(stepSchema).max(10).optional(),
});

const updateTaskSchema = z.strictObject({
  titulo: z.string().min(1).max(200).optional(),
  descripcion: z.string().max(100_000).optional(),
  componentIds: z.array(id).max(50).optional(),
  promptMejorado: z.string().min(1).max(100_000).nullable().optional(),
  programadaAt: epochMs.nullable().optional(),
  revisarCambios: z.boolean().optional(),
  usarMapa: z.boolean().optional(),
  pedirSugerencias: z.boolean().optional(),
  aislar: z.boolean().optional(),
  criterios: z.string().max(10_000).optional(),
  repetirCadaDias: z.number().int().min(1).max(365).nullable().optional(),
  paso: stepSchema.nullable().optional(),
  pasos: z.array(stepSchema).max(10).optional(),
});

const dispatchSchema = z.strictObject({
  projectId: id,
  agentId: id,
  prompt: z.string().min(1).max(100_000),
  modelo: cliToken,
  esfuerzo: cliToken.optional(),
  sessionRef: cliToken.optional(),
  fork: z.boolean().optional(),
  componentId: id.optional(),
  budgetUsd: z.number().positive().optional(),
  titulo: z.string().max(200).optional(),
});

const eventsQuery = z.object({
  desdeSeq: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(5000).default(5000),
});

const policySchema = z.strictObject({
  agentId: id.optional(),
  projectId: id.optional(),
  autoApprove: z.array(z.string().max(500)).max(500),
});

export function registerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  const { uow, artifacts, runService, taskService, sessionService, sessionMemory, projectMaps, componentFiles, connections, taskCommits, policyService, agentService, agentUsage, approvalService, reportService, historyService, openAiPrices, settingsService, promptImprover, pipelines, lessons, worktrees, taskUndo, budgets, search, attachments, competition, catalogService, dbAdminService, worker } = deps;
  const api = '/api/v1';

  app.get(`${api}/health`, async () => ({
    ok: true,
    version: deps.version,
    schemaVersion: await uow.repos.settings.get('schemaVersion'),
    runsActivos: runService.activeRunIds().length,
  }));

  // --- Agentes -------------------------------------------------------------------------------------
  app.get(`${api}/agents`, async () => agentService.list());

  app.post(`${api}/agents/:id/probe`, async (request) => agentService.probe(idParams.parse(request.params).id));
  app.get(`${api}/agents/:id/uso`, async (request) => {
    const { refrescar } = z.object({ refrescar: z.enum(['1']).optional() }).parse(request.query);
    return agentUsage.usage(idParams.parse(request.params).id, { refrescar: refrescar === '1' });
  });

  app.post(`${api}/agents/probe`, async () => agentService.probeAll());

  app.patch(`${api}/agents/:id`, async (request) => {
    const patch = z
      .strictObject({
        nombre: z.string().max(200).optional(),
        modelos: z.array(z.string().max(200)).max(500).optional(),
        rolDefault: id.nullable().optional(),
        modeloDefault: z.string().max(200).nullable().optional(),
        esfuerzoDefault: z.string().max(50).nullable().optional(),
        permisosDefault: z.enum(PERMISO_MODOS).nullable().optional(),
        respaldo: id.nullable().optional(),
        conexion: z.enum(['cli', 'api']).optional(),
      })
      .parse(request.body);
    return agentService.update(idParams.parse(request.params).id, patch as AgentPatch);
  });

  // La clave viaja una sola vez, en el cuerpo de este PUT; no se devuelve ni se registra (ver AgentKeyStore).
  app.put(`${api}/agents/:id/key`, async (request) => {
    const { valor } = z.strictObject({ valor: z.string().max(5000) }).parse(request.body);
    return agentService.setKey(idParams.parse(request.params).id, valor);
  });

  app.delete(`${api}/agents/:id/key`, async (request) => agentService.clearKey(idParams.parse(request.params).id));

  // --- Sesiones y vínculos -------------------------------------------------------------------------
  app.get(`${api}/sessions`, async (request) => {
    const { agentId } = z.object({ agentId: id }).parse(request.query);
    return sessionService.list(agentId);
  });

  // Renombrar (almacén del agente) y archivar/desarchivar (marca local del dashboard), juntos o por separado.
  app.patch(`${api}/sessions/:agentId/:sessionRef`, async (request, reply) => {
    const params = z.object({ agentId: id, sessionRef: id }).parse(request.params);
    const body = z
      .strictObject({ titulo: z.string().max(200).optional(), archivada: z.boolean().optional() })
      .refine((b) => b.titulo !== undefined || b.archivada !== undefined, 'Nada que cambiar: mandá titulo y/o archivada.')
      .parse(request.body);
    if (body.titulo !== undefined) await sessionService.rename({ ...params, titulo: body.titulo });
    if (body.archivada !== undefined) await sessionService.setArchived({ ...params, archivada: body.archivada });
    return reply.code(204).send();
  });

  app.delete(`${api}/sessions/:agentId/:sessionRef`, async (request, reply) => {
    await sessionService.remove(z.object({ agentId: id, sessionRef: id }).parse(request.params));
    return reply.code(204).send();
  });

  // Memoria de una sesión: la guardada (null si nunca se guardó) y «guardar ahora», que lee todo lo disponible.
  app.get(`${api}/sessions/:agentId/:sessionRef/memoria`, async (request) => {
    const { agentId, sessionRef } = z.object({ agentId: id, sessionRef: id }).parse(request.params);
    return { memoria: await sessionMemory.get(agentId, sessionRef) };
  });

  app.post(`${api}/sessions/:agentId/:sessionRef/memoria`, async (request) => {
    const { agentId, sessionRef } = z.object({ agentId: id, sessionRef: id }).parse(request.params);
    return sessionMemory.capture(agentId, sessionRef, { runs: true, terminal: true });
  });

  app.post(`${api}/bindings`, async (request, reply) => {
    const body = z.strictObject({ agentId: id, projectId: id, sessionRef: id }).parse(request.body);
    return reply.code(201).send(await sessionService.bind(body));
  });

  app.delete(`${api}/bindings/:id`, async (request, reply) => {
    await sessionService.unbind(idParams.parse(request.params).id);
    return reply.code(204).send();
  });

  // --- Módulo Proyectos: dominios, proyectos y componentes (y su archivo seeds.json) -----------------
  app.get(`${api}/catalog`, async () => catalogService.view());

  const name = z.string().min(1).max(100);
  const colorSchema = z.string().max(20);
  app.post(`${api}/domains`, async (request, reply) => {
    const body = z.strictObject({ nombre: name, color: colorSchema }).parse(request.body);
    return reply.code(201).send(await catalogService.createDomain(body));
  });
  app.patch(`${api}/domains/:id`, async (request) => {
    const body = z.strictObject({ nombre: name.optional(), color: colorSchema.optional() }).parse(request.body);
    return catalogService.updateDomain(idParams.parse(request.params).id, body);
  });
  app.delete(`${api}/domains/:id`, async (request, reply) => {
    await catalogService.deleteDomain(idParams.parse(request.params).id);
    return reply.code(204).send();
  });

  const descripcion = z.string().max(2000);
  app.post(`${api}/projects`, async (request, reply) => {
    const body = z.strictObject({ domainId: id, nombre: name, descripcion: descripcion.optional() }).parse(request.body);
    return reply.code(201).send(await catalogService.createProject(body));
  });
  app.patch(`${api}/projects/:id`, async (request) => {
    // `domainId` lo mueve a otro dominio (conserva id, componentes, tareas, vínculos e historial).
    const body = z.strictObject({ nombre: name.optional(), descripcion: descripcion.nullable().optional(), domainId: id.optional() }).parse(request.body);
    return catalogService.updateProject(idParams.parse(request.params).id, body);
  });
  app.delete(`${api}/projects/:id`, async (request) => catalogService.deleteProject(idParams.parse(request.params).id));

  const componentBody = { nombre: name, tipo: z.string().max(20), cwd: z.string().min(1).max(500), url: z.string().max(300).nullable().optional(), verificacion: z.string().max(500).nullable().optional() };
  app.post(`${api}/projects/:id/components`, async (request, reply) => {
    const body = z.strictObject(componentBody).parse(request.body);
    return reply.code(201).send(await catalogService.createComponent(idParams.parse(request.params).id, body));
  });
  app.patch(`${api}/components/:id`, async (request) => {
    const body = z.strictObject({ nombre: name.optional(), tipo: componentBody.tipo.optional(), cwd: componentBody.cwd.optional(), url: componentBody.url, verificacion: componentBody.verificacion }).parse(request.body);
    return catalogService.updateComponent(idParams.parse(request.params).id, body);
  });
  app.delete(`${api}/components/:id`, async (request) => catalogService.deleteComponent(idParams.parse(request.params).id));

  // --- Catálogo ------------------------------------------------------------------------------------
  app.get(`${api}/projects`, async () => {
    const [domains, projects] = await Promise.all([uow.repos.domains.list(), uow.repos.projects.list()]);
    const domainById = new Map(domains.map((d) => [d.id, d]));
    return Promise.all(
      projects.map(async (project) => ({
        ...project,
        dominio: domainById.get(project.domainId) ?? null,
        componentes: await uow.repos.components.listByProject(project.id),
      })),
    );
  });

  // --- Tablero y tareas ----------------------------------------------------------------------------
  app.get(`${api}/board`, async (request) => {
    const { projectId } = z.object({ projectId: id.optional() }).parse(request.query);
    return taskService.board(projectId === undefined ? {} : { projectId });
  });

  app.post(`${api}/tasks`, async (request, reply) => {
    const body = createTaskSchema.parse(request.body);
    const task = await taskService.create({
      projectId: body.projectId,
      titulo: body.titulo,
      descripcion: body.descripcion,
      ...(body.componentIds === undefined ? {} : { componentIds: body.componentIds }),
      ...(body.promptMejorado === undefined ? {} : { promptMejorado: body.promptMejorado }),
      ...(body.programadaAt === undefined ? {} : { programadaAt: body.programadaAt }),
      ...(body.revisarCambios === undefined ? {} : { revisarCambios: body.revisarCambios }),
      ...(body.usarMapa === undefined ? {} : { usarMapa: body.usarMapa }),
      ...(body.pedirSugerencias === undefined ? {} : { pedirSugerencias: body.pedirSugerencias }),
      ...(body.aislar === undefined ? {} : { aislar: body.aislar }),
      ...(body.criterios === undefined ? {} : { criterios: body.criterios }),
      ...(body.repetirCadaDias === undefined ? {} : { repetirCadaDias: body.repetirCadaDias }),
      ...(body.paso === undefined ? {} : { paso: cleanStep(body.paso) }),
      ...(body.pasos === undefined ? {} : { pasos: body.pasos.map(cleanStep) }),
    });
    return reply.code(201).send(task);
  });

  app.get(`${api}/tasks`, async (request) => {
    const query = z.object({ projectId: id.optional(), estado: z.enum(TASK_ESTADOS).optional() }).parse(request.query);
    return uow.repos.tasks.list({
      ...(query.projectId === undefined ? {} : { projectId: query.projectId }),
      ...(query.estado === undefined ? {} : { estado: query.estado }),
    });
  });

  // OJO: la ruta estática /tasks/enqueue debe declararse antes que las de /tasks/:id/...
  // Convertir la descripción de una tarea en un prompt, con el modelo LOCAL configurado.
  app.post(`${api}/prompt/mejorar`, async (request) => {
    const body = z
      .strictObject({
        titulo: z.string().max(200).default(''),
        descripcion: z.string().min(1).max(100_000),
        rol: z.string().max(100).optional(),
        otrosRoles: z.array(z.string().max(100)).max(9).optional(),
      })
      .parse(request.body);
    return { prompt: await promptImprover.improve(body) };
  });

  // --- Lecciones del proyecto ------------------------------------------------------------------------
  // Presupuesto mensual del proyecto (USD): al alcanzarlo, sus tareas esperan en la cola.
  app.get(`${api}/projects/:id/presupuesto`, async (request) => budgets.get(idParams.parse(request.params).id));
  app.put(`${api}/projects/:id/presupuesto`, async (request) => {
    const { limiteUsd } = z.object({ limiteUsd: z.number().nullable() }).parse(request.body);
    const result = await budgets.set(idParams.parse(request.params).id, limiteUsd);
    worker.kick();
    return result;
  });

  app.get(`${api}/projects/:id/lecciones`, async (request) => lessons.list(idParams.parse(request.params).id));
  app.post(`${api}/projects/:id/lecciones`, async (request, reply) => {
    const { texto } = z.strictObject({ texto: z.string().min(1).max(5000) }).parse(request.body);
    return reply.code(201).send(await lessons.add(idParams.parse(request.params).id, { texto }));
  });
  app.delete(`${api}/projects/:id/lecciones/:leccionId`, async (request, reply) => {
    const params = z.object({ id, leccionId: id }).parse(request.params);
    await lessons.remove(params.id, params.leccionId);
    return reply.code(204).send();
  });

  // --- Pipelines guardados y planificador ------------------------------------------------------------
  const pipelineStep = z.strictObject({
    tipo: z.enum(['agente', 'revision', 'verificacion']).optional(),
    agentId: z.string().max(64).optional(),
    rol: z.string().max(100).optional(),
    modelo: z.string().max(200).optional(),
    esfuerzo: z.string().max(200).nullable().optional(),
    permisos: z.string().max(40).nullable().optional(),
  });
  app.get(`${api}/pipelines`, async () => pipelines.list());
  app.post(`${api}/pipelines`, async (request, reply) => {
    const body = z.strictObject({ nombre: z.string().min(1).max(200), descripcion: z.string().max(1000).optional(), pasos: z.array(pipelineStep).min(1).max(10) }).parse(request.body);
    return reply.code(201).send(await pipelines.save(body));
  });
  app.delete(`${api}/pipelines/:id`, async (request, reply) => {
    await pipelines.remove(idParams.parse(request.params).id);
    return reply.code(204).send();
  });
  // Propuesta de pipeline para una tarea, con el motor de «Mejora de prompts». No crea ni ejecuta nada.
  app.post(`${api}/pipelines/proponer`, async (request) => {
    const body = z.strictObject({ projectId: id, titulo: z.string().max(200).default(''), descripcion: z.string().max(100_000).default(''), criterios: z.string().max(10_000).optional(), componentIds: z.array(id).max(50).optional() }).parse(request.body);
    return pipelines.plan(body);
  });

  // Lo que recibiría el agente en el PRIMER paso, armado con la misma función que usa el worker (sin ejecutar nada).
  app.post(`${api}/prompt/vista-previa`, async (request) => {
    const body = z
      .strictObject({
        titulo: z.string().max(200).default(''),
        descripcion: z.string().max(100_000).default(''),
        promptMejorado: z.string().max(100_000).nullable().optional(),
        rol: z.string().min(1).max(100),
        projectId: id.optional(),
        componentIds: z.array(id).max(50).optional(),
        pedirSugerencias: z.boolean().optional(),
        criterios: z.string().max(10_000).optional(),
      })
      .parse(request.body);
    const [project, template, settings] = await Promise.all([
      body.projectId === undefined ? null : uow.repos.projects.get(body.projectId),
      body.rol === DIRECT_ROLE ? null : uow.repos.roleTemplates.get(body.rol),
      settingsService.get(),
    ]);
    const components = project === null ? [] : await uow.repos.components.listByProject(project.id);
    const mejorado = body.promptMejorado?.trim() ?? '';
    const prompt = buildPrompt({
      task: { titulo: body.titulo, descripcion: body.descripcion, promptMejorado: mejorado === '' ? null : mejorado, componentIds: body.componentIds ?? [], criterios: body.criterios ?? '' },
      step: { rol: body.rol },
      template: template?.plantilla ?? null,
      projectComponents: components,
      // La vista previa no sabe qué agente ni qué sesión van a correr: se muestra lo que recibe un agente que lee otras carpetas.
      ...(settings.componentesLectura ? { lectura: componentAccess({ componentIds: body.componentIds ?? [] }, components, components.find((c) => body.componentIds?.includes(c.id))?.cwd ?? components[0]?.cwd ?? '').lectura } : {}),
      contexto: settings.obsidianContexto && project !== null ? await projectContext(settings.obsidianVault, project.nombre, noteApp(settings.notasApp)).catch(() => null) : null,
      sugerencias: body.pedirSugerencias === true,
    });
    return { prompt, conPlantilla: body.rol !== DIRECT_ROLE, usaMejorado: mejorado !== '' };
  });

  // --- Base de datos (motor, Postgres y traslado) ----------------------------------------------------
  if (dbAdminService !== null) {
    const db = dbAdminService;
    app.get(`${api}/db`, async () => db.status());
    app.put(`${api}/db/postgres`, async (request) =>
      db.savePostgres(
        z
          .strictObject({
            host: z.string().min(1).max(200),
            port: z.number().int().min(1).max(65535),
            database: z.string().min(1).max(100),
            user: z.string().min(1).max(100),
            password: z.string().max(200).optional(),
            ssl: z.boolean().optional(),
          })
          .parse(request.body),
      ),
    );
    app.post(`${api}/db/postgres/probar`, async () => db.testPostgres());
    app.post(`${api}/db/postgres/migrar`, async () => db.migrateSchema());
    app.post(`${api}/db/transferir`, async (request) =>
      db.transfer(z.strictObject({ destino: z.enum(['sqlite', 'postgres']), reemplazar: z.boolean().default(false) }).parse(request.body)),
    );
    app.post(`${api}/db/motor`, async (request) => db.setMotor(z.strictObject({ motor: z.enum(['sqlite', 'postgres']) }).parse(request.body).motor));
  }

  // --- Archivo de tareas -----------------------------------------------------------------------------
  app.post(`${api}/tasks/:id/archive`, async (request) => taskService.archive(idParams.parse(request.params).id));
  app.post(`${api}/tasks/:id/unarchive`, async (request) => taskService.unarchive(idParams.parse(request.params).id));
  app.post(`${api}/tasks/archive-done`, async () => taskService.archiveAllDone());
  app.get(`${api}/archive`, async (request) => {
    const query = z
      .object({
        texto: z.string().max(200).optional(),
        projectId: id.optional(),
        dominioId: id.optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
      })
      .parse(request.query);
    return taskService.archiveList(query);
  });

  // Relacionar tareas: encoladas juntas se ejecutan una por una en el orden dado.
  app.put(`${api}/tasks/relations`, async (request) => {
    const { ids } = z.strictObject({ ids: z.array(id).min(2).max(50) }).parse(request.body);
    const relacionId = await taskService.relate(ids);
    return { relacionId };
  });

  app.delete(`${api}/tasks/:id/relation`, async (request, reply) => {
    await taskService.unrelate(idParams.parse(request.params).id);
    return reply.code(204).send();
  });

  /** Las OTRAS tareas del grupo (en su orden), para preguntar si también se encolan. */
  app.get(`${api}/tasks/:id/related`, async (request) => {
    const tasks = await taskService.relatedPending(idParams.parse(request.params).id);
    return tasks.map((t) => ({ id: t.id, titulo: t.titulo, estado: t.estado, relacionOrden: t.relacionOrden }));
  });

  app.post(`${api}/tasks/enqueue`, async (request) => {
    const { ids } = z.strictObject({ ids: z.array(id).min(1).max(200) }).parse(request.body);
    return { resultados: await taskService.enqueue(ids) };
  });

  app.get(`${api}/tasks/:id`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    const task = await uow.repos.tasks.get(taskId);
    if (task === null) throw new NotFoundError('tarea', taskId);
    const [pasos, runs, commits] = await Promise.all([uow.repos.steps.listByTask(taskId), uow.repos.runs.listByTask(taskId), uow.repos.taskCommits.listByTask(taskId)]);
    return { ...task, pasos, runs, commits };
  });

  app.patch(`${api}/tasks/:id`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    const body = updateTaskSchema.parse(request.body);
    return taskService.update(taskId, {
      ...(body.titulo === undefined ? {} : { titulo: body.titulo }),
      ...(body.descripcion === undefined ? {} : { descripcion: body.descripcion }),
      ...(body.componentIds === undefined ? {} : { componentIds: body.componentIds }),
      ...(body.promptMejorado === undefined ? {} : { promptMejorado: body.promptMejorado }),
      ...(body.programadaAt === undefined ? {} : { programadaAt: body.programadaAt }),
      ...(body.revisarCambios === undefined ? {} : { revisarCambios: body.revisarCambios }),
      ...(body.usarMapa === undefined ? {} : { usarMapa: body.usarMapa }),
      ...(body.pedirSugerencias === undefined ? {} : { pedirSugerencias: body.pedirSugerencias }),
      ...(body.aislar === undefined ? {} : { aislar: body.aislar }),
      ...(body.criterios === undefined ? {} : { criterios: body.criterios }),
      ...(body.repetirCadaDias === undefined ? {} : { repetirCadaDias: body.repetirCadaDias }),
      ...(body.paso === undefined ? {} : { paso: body.paso === null ? null : cleanStep(body.paso) }),
      ...(body.pasos === undefined ? {} : { pasos: body.pasos.map(cleanStep) }),
    });
  });

  app.post(`${api}/tasks/:id/fork`, async (request, reply) => {
    const { id: taskId } = idParams.parse(request.params);
    const { fork } = z.strictObject({ fork: z.boolean() }).parse(request.body);
    await taskService.setFork(taskId, fork);
    return reply.code(204).send();
  });

  // --- Revisión de cambios -------------------------------------------------------------------------
  app.get(`${api}/tasks/:id/revision`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    const { lineas } = z.object({ lineas: z.coerce.number().int().min(1).max(5000).default(3000) }).parse(request.query);
    return taskReview({ uow, ...(artifacts === undefined ? {} : { artifacts }) }, taskId, lineas);
  });

  // --- Copia de trabajo de una tarea aislada: ver qué cambió, aplicarlo al proyecto o descartarlo ---
  app.get(`${api}/tasks/:id/copia`, async (request) => worktrees.state(idParams.parse(request.params).id));
  app.post(`${api}/tasks/:id/copia/aplicar`, async (request) => worktrees.apply(idParams.parse(request.params).id));
  app.delete(`${api}/tasks/:id/copia`, async (request) => worktrees.discard(idParams.parse(request.params).id));

  // --- Competencia entre agentes: la misma tarea, una copia aislada por agente rival ---
  app.get(`${api}/tasks/:id/competencia`, async (request) => ({ grupo: await competition.groupOf(idParams.parse(request.params).id) }));
  app.post(`${api}/tasks/:id/competencia`, async (request) => {
    const body = z.object({ rivales: z.array(z.object({ agentId: id, modelo: z.string().max(200).optional() })).min(1).max(MAX_RIVALES) }).parse(request.body);
    const grupo = await competition.start(idParams.parse(request.params).id, body.rivales.map((r) => ({ agentId: r.agentId, ...(r.modelo === undefined ? {} : { modelo: r.modelo }) })));
    return { grupo };
  });

  // --- Archivos adjuntos de una tarea (el contenido viaja en base64: sin dependencia de multipart) ---
  const attachmentParams = z.object({ id: z.string().min(1).max(100), nombre: z.string().min(1).max(300) });
  app.get(`${api}/tasks/:id/adjuntos`, async (request) => attachments.list(idParams.parse(request.params).id));
  app.post(`${api}/tasks/:id/adjuntos`, { bodyLimit: Math.ceil(ATTACHMENT_LIMITS.bytes * 1.4) + 4096 }, async (request) => {
    const body = z.object({ nombre: z.string().min(1).max(300), contenido: z.string().min(1) }).parse(request.body);
    return attachments.add(idParams.parse(request.params).id, body);
  });
  app.get(`${api}/tasks/:id/adjuntos/:nombre`, async (request, reply) => {
    const params = attachmentParams.parse(request.params);
    const { nombre, data } = await attachments.read(params.id, params.nombre);
    // Siempre como descarga y sin adivinar el tipo: el contenido lo subió una persona y no se interpreta en el navegador.
    reply.header('content-type', 'application/octet-stream').header('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nombre)}`).header('x-content-type-options', 'nosniff');
    return data;
  });
  app.delete(`${api}/tasks/:id/adjuntos/:nombre`, async (request) => {
    const params = attachmentParams.parse(request.params);
    return attachments.remove(params.id, params.nombre);
  });

  // --- Deshacer los cambios que dejó una tarea en la carpeta del proyecto ---
  app.get(`${api}/tasks/:id/deshacer`, async (request) => taskUndo.preview(idParams.parse(request.params).id));
  app.post(`${api}/tasks/:id/deshacer`, async (request) => taskUndo.undo(idParams.parse(request.params).id));

  // --- Commit del trabajo de una tarea en una rama ---------------------------------------------------
  app.get(`${api}/tasks/:id/commit`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    return taskCommits.preview(taskId);
  });

  app.post(`${api}/tasks/:id/commit`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    const body = z
      .strictObject({
        repos: z
          .array(
            z.strictObject({
              raiz: z.string().min(1).max(4096),
              rama: z.string().min(1).max(250),
              mensaje: z.string().min(1).max(MAX_COMMIT_MESSAGE),
              rutas: z.array(z.string().min(1).max(4096)).min(1).max(5000),
            }),
          )
          .min(1)
          .max(50),
        aprobar: z.boolean().optional(),
      })
      .parse(request.body);
    return taskCommits.commit(taskId, { repos: body.repos, ...(body.aprobar === undefined ? {} : { aprobar: body.aprobar }) });
  });

  app.post(`${api}/tasks/:id/cambios`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    const { comentario, recordar } = z.strictObject({ comentario: z.string().max(MAX_COMMENT_CHARS), recordar: z.boolean().optional() }).parse(request.body);
    const task = await taskService.requestChanges(taskId, comentario);
    // «Recordarlo para este proyecto»: la corrección queda como lección. Si no entra (larga, tope), el pedido de cambios
    // ya está hecho: se avisa en vez de deshacerlo.
    if (recordar !== true) return task;
    const aviso = await lessons.add(task.projectId, { texto: comentario, origen: 'revision', taskId }).then(() => null, (error: unknown) => (error instanceof Error ? error.message : String(error)));
    return aviso === null ? task : { ...task, avisoLeccion: aviso };
  });

  app.post(`${api}/tasks/:id/transition`, async (request) => {
    const { id: taskId } = idParams.parse(request.params);
    const { to } = z.strictObject({ to: z.enum(TASK_ESTADOS) }).parse(request.body);
    return taskService.transition(taskId, to);
  });

  // --- Despacho directo y runs ---------------------------------------------------------------------
  app.post(`${api}/dispatch`, async (request, reply) => {
    const body = dispatchSchema.parse(request.body);
    const started = await runService.startDirect({
      projectId: body.projectId,
      agentId: body.agentId,
      prompt: body.prompt,
      modelo: body.modelo,
      ...(body.esfuerzo === undefined ? {} : { esfuerzo: body.esfuerzo }),
      ...(body.sessionRef === undefined ? {} : { sessionRef: body.sessionRef }),
      ...(body.fork === undefined ? {} : { fork: body.fork }),
      ...(body.componentId === undefined ? {} : { componentId: body.componentId }),
      ...(body.budgetUsd === undefined ? {} : { budgetUsd: body.budgetUsd }),
      ...(body.titulo === undefined ? {} : { titulo: body.titulo }),
    });
    return reply.code(202).send(started);
  });

  app.get(`${api}/runs/:id`, async (request) => {
    const { id: runId } = idParams.parse(request.params);
    const run = await uow.repos.runs.get(runId);
    if (run === null) throw new NotFoundError('run', runId);
    return run;
  });

  app.get(`${api}/runs/:id/events`, async (request) => {
    const { id: runId } = idParams.parse(request.params);
    const query = eventsQuery.parse(request.query);
    if ((await uow.repos.runs.get(runId)) === null) throw new NotFoundError('run', runId);
    return uow.repos.runEvents.list(runId, {
      desdeSeq: query.desdeSeq,
      ...(query.limit === undefined ? {} : { limit: query.limit }),
    });
  });

  app.post(`${api}/runs/:id/cancel`, async (request, reply) => {
    await runService.cancel(idParams.parse(request.params).id);
    return reply.code(202).send({ ok: true });
  });

  // --- Cola y ajustes ------------------------------------------------------------------------------
  app.get(`${api}/queue`, async () => worker.status());

  app.post(`${api}/queue/pause`, async () => {
    await settingsService.update({ colaPausada: true });
    return worker.status();
  });

  app.post(`${api}/queue/resume`, async () => {
    await settingsService.update({ colaPausada: false });
    return worker.status();
  });

  app.get(`${api}/settings`, async () => ({ valores: await settingsService.get(), definiciones: SETTING_DEFS }));

  app.patch(`${api}/settings`, async (request) => {
    const patch = z.record(z.string(), z.unknown()).parse(request.body);
    return { valores: await settingsService.update(patch), definiciones: SETTING_DEFS };
  });

  // --- Informes y exportación ------------------------------------------------------------------------
  const rangeQuery = z.object({ desde: z.coerce.number().int().min(0).optional(), hasta: z.coerce.number().int().min(0).optional() });
  const toRange = (q: { desde?: number | undefined; hasta?: number | undefined }) => ({ ...(q.desde === undefined ? {} : { desde: q.desde }), ...(q.hasta === undefined ? {} : { hasta: q.hasta }) });

  // --- Historial de cada proyecto: prompt y respuesta final de sus ejecuciones, de lo más nuevo a lo más viejo ----
  app.get(`${api}/projects/actividad`, async () => historyService.activity());
  app.get(`${api}/projects/:id/historial`, async (request) => {
    const { id: projectId } = idParams.parse(request.params);
    const query = z
      .object({
        texto: z.string().max(200).optional(),
        estado: z.enum(RUN_ESTADOS).optional(),
        agentId: id.optional(),
        taskId: id.optional(),
        desde: z.coerce.number().int().min(0).optional(),
        hasta: z.coerce.number().int().min(0).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(20),
        offset: z.coerce.number().int().min(0).max(100_000).default(0),
      })
      .parse(request.query);
    const { estado, agentId, taskId, desde, hasta, ...page } = query;
    return historyService.projectHistory(projectId, {
      ...page,
      ...(estado === undefined ? {} : { estado }),
      ...(agentId === undefined ? {} : { agentId }),
      ...(taskId === undefined ? {} : { taskId }),
      ...toRange({ desde, hasta }),
    });
  });
  // --- Detalle de un proyecto: resumen, sesiones vinculadas y consumo ---------------------------------
  // Mapa del código de cada componente: el estado (con si sigue vigente) y «regenerar», de todos o de uno.
  app.get(`${api}/projects/:id/mapa`, async (request) => ({ componentes: await projectMaps.status(idParams.parse(request.params).id) }));
  app.get(`${api}/projects/:id/mapa/:componentId`, async (request) => {
    const { id: projectId, componentId } = z.object({ id, componentId: id }).parse(request.params);
    const view = await projectMaps.view(projectId, componentId);
    if (view === null) throw new NotFoundError('mapa', componentId);
    return view;
  });
  app.post(`${api}/projects/:id/mapa`, async (request) => {
    const body = z.strictObject({ componentId: id.optional() }).parse(request.body ?? {});
    return projectMaps.generateProject(idParams.parse(request.params).id, body.componentId);
  });
  // Explorador de archivos de un componente: solo lectura y encerrado en su carpeta.
  const componentParams = z.object({ id, componentId: id });
  const rutaQuery = z.object({ ruta: z.string().max(4096).default('') });
  app.get(`${api}/projects/:id/componentes/:componentId/archivos`, async (request) => {
    const { id: projectId, componentId } = componentParams.parse(request.params);
    return componentFiles.list(projectId, componentId, rutaQuery.parse(request.query).ruta);
  });
  app.get(`${api}/projects/:id/componentes/:componentId/archivo`, async (request) => {
    const { id: projectId, componentId } = componentParams.parse(request.params);
    return componentFiles.read(projectId, componentId, rutaQuery.parse(request.query).ruta);
  });
  app.get(`${api}/projects/:id/componentes/:componentId/documentos`, async (request) => {
    const { id: projectId, componentId } = componentParams.parse(request.params);
    return componentFiles.documents(projectId, componentId);
  });
  app.get(`${api}/projects/:id/componentes/:componentId/git`, async (request) => {
    const { id: projectId, componentId } = componentParams.parse(request.params);
    return componentFiles.gitStatus(projectId, componentId);
  });
  app.get(`${api}/projects/:id/componentes/:componentId/git/cambio`, async (request) => {
    const { id: projectId, componentId } = componentParams.parse(request.params);
    return componentFiles.gitChange(projectId, componentId, rutaQuery.parse(request.query).ruta);
  });
  app.get(`${api}/projects/:id/componentes/:componentId/git/commit/:hash`, async (request) => {
    const { id: projectId, componentId, hash } = componentParams.extend({ hash: z.string().max(64) }).parse(request.params);
    return componentFiles.gitCommit(projectId, componentId, hash);
  });
  // Conexiones: la tabla de hosts y la base de cada componente.
  const hostBody = z.strictObject({ host: z.string().min(1).max(255), entorno: z.enum(DB_ENTORNOS), mcp: z.string().max(100).nullable(), descripcion: z.string().max(300).nullable() });
  app.get(`${api}/conexiones`, async () => connections.view());
  app.post(`${api}/conexiones/hosts`, async (request, reply) => reply.code(201).send(await connections.addHost(hostBody.parse(request.body))));
  app.put(`${api}/conexiones/hosts/:id`, async (request) => connections.updateHost(idParams.parse(request.params).id, hostBody.parse(request.body)));
  app.delete(`${api}/conexiones/hosts/:id`, async (request, reply) => {
    await connections.removeHost(idParams.parse(request.params).id);
    return reply.code(204).send();
  });
  app.put(`${api}/conexiones/componentes/:id`, async (request, reply) => {
    await connections.setManual(idParams.parse(request.params).id, z.strictObject({ host: z.string().min(1).max(255), base: z.string().min(1).max(128) }).parse(request.body));
    return reply.code(204).send();
  });
  app.delete(`${api}/conexiones/componentes/:id`, async (request, reply) => {
    await connections.resetToEnv(idParams.parse(request.params).id);
    return reply.code(204).send();
  });
  app.put(`${api}/conexiones/proyectos/:id/adicionales`, async (request) =>
    connections.setAdditional(idParams.parse(request.params).id, z.strictObject({ adicionales: z.array(z.strictObject({ host: z.string().min(1).max(255), base: z.string().min(1).max(128) })).max(50) }).parse(request.body).adicionales),
  );
  app.get(`${api}/conexiones/proyectos/:id`, async (request) => connections.projectMcp(idParams.parse(request.params).id));
  app.put(`${api}/conexiones/proyectos/:id/servidores`, async (request) =>
    connections.setWholeServers(idParams.parse(request.params).id, z.strictObject({ servidores: z.array(z.strictObject({ host: z.string().min(1).max(255) })).max(50) }).parse(request.body).servidores),
  );
  app.put(`${api}/conexiones/proyectos/:id/permisos`, async (request) => {
    const body = z.strictObject({ host: z.string().min(1).max(255), permisos: z.array(z.enum(DB_PERMISOS)).max(DB_PERMISOS.length) }).parse(request.body);
    return connections.setPermissions(idParams.parse(request.params).id, body.host, body.permisos);
  });
  app.post(`${api}/conexiones/proyectos/:id/sincronizar`, async (request) => connections.syncProject(idParams.parse(request.params).id));

  app.get(`${api}/projects/:id/resumen`, async (request) => historyService.overview(idParams.parse(request.params).id));
  app.get(`${api}/projects/:id/sesiones`, async (request) => historyService.sessions(idParams.parse(request.params).id));
  app.get(`${api}/projects/:id/consumo`, async (request) => historyService.usage(idParams.parse(request.params).id, toRange(rangeQuery.parse(request.query))));

  // Búsqueda global (solo lectura): tareas, archivadas, proyectos y ejecuciones.
  app.get(`${api}/buscar`, async (request) => search.search(z.object({ q: z.string().max(200) }).parse(request.query).q));

  app.get(`${api}/reports/eficacia`, async (request) => reportService.effectiveness(toRange(rangeQuery.parse(request.query))));
  app.get(`${api}/reports/costs`, async (request) => reportService.costs(toRange(rangeQuery.parse(request.query))));

  app.get(`${api}/precios/openai`, async () => openAiPrices.status());
  app.post(`${api}/precios/openai`, async () => openAiPrices.refresh());

  app.get(`${api}/export/runs`, async (request, reply) => {
    const query = rangeQuery.extend({ formato: z.enum(['csv', 'json']).default('csv') }).parse(request.query);
    const rows = await reportService.exportRuns(toRange(query));
    const stamp = new Date().toISOString().slice(0, 10);
    // Descarga: el navegador la guarda como archivo, nunca la interpreta como página.
    reply.header('content-disposition', `attachment; filename="runs-${stamp}.${query.formato}"`).header('x-content-type-options', 'nosniff');
    return query.formato === 'csv'
      ? reply.type('text/csv; charset=utf-8').send(toCsv(rows))
      : reply.type('application/json; charset=utf-8').send(JSON.stringify({ exportadoEn: new Date().toISOString(), cantidad: rows.length, runs: rows }, null, 2));
  });

  // --- Permisos interactivos ----------------------------------------------------------------------
  app.get(`${api}/approvals`, async () => approvalService.listPending());

  app.post(`${api}/approvals/:id/decision`, async (request) => {
    const { id: approvalId } = idParams.parse(request.params);
    const body = z.strictObject({ decision: z.enum(['permitir', 'denegar']), motivo: z.string().max(500).optional() }).parse(request.body);
    return approvalService.decide(approvalId, body.decision, body.motivo);
  });

  app.get(`${api}/runs/:id/approvals`, async (request) => {
    const { id: runId } = idParams.parse(request.params);
    if ((await uow.repos.runs.get(runId)) === null) throw new NotFoundError('run', runId);
    return approvalService.listByRun(runId);
  });

  // --- Plantillas (el marco del prompt de un paso; incluye los antiguos «prompts guardados») ----------
  app.get(`${api}/roles`, async () => (await uow.repos.roleTemplates.list()).map(toTemplateView));

  app.put(`${api}/roles/:rol`, async (request) => {
    const { rol } = templateParams.parse(request.params);
    if (rol === DIRECT_ROLE) throw new ValidationError(`"${DIRECT_ROLE}" es un nombre reservado (= sin plantilla).`);
    const body = templateBody.parse(request.body);
    if (body.plantilla.trim() === '') throw new ValidationError('La plantilla no puede estar vacía.');
    // Título y descripción son opcionales en el cuerpo: sin ellos se conservan los que tenía (o quedan vacíos).
    const current = await uow.repos.roleTemplates.get(rol);
    const saved = await uow.repos.roleTemplates.upsert({
      rol,
      plantilla: body.plantilla,
      titulo: body.titulo ?? current?.titulo ?? '',
      descripcion: body.descripcion ?? current?.descripcion ?? '',
    });
    return toTemplateView(saved);
  });

  app.delete(`${api}/roles/:rol`, async (request, reply) => {
    const { rol } = templateParams.parse(request.params);
    const usedBy = (await agentService.list()).filter((agent) => agent.rolDefault === rol).map((agent) => agent.id);
    if (usedBy.length > 0) throw new ValidationError(`La plantilla «${rol}» es la por defecto de ${usedBy.join(', ')}: cambiala en Agentes antes de borrarla.`);
    if (!(await uow.repos.roleTemplates.remove(rol))) throw new NotFoundError('plantilla', rol);
    return reply.code(204).send();
  });

  // --- Cambios de un run (diff para revisar y para el handoff) ---------------------------------------
  app.get(`${api}/runs/:id/changes`, async (request) => {
    const { id: runId } = idParams.parse(request.params);
    const { lineas } = z.object({ lineas: z.coerce.number().int().min(1).max(5000).default(1000) }).parse(request.query);
    if ((await uow.repos.runs.get(runId)) === null) throw new NotFoundError('run', runId);
    const cambios = (await artifacts?.load(runId)) ?? null;
    const head = cambios === null ? null : await artifacts!.diffHead(runId, lineas);
    return { cambios, diff: head?.texto ?? null, truncado: head?.truncado ?? false };
  });

  // --- Políticas de permisos -----------------------------------------------------------------------
  app.get(`${api}/policies`, async () => policyService.list());

  app.put(`${api}/policies`, async (request) => {
    const body = policySchema.parse(request.body);
    return policyService.set({
      autoApprove: body.autoApprove,
      ...(body.agentId === undefined ? {} : { agentId: body.agentId }),
      ...(body.projectId === undefined ? {} : { projectId: body.projectId }),
    });
  });

  app.delete(`${api}/policies/:id`, async (request, reply) => {
    await policyService.remove(idParams.parse(request.params).id);
    return reply.code(204).send();
  });
}

/** Zod deja las claves opcionales ausentes como `undefined`; los servicios las quieren omitidas. */
export function cleanStep(step: z.infer<typeof stepSchema>): NewStep {
  // Un paso de verificación no lleva nada del cliente: pasa tal cual, con su tipo.
  if (step.tipo === 'verificacion') return verificationStep();
  return {
    ...(step.tipo === 'revision' ? { tipo: 'revision' as const } : {}),
    agentId: step.agentId,
    rol: step.rol,
    modelo: step.modelo,
    ...(step.esfuerzo === undefined ? {} : { esfuerzo: step.esfuerzo }),
    ...(step.budgetUsd === undefined ? {} : { budgetUsd: step.budgetUsd }),
    ...(step.sessionRef === undefined ? {} : { sessionRef: step.sessionRef }),
    ...(step.fork === undefined ? {} : { fork: step.fork }),
    ...(step.permisos === undefined ? {} : { permisos: step.permisos }),
  };
}

const templateParams = z.object({
  rol: z.string().max(TEMPLATE_LIMITS.nombre).regex(TEMPLATE_NOMBRE, 'el nombre va en minúsculas, números y guiones (p. ej. revision-seguridad)'),
});

const templateBody = z.strictObject({
  plantilla: z.string().max(TEMPLATE_LIMITS.plantilla),
  titulo: z.string().trim().max(TEMPLATE_LIMITS.titulo).optional(),
  descripcion: z.string().trim().max(TEMPLATE_LIMITS.descripcion).optional(),
});

/** Lo que ven la UI y los clientes MCP (sin id interno ni marca de tiempo). */
export const toTemplateView = ({ rol, titulo, descripcion, plantilla }: { rol: string; titulo: string; descripcion: string; plantilla: string }) => ({
  rol,
  titulo,
  descripcion,
  plantilla,
});
