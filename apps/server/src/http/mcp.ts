import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { DIRECT_ROLE, renderStandalone, usesVariables, NotFoundError, TASK_ESTADOS, type EnqueueResult, type Run, type Task } from '@aisd/core';
import { cleanStep, createTaskSchema, type RouteDeps } from './routes';

/**
 * Servidor MCP del tablero (`/mcp`, transporte Streamable HTTP sin estado): para que un cliente MCP —Claude, un bot,
 * la otra PC— consulte el tablero, cree tareas y las encole.
 *
 * Los prompts guardados se publican además como *prompts* MCP (los clientes los muestran como comandos «/nombre»).
 *
 * Lo que NO expone, a propósito: borrar, editar ajustes o políticas, claves, sesiones, modos de permiso ni la base.
 * Todo pasa por los mismos servicios y validaciones que la UI (una tarea creada acá es idéntica a una creada a mano),
 * y por las mismas guardas HTTP: `Host`/`Origin`, y token desde fuera de esta máquina (ver access.ts).
 */

const MAX_LIST = 200;
/** Tope por texto (prompt o respuesta) en el historial: un cliente MCP no necesita el diff entero de cada run. */
const MAX_TEXT = 4_000;

type McpDeps = Pick<RouteDeps, 'uow' | 'taskService' | 'agentService' | 'worker' | 'version' | 'historyService'>;

const json = (value: unknown) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] });

const taskSummary = (t: Task) => ({ id: t.id, titulo: t.titulo, estado: t.estado, proyectoId: t.projectId, programadaAt: t.programadaAt, actualizada: new Date(t.updatedAt).toISOString() });

const runSummary = (r: Run) => ({
  id: r.id,
  agente: r.agentId,
  modelo: r.modelo,
  estado: r.estado,
  inicio: new Date(r.startedAt).toISOString(),
  fin: r.endedAt === null ? null : new Date(r.endedAt).toISOString(),
  costoUsd: r.costoUsd,
  resumen: r.resumen,
  error: r.error,
});

export async function buildMcpServer(deps: McpDeps): Promise<McpServer> {
  const { uow, taskService, agentService, worker } = deps;
  const server = new McpServer({ name: 'ai-services-dashboard', version: deps.version });
  const read = { readOnlyHint: true, openWorldHint: false } as const;

  /** Encola por las mismas transiciones que la UI: una tarea en Backlog pasa antes por Lista. */
  const enqueue = async (id: string): Promise<EnqueueResult> => {
    const task = await uow.repos.tasks.get(id);
    if (task?.estado === 'backlog') {
      try {
        await taskService.transition(id, 'lista');
      } catch (error) {
        return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
      }
    }
    const [result] = await taskService.enqueue([id]);
    return result ?? { id, ok: false, error: 'no se pudo encolar' };
  };

  server.registerTool(
    'listar_proyectos',
    { title: 'Listar proyectos', description: 'Dominios, proyectos y componentes del tablero (con sus ids, para crear tareas).', annotations: read },
    async () => {
      const [domains, projects] = await Promise.all([uow.repos.domains.list(), uow.repos.projects.list()]);
      const domainName = new Map(domains.map((d) => [d.id, d.nombre]));
      return json(
        await Promise.all(
          projects.map(async (p) => ({
            id: p.id,
            nombre: p.nombre,
            dominio: domainName.get(p.domainId) ?? null,
            componentes: (await uow.repos.components.listByProject(p.id)).map((c) => ({ id: c.id, nombre: c.nombre, tipo: c.tipo })),
          })),
        ),
      );
    },
  );

  server.registerTool(
    'listar_agentes',
    { title: 'Listar agentes', description: 'Agentes disponibles con sus modelos y rol por defecto.', annotations: read },
    async () => json((await agentService.list()).map((a) => ({ id: a.id, nombre: a.nombre, tipo: a.tipo, modelos: a.modelos, esfuerzos: a.esfuerzos, rolDefault: a.rolDefault }))),
  );

  server.registerTool(
    'listar_tareas',
    {
      title: 'Listar tareas',
      description: `Tareas del tablero (no las archivadas), opcionalmente de un proyecto o en un estado. Estados: ${TASK_ESTADOS.join(', ')}.`,
      inputSchema: { proyectoId: z.string().min(1).optional(), estado: z.enum(TASK_ESTADOS).optional(), limite: z.number().int().min(1).max(MAX_LIST).optional() },
      annotations: read,
    },
    async ({ proyectoId, estado, limite }) => {
      const tasks = await uow.repos.tasks.list({ ...(proyectoId === undefined ? {} : { projectId: proyectoId }), ...(estado === undefined ? {} : { estado }) });
      return json(tasks.slice(0, limite ?? 50).map(taskSummary));
    },
  );

  server.registerTool(
    'ver_tarea',
    { title: 'Ver tarea', description: 'Detalle de una tarea: descripción, pasos y ejecuciones con su resumen.', inputSchema: { id: z.string().min(1) }, annotations: read },
    async ({ id }) => {
      const task = await uow.repos.tasks.get(id);
      if (task === null) throw new NotFoundError('tarea', id);
      const [pasos, runs] = await Promise.all([uow.repos.steps.listByTask(id), uow.repos.runs.listByTask(id)]);
      return json({
        ...taskSummary(task),
        descripcion: task.descripcion,
        archivada: task.archivadaAt !== null,
        pasos: pasos.map((p) => ({ orden: p.orden, agente: p.agentId, rol: p.rol, modelo: p.modelo, estado: p.estado })),
        ejecuciones: runs.map(runSummary),
      });
    },
  );

  server.registerTool(
    'ver_ejecucion',
    { title: 'Ver ejecución', description: 'Estado, costo y resumen final de una ejecución (run).', inputSchema: { id: z.string().min(1) }, annotations: read },
    async ({ id }) => {
      const run = await uow.repos.runs.get(id);
      if (run === null) throw new NotFoundError('run', id);
      return json(runSummary(run));
    },
  );

  server.registerTool(
    'historial_proyecto',
    {
      title: 'Historial de un proyecto',
      description:
        'Las ejecuciones de un proyecto de la más nueva a la más vieja, con el prompt que recibió el agente y su respuesta final (recortados a 4000 caracteres). Filtrable por texto.',
      inputSchema: { proyectoId: z.string().min(1), texto: z.string().max(200).optional(), limite: z.number().int().min(1).max(50).optional() },
      annotations: read,
    },
    async ({ proyectoId, texto, limite }) => {
      const page = await deps.historyService.projectHistory(proyectoId, { ...(texto === undefined ? {} : { texto }), limit: limite ?? 10, offset: 0 });
      const cut = (text: string | null) => (text === null ? null : text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text);
      return json({
        proyecto: page.proyecto.nombre,
        total: page.total,
        ejecuciones: page.items.map((item) => ({
          runId: item.run.id,
          tarea: item.tarea.titulo,
          estado: item.run.estado,
          agente: item.run.agentId,
          modelo: item.run.modelo,
          inicio: new Date(item.run.startedAt).toISOString(),
          prompt: cut(item.prompt),
          respuesta: cut(item.respuesta),
          error: item.run.error,
        })),
      });
    },
  );

  server.registerTool('estado_cola', { title: 'Estado de la cola', description: 'Qué está corriendo, qué espera y por qué.', annotations: read }, async () => json(await worker.status()));

  server.registerTool(
    'listar_prompts',
    {
      title: 'Listar plantillas',
      description:
        'Plantillas del tablero (implementar, revisar, arquitectura, seguridad, análisis…): el marco del prompt de un paso. Se usan por su nombre en crear_tarea (`prompt` o `rol`). `conVariables: false` = texto fijo al que se le agrega la descripción debajo.',
      annotations: read,
    },
    async () => json((await uow.repos.roleTemplates.list()).map(({ rol, titulo, descripcion, plantilla }) => ({ nombre: rol, titulo: titulo || rol, descripcion, conVariables: usesVariables(plantilla) }))),
  );

  server.registerTool(
    'crear_tarea',
    {
      title: 'Crear tarea',
      description:
        'Crea una tarea en Backlog (o la encola si encolar=true). Sin modelo usa el modelo por defecto del agente (con su esfuerzo por defecto) o, si no tiene, el primero. Sin rol usa el rol por defecto del agente o, si no tiene, ninguno: la descripción llega tal cual. `rol: "directo"` = sin plantilla; cualquier otro rol envuelve la descripción con su plantilla. Corre con el modo de permisos por defecto (pregunta). `prompt` es lo mismo que `rol` (el nombre de una plantilla, ver listar_prompts): se mantiene por compatibilidad; si mandás los dos, deben coincidir.',
      inputSchema: {
        proyectoId: z.string().min(1),
        titulo: z.string().min(1).max(200),
        descripcion: z.string().max(100_000),
        prompt: z.string().min(1).max(60).optional(),
        agenteId: z.string().min(1),
        rol: z.string().min(1).optional(),
        modelo: z.string().min(1).optional(),
        encolar: z.boolean().optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ proyectoId, titulo, descripcion, prompt, agenteId, rol, modelo, encolar }) => {
      if (prompt !== undefined && rol !== undefined && prompt !== rol) throw new Error('`prompt` y `rol` nombran la misma cosa (la plantilla del paso): mandá uno solo.');
      const template = prompt ?? rol;
      if (template !== undefined && template !== DIRECT_ROLE && (await uow.repos.roleTemplates.get(template)) === null) throw new NotFoundError('plantilla', template);
      const agent = (await agentService.list()).find((a) => a.id === agenteId);
      if (agent === undefined) throw new NotFoundError('agente', agenteId);
      const model = modelo ?? agent.modeloDefault ?? agent.modelos[0];
      if (model === undefined) throw new Error(`El agente ${agenteId} no declara modelos: indicá uno.`);
      // El mismo esquema que POST /tasks: los mismos límites y el mismo rechazo de valores que empiecen con "-".
      const body = createTaskSchema.parse({ projectId: proyectoId, titulo, descripcion, paso: { agentId: agenteId, rol: template ?? agent.rolDefault ?? DIRECT_ROLE, modelo: model, ...(modelo === undefined && agent.esfuerzoDefault !== null ? { esfuerzo: agent.esfuerzoDefault } : {}) } });
      const task = await taskService.create({ projectId: body.projectId, titulo: body.titulo, descripcion: body.descripcion, ...(body.paso === undefined ? {} : { paso: cleanStep(body.paso) }) });
      const encolado = encolar === true ? await enqueue(task.id) : undefined;
      return json({ tarea: taskSummary((await uow.repos.tasks.get(task.id)) ?? task), ...(encolado === undefined ? {} : { encolado }) });
    },
  );

  server.registerTool(
    'encolar_tarea',
    {
      title: 'Encolar tarea',
      description: 'Pasa una tarea a la cola (si está en Backlog, primero a Lista); corre cuando le toque. Devuelve si se encoló o por qué no.',
      inputSchema: { id: z.string().min(1) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ id }) => json(await enqueue(id)),
  );

  // Cada plantilla, también como prompt MCP: el cliente la inserta en su conversación, con el detalle como pedido.
  for (const template of await uow.repos.roleTemplates.list()) {
    const title = template.titulo || template.rol;
    server.registerPrompt(
      template.rol,
      { title, description: template.descripcion === '' ? title : template.descripcion, argsSchema: { detalle: z.string().max(100_000).optional() } },
      ({ detalle }) => ({ messages: [{ role: 'user', content: { type: 'text', text: renderStandalone(template.plantilla, detalle ?? '') } }] }),
    );
  }

  return server;
}

export function registerMcp(app: FastifyInstance, deps: McpDeps): void {
  app.post('/mcp', async (request, reply) => {
    // Sin estado: un servidor y un transporte por pedido (nada queda en memoria entre clientes).
    const server = await buildMcpServer(deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    reply.hijack();
    reply.raw.on('close', () => {
      void transport.close();
      void server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(request.raw, reply.raw, request.body);
  });
  // Sin sesiones no hay stream de notificaciones (GET) ni sesión que cerrar (DELETE).
  const notAllowed = async (_request: unknown, reply: FastifyReply) =>
    reply.code(405).header('allow', 'POST').send({ jsonrpc: '2.0', error: { code: -32000, message: 'Método no permitido: este servidor MCP es sin estado (solo POST).' }, id: null });
  app.get('/mcp', notAllowed);
  app.delete('/mcp', notAllowed);
}
