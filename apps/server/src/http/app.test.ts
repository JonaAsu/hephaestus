import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createGate, createHarness, SESSION_ID, type Harness } from '../test/harness';
import { makeRepo } from '../test/git-repo';

const PORT = 8040;
const HOST = { host: `127.0.0.1:${PORT}` };

let h: Harness;
let app: FastifyInstance;

beforeEach(async () => {
  h = await createHarness();
  app = await buildApp(h.appDeps(PORT, { extraOrigins: ['http://localhost:5173'] }));
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const get = (url: string, headers: Record<string, string> = HOST) => app.inject({ method: 'GET', url, headers });
const post = (url: string, payload?: unknown, headers: Record<string, string> = HOST) =>
  app.inject({ method: 'POST', url, headers, ...(payload === undefined ? {} : { payload: payload as object }) });

describe('guarda de Host/Origin', () => {
  it('rechaza con 403 un Host ajeno (DNS rebinding) en cualquier ruta', async () => {
    for (const url of ['/api/v1/health', '/api/v1/projects']) {
      const response = await get(url, { host: 'evil.com:8040' });
      expect(response.statusCode).toBe(403);
    }
  });

  it('rechaza con 403 un POST con Origin ajeno (CSRF) y NO ejecuta nada', async () => {
    const response = await post(
      '/api/v1/dispatch',
      { projectId: h.projectId, agentId: 'fake', prompt: 'borrá todo', modelo: 'fake' },
      { ...HOST, origin: 'https://evil.com' },
    );
    expect(response.statusCode).toBe(403);
    expect(h.adapter.requests).toHaveLength(0);
    expect(await h.uow.repos.tasks.list()).toHaveLength(0);
  });

  it('acepta el origen del dev server configurado y el propio', async () => {
    expect((await get('/api/v1/health', { ...HOST, origin: 'http://localhost:5173' })).statusCode).toBe(200);
    expect((await get('/api/v1/health', { ...HOST, origin: `http://127.0.0.1:${PORT}` })).statusCode).toBe(200);
  });
});

describe('endpoints de lectura', () => {
  it('health informa versión, esquema y runs activos', async () => {
    const body = (await get('/api/v1/health')).json();
    expect(body).toMatchObject({ ok: true, version: 'test', runsActivos: 0 });
    expect(body.schemaVersion).toMatch(/^\d+$/);
  });

  it('agents expone la configuración y las capacidades reales del adaptador', async () => {
    const [agent] = (await get('/api/v1/agents')).json();
    expect(agent).toMatchObject({ id: 'fake', esfuerzos: ['low', 'high'], capacidades: { resume: 'confirmado' } });
  });

  it('probe y sessions delegan en el adaptador; agente desconocido = 404', async () => {
    expect((await post('/api/v1/agents/fake/probe')).json()).toMatchObject({ id: 'fake', estado: { saludable: true, version: 'fake' } });
    h.adapter.sessions = [{ sessionRef: 's1', cwd: '/x', ultimaActividad: 1 }];
    expect((await get('/api/v1/sessions?agentId=fake')).json()).toHaveLength(1);
    expect((await post('/api/v1/agents/nada/probe')).statusCode).toBe(404);
    expect((await get('/api/v1/sessions?agentId=nada')).statusCode).toBe(404);
    expect((await get('/api/v1/sessions')).statusCode).toBe(400); // falta agentId
  });

  it('sessions informa el contexto medido por el último run del dashboard en cada sesión', async () => {
    h.adapter.sessions = [{ sessionRef: 's1', cwd: '/x', ultimaActividad: 2 }, { sessionRef: 's2', cwd: '/x', ultimaActividad: 1 }];
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Horno', descripcion: '' });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'fake', claveSerializacion: 'k' });
    await h.uow.repos.runs.setSessionRef(run.id, 's1');
    await h.uow.repos.runs.finish(run.id, 'ok', { contextoTokens: 180_000 });
    const sessions = (await get('/api/v1/sessions?agentId=fake')).json();
    expect(sessions[0]).toMatchObject({ sessionRef: 's1', contextoTokens: 180_000 });
    expect(sessions[1]).not.toHaveProperty('contextoTokens');
  });

  it('memoria de una sesión: null hasta guardarla; guardar lee todo, 400 si no hay nada, y la lista marca cuándo', async () => {
    await h.settings.update({ memoriaResumen: false });
    h.adapter.sessions = [{ sessionRef: 's1', cwd: '/x', ultimaActividad: 2 }];
    expect((await get('/api/v1/sessions/fake/s1/memoria')).json()).toEqual({ memoria: null });
    expect((await post('/api/v1/sessions/fake/s1/memoria')).statusCode).toBe(400);

    h.adapter.transcripts.set('s1', [{ rol: 'persona', texto: 'arreglá el horno' }]);
    const saved = await post('/api/v1/sessions/fake/s1/memoria');
    expect(saved.statusCode).toBe(200);
    expect(saved.json().memoria).toMatchObject({ sessionRef: 's1', resumen: null, mensajesLeidos: 1 });
    expect((await get('/api/v1/sessions/fake/s1/memoria')).json().memoria.bitacora).toContain('- arreglá el horno');
    expect((await get('/api/v1/sessions?agentId=fake')).json()[0].memoriaAt).toBe(saved.json().memoria.actualizadaAt);
  });

  it('mapa del proyecto: estado por componente y regenerar (los que no se pueden escanear vuelven como error)', async () => {
    const repo = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
    const real = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'real', tipo: 'otro', cwd: repo.dir });
    const before = (await get(`/api/v1/projects/${h.projectId}/mapa`)).json().componentes;
    expect(before).toHaveLength(2);
    expect(before.every((c: { map: unknown; vigente: boolean }) => c.map === null && !c.vigente)).toBe(true);

    const result = (await post(`/api/v1/projects/${h.projectId}/mapa`, {})).json();
    expect(result.maps.map((m: { componentId: string }) => m.componentId)).toEqual([real.id]);
    expect(result.errores).toHaveLength(1); // /tmp/proyecto-fake no es un repo

    const after = (await get(`/api/v1/projects/${h.projectId}/mapa`)).json().componentes.find((c: { componentId: string }) => c.componentId === real.id);
    expect(after).toMatchObject({ vigente: true, map: { archivos: 1 } });
    expect((await post(`/api/v1/projects/${h.projectId}/mapa`, { componentId: 'nada' })).statusCode).toBe(404);
    expect((await post(`/api/v1/projects/${h.projectId}/mapa`, { raro: 1 })).statusCode).toBe(400);
  });

  it('mapa del proyecto: ver el guardado de un componente (404 si no hay o no es del proyecto)', async () => {
    const repo = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
    const real = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'real', tipo: 'otro', cwd: repo.dir });
    expect((await get(`/api/v1/projects/${h.projectId}/mapa/${real.id}`)).statusCode).toBe(404);
    await post(`/api/v1/projects/${h.projectId}/mapa`, { componentId: real.id });
    const view = (await get(`/api/v1/projects/${h.projectId}/mapa/${real.id}`)).json();
    expect(view).toMatchObject({ componentId: real.id, nombre: 'real', archivos: 1 });
    expect(view.indice).toContain('# Mapa de real');
    expect(view.mapa).toContain('src/a.ts');
    expect((await get(`/api/v1/projects/${h.projectId}/mapa/nada`)).statusCode).toBe(404);
  });

  it('projects incluye dominio y componentes', async () => {
    const [project] = (await get('/api/v1/projects')).json();
    expect(project).toMatchObject({ nombre: 'proyecto', dominio: { nombre: 'Dominio' } });
    expect(project.componentes).toHaveLength(1);
  });
});

describe('POST /dispatch', () => {
  const body = () => ({ projectId: h.projectId, agentId: 'fake', prompt: 'hacé algo', modelo: 'fake' });

  it('responde 202 con ids, y el run queda consultable con sus eventos', async () => {
    const response = await post('/api/v1/dispatch', body());
    expect(response.statusCode).toBe(202);
    const { taskId, runId } = response.json();
    await h.service.drain();

    expect((await get(`/api/v1/runs/${runId}`)).json()).toMatchObject({ estado: 'ok', taskId });
    const events = (await get(`/api/v1/runs/${runId}/events`)).json();
    expect(events.map((e: { seq: number }) => e.seq)).toEqual([1, 2, 3, 4]);

    const tail = (await get(`/api/v1/runs/${runId}/events?desdeSeq=3`)).json();
    expect(tail.map((e: { tipo: string }) => e.tipo)).toEqual(['fin']);

    const task = (await get(`/api/v1/tasks/${taskId}`)).json();
    expect(task).toMatchObject({ estado: 'hecha' });
    expect(task.runs).toHaveLength(1);
  });

  it('valida el cuerpo: 400 con detalle por campo, y rechaza campos desconocidos', async () => {
    const empty = await post('/api/v1/dispatch', { ...body(), prompt: '' });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().detalles[0]).toMatchObject({ campo: 'prompt' });

    expect((await post('/api/v1/dispatch', { ...body(), extra: 1 })).statusCode).toBe(400);
    expect((await post('/api/v1/dispatch', { ...body(), budgetUsd: -1 })).statusCode).toBe(400);
    expect((await post('/api/v1/dispatch', { agentId: 'fake' })).statusCode).toBe(400);
  });

  it('errores de dominio → códigos HTTP: 404 inexistente, 400 validación, 409 conflicto', async () => {
    expect((await post('/api/v1/dispatch', { ...body(), agentId: 'nada' })).statusCode).toBe(404);
    expect((await post('/api/v1/dispatch', { ...body(), esfuerzo: 'ultra' })).statusCode).toBe(400);

    const gate = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    expect((await post('/api/v1/dispatch', body())).statusCode).toBe(202);
    const conflict = await post('/api/v1/dispatch', body());
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().message).toMatch(/run activo/);
    gate.open();
  });

  it('JSON malformado = 400 (no 500)', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/v1/dispatch', headers: { ...HOST, 'content-type': 'application/json' }, payload: '{ roto' });
    expect(response.statusCode).toBe(400);
  });

  it('un error inesperado devuelve 500 genérico sin filtrar el mensaje interno', async () => {
    h.adapter.dispatchThrows = new Error('secreto interno /Users/x/.claude');
    const response = await post('/api/v1/dispatch', { projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' });
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('secreto interno');
  });

  it('un probe que lanza queda registrado como agente no saludable, sin filtrar el mensaje interno', async () => {
    h.adapter.probe = () => Promise.reject(new Error('secreto interno /Users/x/.claude'));
    const response = await post('/api/v1/agents/fake/probe');
    expect(response.statusCode).toBe(200);
    expect(response.json().estado.saludable).toBe(false);
    expect(response.body).not.toContain('secreto interno');
  });
});

describe('pipelines y plantillas por HTTP', () => {
  const pasos = [
    { agentId: 'fake', rol: 'implementar', modelo: 'fake' },
    { agentId: 'fake', rol: 'revisar', modelo: 'fake' },
  ];
  const patch = (url: string, payload: unknown) => app.inject({ method: 'PATCH', url, headers: HOST, payload: payload as object });
  const put = (url: string, payload: unknown) => app.inject({ method: 'PUT', url, headers: HOST, payload: payload as object });

  it('crea una tarea con varios pasos, los edita y rechaza paso+pasos o más de 10', async () => {
    const created = await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'Pipeline', pasos });
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    expect((await get(`/api/v1/tasks/${id}`)).json().pasos.map((p: { rol: string }) => p.rol)).toEqual(['implementar', 'revisar']);

    expect((await patch(`/api/v1/tasks/${id}`, { pasos: [pasos[0]] })).statusCode).toBe(200);
    expect((await get(`/api/v1/tasks/${id}`)).json().pasos).toHaveLength(1);

    expect((await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'x', paso: pasos[0], pasos })).statusCode).toBe(400);
    expect((await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'x', pasos: Array.from({ length: 11 }, () => pasos[0]) })).statusCode).toBe(400);
    const bad = await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'x', pasos: [pasos[0], { ...pasos[1], agentId: 'nada' }] });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().message).toMatch(/Paso 2/);
  });

  it('tareas: usarMapa se guarda, se edita y se valida', async () => {
    const created = await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'Con mapa', usarMapa: true });
    expect(created.json().usarMapa).toBe(true);
    expect((await patch(`/api/v1/tasks/${created.json().id}`, { usarMapa: false })).json().usarMapa).toBe(false);
    expect((await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'x', usarMapa: 'sí' })).statusCode).toBe(400);
  });

  it('revisión: revisarCambios se guarda y se edita, la revisión lista los runs con cambios y pedir cambios exige Revisión', async () => {
    const created = await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'Con revisión', pasos: [pasos[0]], revisarCambios: true });
    expect(created.json().revisarCambios).toBe(true);
    const id = created.json().id;
    expect((await patch(`/api/v1/tasks/${id}`, { revisarCambios: false })).json().revisarCambios).toBe(false);
    expect((await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'x', revisarCambios: 'sí' })).statusCode).toBe(400);

    expect((await get(`/api/v1/tasks/${id}/revision`)).json()).toEqual({ runs: [] }); // sin runs (y sin artefactos en este harness)
    expect((await get('/api/v1/tasks/no-existe/revision')).statusCode).toBe(404);

    expect((await post(`/api/v1/tasks/${id}/cambios`, { comentario: 'otra cosa' })).statusCode).toBe(409); // está en backlog
    expect((await post(`/api/v1/tasks/${id}/cambios`, { comentario: 'x', extra: 1 })).statusCode).toBe(400);
    expect((await post(`/api/v1/tasks/${id}/cambios`, { comentario: 'x'.repeat(20_001) })).statusCode).toBe(400);
  });

  it('commit en rama: vista previa, validación del cuerpo y commits en el detalle de la tarea', async () => {
    const id = (await post('/api/v1/tasks', { projectId: h.projectId, titulo: 'Commit', pasos: [pasos[0]] })).json().id;
    expect((await get(`/api/v1/tasks/${id}/commit`)).json()).toEqual({ modo: '', repos: [], commits: [] });
    expect((await get('/api/v1/tasks/no-existe/commit')).statusCode).toBe(404);
    expect((await get(`/api/v1/tasks/${id}`)).json().commits).toEqual([]);
    const repo = { raiz: '/r', rama: 'x', mensaje: 'm', rutas: ['a'] };
    expect((await post(`/api/v1/tasks/${id}/commit`, { repos: [] })).statusCode).toBe(400);
    expect((await post(`/api/v1/tasks/${id}/commit`, { repos: [{ ...repo, rutas: [] }] })).statusCode).toBe(400);
    expect((await post(`/api/v1/tasks/${id}/commit`, { repos: [{ ...repo, otra: 1 }] })).statusCode).toBe(400);
    expect((await post(`/api/v1/tasks/${id}/commit`, { repos: [repo] })).statusCode).toBe(409); // apagado
  });

  it('PUT /roles/:rol crea o actualiza una plantilla (título y descripción opcionales, se conservan); valida nombre y contenido', async () => {
    const seguridad = { plantilla: 'Auditá {{titulo}}\n{{handoff}}', titulo: 'Seguridad', descripcion: 'audita' };
    expect((await put('/api/v1/roles/seguridad', seguridad)).json()).toEqual({ rol: 'seguridad', ...seguridad });
    expect((await get('/api/v1/roles')).json().find((r: { rol: string }) => r.rol === 'seguridad')).toEqual({ rol: 'seguridad', ...seguridad });
    // Sin título ni descripción (clientes viejos): se cambia solo la plantilla.
    expect((await put('/api/v1/roles/seguridad', { plantilla: 'v2' })).json()).toEqual({ rol: 'seguridad', titulo: 'Seguridad', descripcion: 'audita', plantilla: 'v2' });
    // Los nombres de los antiguos prompts guardados (pueden empezar con número) siguen valiendo.
    expect((await put('/api/v1/roles/2da-revision', { plantilla: 'x' })).statusCode).toBe(200);
    expect((await put('/api/v1/roles/Mal Nombre', { plantilla: 'x' })).statusCode).toBe(400);
    expect((await put('/api/v1/roles/directo', { plantilla: 'x' })).statusCode).toBe(400); // reservado
    expect((await put('/api/v1/roles/seguridad', { plantilla: '   ' })).statusCode).toBe(400);
    expect((await put('/api/v1/roles/seguridad', { plantilla: 'x', otro: 1 })).statusCode).toBe(400);
  });

  it('DELETE /roles/:rol borra una plantilla (404 si no existe)', async () => {
    const del = (url: string) => app.inject({ method: 'DELETE', url, headers: HOST });
    await put('/api/v1/roles/horno', { plantilla: 'Revisá el horno.' });
    expect((await del('/api/v1/roles/horno')).statusCode).toBe(204);
    expect((await del('/api/v1/roles/horno')).statusCode).toBe(404);
    expect((await get('/api/v1/roles')).json().some((r: { rol: string }) => r.rol === 'horno')).toBe(false);
    expect((await get('/api/v1/prompts')).statusCode).toBe(404); // los prompts guardados ya no son aparte
  });

  it('DELETE /roles/:rol rechaza borrar la plantilla por defecto de un agente', async () => {
    const own = await createHarness({ config: { rolDefault: 'horno' } as never });
    const ownApp = await buildApp(own.appDeps(PORT, {}));
    try {
      await own.uow.repos.roleTemplates.upsert({ rol: 'horno', titulo: '', descripcion: '', plantilla: 'x' });
      const res = await ownApp.inject({ method: 'DELETE', url: '/api/v1/roles/horno', headers: HOST });
      expect(res.statusCode).toBe(400);
      expect(res.json().message).toMatch(/por defecto de fake/);
      expect(await own.uow.repos.roleTemplates.get('horno')).not.toBeNull();
    } finally {
      await ownApp.close();
      await own.close();
    }
  });

  it('POST /prompt/vista-previa arma lo que recibe el agente sin ejecutar nada (con y sin plantilla, con mejorado)', async () => {
    const preview = async (body: Record<string, unknown>) => (await post('/api/v1/prompt/vista-previa', { titulo: 'Pan', descripcion: '¿Cuánto tarda?', projectId: h.projectId, ...body })).json();
    expect(await preview({ rol: 'directo' })).toEqual({ prompt: '¿Cuánto tarda?', conPlantilla: false, usaMejorado: false });
    const revisar = await preview({ rol: 'revisar' });
    expect(revisar.prompt).toContain('## Lo que pide la tarea\n\n¿Cuánto tarda?');
    expect(revisar.conPlantilla).toBe(true);
    expect((await preview({ rol: 'implementar', promptMejorado: 'Objetivo: medir.' })).prompt).toContain('Objetivo: medir.');
    expect((await preview({ rol: 'directo', promptMejorado: '  ' })).usaMejorado).toBe(false);
    expect(await h.uow.repos.tasks.list()).toEqual([]);
    expect((await post('/api/v1/prompt/vista-previa', { titulo: 'x' })).statusCode).toBe(400); // falta el rol
  });

  it('GET /runs/:id/changes: 404 si el run no existe; sin artefactos responde vacío', async () => {
    expect((await get('/api/v1/runs/nada/changes')).statusCode).toBe(404);
    const { runId } = (await post('/api/v1/dispatch', { projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' })).json();
    await h.service.drain();
    expect((await get(`/api/v1/runs/${runId}/changes`)).json()).toEqual({ cambios: null, diff: null, truncado: false });
  });
});

describe('POST /runs/:id/cancel', () => {
  it('cancela un run activo (202) y da 409 si ya terminó, 404 si no existe', async () => {
    h.adapter.script = async function* ({ cancelled }) {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: await cancelled };
    };
    const { runId } = (await post('/api/v1/dispatch', { projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' })).json();
    expect((await post(`/api/v1/runs/${runId}/cancel`)).statusCode).toBe(202);
    await h.service.drain();

    expect((await get(`/api/v1/runs/${runId}`)).json().estado).toBe('cancelado');
    expect((await post(`/api/v1/runs/${runId}/cancel`)).statusCode).toBe(409);
    expect((await post('/api/v1/runs/no-existe/cancel')).statusCode).toBe(404);
  });

  it('rutas de run inexistente dan 404', async () => {
    expect((await get('/api/v1/runs/no-existe')).statusCode).toBe(404);
    expect((await get('/api/v1/runs/no-existe/events')).statusCode).toBe(404);
    expect((await get('/api/v1/tasks/no-existe')).statusCode).toBe(404);
  });
});

describe('valores que irían a la línea de comandos de un CLI', () => {
  const dispatch = (over: Record<string, unknown>) => post('/api/v1/dispatch', { projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake', ...over });

  it.each([{ modelo: '--yolo' }, { modelo: '-m' }, { esfuerzo: '--sandbox' }, { sessionRef: '--resume' }, { modelo: 'a b' }, { modelo: 'x'.repeat(201) }])('POST /dispatch rechaza %j con 400', async (over) => {
    const res = await dispatch(over);
    expect(res.statusCode).toBe(400);
    expect(h.adapter.requests).toHaveLength(0); // jamás llegó al agente
  });

  it('también en los pasos de una tarea', async () => {
    const step = { agentId: 'fake', rol: 'implementar', modelo: '--yolo' };
    expect((await post('/api/v1/tasks', { projectId: h.projectId, titulo: 't', paso: step })).statusCode).toBe(400);
    expect((await post('/api/v1/tasks', { projectId: h.projectId, titulo: 't', pasos: [{ ...step, modelo: 'ok' }, step] })).statusCode).toBe(400);
  });

  it('los servicios lo rechazan aunque no lleguen por HTTP', async () => {
    await expect(h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: '--yolo' })).rejects.toThrow(/no puede empezar con "-"/);
    await expect(h.taskService.create({ projectId: h.projectId, titulo: 't', descripcion: '', paso: { agentId: 'fake', rol: 'r', modelo: 'ok', sessionRef: '-x' } })).rejects.toThrow(/no puede empezar con "-"/);
  });
});
