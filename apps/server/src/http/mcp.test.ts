import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/harness';
import { buildApp } from './app';

let h: Harness;
let app: FastifyInstance;
let base: string;
let client: Client;

const freePort = () =>
  new Promise<number>((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => done(port));
    });
  });

beforeEach(async () => {
  h = await createHarness();
  const port = await freePort();
  app = await buildApp(h.appDeps(port));
  await app.listen({ port, host: '127.0.0.1' });
  base = `http://127.0.0.1:${port}`;
  client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
});
afterEach(async () => {
  await client.close();
  await app.close();
  await h.close();
});

type ToolResult = { isError?: boolean; content: Array<{ type: string; text?: string }> };
const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as ToolResult;
const parsed = (result: ToolResult): unknown => JSON.parse(result.content[0]?.text ?? 'null');

describe('MCP del tablero', () => {
  it('expone solo consultar, crear y encolar: nada destructivo ni de configuración', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['crear_tarea', 'encolar_tarea', 'estado_cola', 'historial_proyecto', 'listar_agentes', 'listar_prompts', 'listar_proyectos', 'listar_tareas', 'ver_ejecucion', 'ver_tarea']);
    for (const t of tools.filter((t) => t.name.startsWith('listar_') || t.name.startsWith('ver_') || t.name === 'estado_cola' || t.name === 'historial_proyecto')) expect(t.annotations?.readOnlyHint, t.name).toBe(true);
  });

  it('lista proyectos y agentes sin rutas ni claves', async () => {
    const projects = parsed(await call('listar_proyectos')) as Array<{ id: string; nombre: string }>;
    expect(projects.map((p) => p.id)).toEqual([h.projectId]);
    expect(JSON.stringify(projects)).not.toContain('/tmp/');
    const agents = parsed(await call('listar_agentes')) as Array<Record<string, unknown>>;
    expect(agents[0]).toMatchObject({ id: 'fake' });
    expect(Object.keys(agents[0] ?? {})).not.toContain('clave');
  });

  it('crea y encola una tarea igual que la UI, y se la puede consultar', async () => {
    const created = parsed(await call('crear_tarea', { proyectoId: h.projectId, titulo: 'Desde MCP', descripcion: 'hacer algo', agenteId: 'fake', encolar: true })) as {
      tarea: { id: string; estado: string };
      encolado: { ok: boolean };
    };
    expect(created.tarea.estado).toBe('encolada');
    const task = await h.uow.repos.tasks.get(created.tarea.id);
    expect(task).toMatchObject({ titulo: 'Desde MCP', estado: 'encolada' });
    const [step] = await h.uow.repos.steps.listByTask(created.tarea.id);
    expect(step).toMatchObject({ agentId: 'fake', modelo: 'fake', rol: 'directo' }); // el agente no tiene rol por defecto: sin plantilla

    const detail = parsed(await call('ver_tarea', { id: created.tarea.id })) as { descripcion: string; pasos: unknown[] };
    expect(detail.descripcion).toBe('hacer algo');
    expect(detail.pasos).toHaveLength(1);
    const list = parsed(await call('listar_tareas', { estado: 'encolada' })) as Array<{ id: string }>;
    expect(list.map((t) => t.id)).toEqual([created.tarea.id]);
  });

  it('valida igual que la API: un modelo que parece una opción del CLI se rechaza', async () => {
    const result = await call('crear_tarea', { proyectoId: h.projectId, titulo: 'x', descripcion: '', agenteId: 'fake', modelo: '--yolo' });
    expect(result.isError).toBe(true);
    expect(await h.uow.repos.tasks.list()).toEqual([]);
  });

  it('errores claros para lo que no existe', async () => {
    expect((await call('ver_tarea', { id: 'no-existe' })).isError).toBe(true);
    expect((await call('crear_tarea', { proyectoId: h.projectId, titulo: 'x', descripcion: '', agenteId: 'otro' })).isError).toBe(true);
  });

  it('GET y DELETE responden 405 (sin estado); un Origin ajeno, 403', async () => {
    expect((await fetch(`${base}/mcp`)).status).toBe(405);
    expect((await fetch(`${base}/mcp`, { method: 'DELETE' })).status).toBe(405);
    const evil = await fetch(`${base}/mcp`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
    expect(evil.status).toBe(403);
  });
});

describe('MCP: encolar', () => {
  it('una tarea en Backlog pasa por Lista; una ya hecha no se encola y lo dice', async () => {
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'b', descripcion: '', paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake' } });
    expect(parsed(await call('encolar_tarea', { id: task.id }))).toEqual({ id: task.id, ok: true });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('encolada');
    expect(parsed(await call('encolar_tarea', { id: task.id }))).toMatchObject({ id: task.id, ok: false });
  });
});

describe('MCP: plantillas', () => {
  const horno = { rol: 'horno', titulo: 'Revisar el horno', descripcion: 'Chequeo del horno', plantilla: 'Revisá el horno con cuidado.' };

  it('crear_tarea con `prompt` usa esa plantilla en el paso (la descripción queda la propia)', async () => {
    await h.uow.repos.roleTemplates.upsert(horno);
    expect(parsed(await call('listar_prompts'))).toEqual(expect.arrayContaining([{ nombre: 'horno', titulo: 'Revisar el horno', descripcion: 'Chequeo del horno', conVariables: false }]));
    const created = parsed(await call('crear_tarea', { proyectoId: h.projectId, titulo: 'Horno', descripcion: 'el de la cocina', prompt: 'horno', agenteId: 'fake' })) as { tarea: { id: string } };
    expect((await h.uow.repos.tasks.get(created.tarea.id))?.descripcion).toBe('el de la cocina');
    expect((await h.uow.repos.steps.listByTask(created.tarea.id))[0]?.rol).toBe('horno');
    expect((await call('crear_tarea', { proyectoId: h.projectId, titulo: 'x', descripcion: '', prompt: 'no-existe', agenteId: 'fake' })).isError).toBe(true);
    expect((await call('crear_tarea', { proyectoId: h.projectId, titulo: 'x', descripcion: '', prompt: 'horno', rol: 'otro', agenteId: 'fake' })).isError).toBe(true);
  });

  it('cada plantilla se publica también como prompt MCP, con el detalle como pedido', async () => {
    await h.uow.repos.roleTemplates.upsert(horno);
    await h.uow.repos.roleTemplates.upsert({ rol: 'tostar', titulo: '', descripcion: '', plantilla: 'Tostá: {{descripcion}}\n\n{{handoff}}' });
    // El servidor se arma por pedido: la plantilla recién guardada ya aparece sin reconectar.
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(expect.arrayContaining(['horno', 'tostar']));
    const fixed = await client.getPrompt({ name: 'horno', arguments: { detalle: 'el de la cocina' } });
    expect(fixed.messages[0]?.content).toEqual({ type: 'text', text: 'Revisá el horno con cuidado.\n\nel de la cocina' });
    const withVars = await client.getPrompt({ name: 'tostar', arguments: { detalle: 'el pan' } });
    expect(withVars.messages[0]?.content).toEqual({ type: 'text', text: 'Tostá: el pan' });
  });
});

describe('MCP: historial', () => {
  it('historial_proyecto devuelve prompt y respuesta de las ejecuciones, la más nueva primero', async () => {
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Horno', descripcion: '' });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k', prompt: 'Revisá el horno' });
    await h.uow.repos.runs.finish(run.id, 'ok', { resumen: 'Anda bien' });
    const result = parsed(await call('historial_proyecto', { proyectoId: h.projectId })) as { total: number; ejecuciones: Array<Record<string, unknown>> };
    expect(result.total).toBe(1);
    expect(result.ejecuciones[0]).toMatchObject({ runId: run.id, tarea: 'Horno', prompt: 'Revisá el horno', respuesta: 'Anda bien', estado: 'ok' });
  });
});
