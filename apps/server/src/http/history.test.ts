import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, SESSION_ID, type Harness } from '../test/harness';
import type { Facturacion } from '@aisd/core';
import { HistoryService, localDay } from '../services/history-service';
import { buildApp } from './app';

let h: Harness;
let app: FastifyInstance;
const HOST = { host: '127.0.0.1:8040' };

beforeEach(async () => {
  h = await createHarness({ processEnv: { PATH: '/usr/bin', CLAVE_HORNO: 'sk-horno-secreta-123' }, secrets: () => ['sk-horno-secreta-123'] });
  app = await buildApp(h.appDeps(8040));
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const get = (url: string) => app.inject({ method: 'GET', url, headers: HOST });
const dispatch = async (prompt: string) => {
  const res = await app.inject({ method: 'POST', url: '/api/v1/dispatch', headers: HOST, payload: { projectId: h.projectId, agentId: 'fake', prompt, modelo: 'fake' } });
  await h.service.drain();
  return res.json() as { taskId: string; runId: string };
};

describe('historial de un proyecto', () => {
  it('guarda el prompt EXACTO y la respuesta final de cada run, y los devuelve del más nuevo al más viejo', async () => {
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'fin', ok: true, resumen: 'El horno anda bien.' };
    };
    const first = await dispatch('Revisá el horno');
    h.db.clock.advance(1_000);
    const second = await dispatch('Medí el gas');

    const page = (await get(`/api/v1/projects/${h.projectId}/historial`)).json();
    expect(page.total).toBe(2);
    expect(page.proyecto).toMatchObject({ id: h.projectId, nombre: 'proyecto' });
    expect(page.items.map((i: { run: { id: string } }) => i.run.id)).toEqual([second.runId, first.runId]);
    expect(page.items[1]).toMatchObject({
      prompt: 'Revisá el horno',
      promptExacto: true,
      respuesta: 'El horno anda bien.',
      tarea: { id: first.taskId, archivada: false, pedirSugerencias: false },
      run: { estado: 'ok', agentId: 'fake', compactada: false },
    });
    expect((await h.uow.repos.runs.get(first.runId))?.prompt).toBe('Revisá el horno'); // queda en la base
  });

  it('el prompt guardado va redactado: un secreto conocido no se persiste', async () => {
    const { runId } = await dispatch('Usá la clave sk-horno-secreta-123 para entrar');
    const stored = (await h.uow.repos.runs.get(runId))?.prompt ?? '';
    expect(stored).not.toContain('sk-horno-secreta-123');
    expect(stored).toContain('Usá la clave');
  });

  it('si el agente no informa la respuesta en su fin, se guarda su último mensaje completo', async () => {
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'texto', texto: 'pensando…', parcial: true };
      yield { tipo: 'texto', texto: 'Primera idea', parcial: false };
      yield { tipo: 'texto', texto: 'Conclusión: cambiar la junta.', parcial: false };
      yield { tipo: 'fin', ok: true };
    };
    const { runId } = await dispatch('¿Qué le pasa al horno?');
    expect((await h.uow.repos.runs.get(runId))?.resumen).toBe('Conclusión: cambiar la junta.');
  });

  it('un run anterior a 1.16 (sin prompt guardado) muestra el pedido de la tarea, marcado como no exacto', async () => {
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Vieja', descripcion: 'Arreglá la puerta' });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    await h.uow.repos.runs.finish(run.id, 'ok', { resumen: 'Hecho' });
    const [item] = (await get(`/api/v1/projects/${h.projectId}/historial`)).json().items;
    expect(item).toMatchObject({ prompt: 'Arreglá la puerta', promptExacto: false, respuesta: 'Hecho', tarea: { titulo: 'Vieja' } });
  });

  it('pagina, filtra por texto e incluye las tareas archivadas; un proyecto inexistente da 404', async () => {
    for (const prompt of ['uno', 'dos', 'tres horno']) {
      await dispatch(prompt);
      h.db.clock.advance(10);
    }
    const page = (await get(`/api/v1/projects/${h.projectId}/historial?limit=2&offset=0`)).json();
    expect(page.total).toBe(3);
    expect(page.items).toHaveLength(2);
    expect((await get(`/api/v1/projects/${h.projectId}/historial?texto=horno`)).json().items.map((i: { prompt: string }) => i.prompt)).toEqual(['tres horno']);

    const archived = (await h.uow.repos.tasks.list())[0]!;
    await h.uow.repos.tasks.setArchived(archived.id, true);
    expect((await get(`/api/v1/projects/${h.projectId}/historial`)).json().total).toBe(3); // el historial no pierde lo archivado

    expect((await get('/api/v1/projects/no-existe/historial')).statusCode).toBe(404);
    expect((await get(`/api/v1/projects/${h.projectId}/historial?limit=500`)).statusCode).toBe(400);
  });

  it('GET /projects/actividad: última ejecución y cantidad por proyecto', async () => {
    const { runId } = await dispatch('uno');
    await dispatch('dos');
    const rows = (await get('/api/v1/projects/actividad')).json();
    expect(rows).toEqual([{ projectId: h.projectId, ultimaAt: expect.any(Number), runs: 2 }]);
    expect(rows[0].ultimaAt).toBeGreaterThanOrEqual((await h.uow.repos.runs.get(runId))!.startedAt);
  });
});

const DIA = 24 * 60 * 60 * 1000;

/** Un run cargado directo en la base (sin pasar por el agente), con estado y consumo controlados. */
async function seedRun(
  taskId: string,
  agentId: string,
  estado: 'ok' | 'fallo' | 'cancelado' | null,
  { facturacion, ...data }: { costoUsd?: number; tokensIn?: number; tokensOut?: number; tokensCacheLectura?: number; facturacion?: Facturacion } = {},
) {
  const run = await h.uow.repos.runs.create({ taskId, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k', ...(facturacion === undefined ? {} : { facturacion }) });
  if (estado !== null) await h.uow.repos.runs.finish(run.id, estado, data);
  return run;
}

/** La app con un HistoryService que ve carpetas falsas y el reloj de la base. */
async function appWith(existing: readonly string[]): Promise<FastifyInstance> {
  await app.close();
  const historyService = new HistoryService({ uow: h.uow, dirExists: (p) => existing.includes(p), now: () => h.db.clock.now() });
  app = await buildApp(h.appDeps(8040, { historyService }));
  return app;
}

describe('historial con filtros', () => {
  it('filtra por estado, agente y rango del inicio; el total respeta los filtros; valores inválidos son 400', async () => {
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Horno', descripcion: '' });
    const r1 = await seedRun(task.id, 'fake', 'ok');
    h.db.clock.advance(1_000);
    const r2 = await seedRun(task.id, 'otro', 'fallo');
    h.db.clock.advance(1_000);
    const r3 = await seedRun(task.id, 'fake', 'fallo');
    const ids = async (qs: string) => {
      const page = (await get(`/api/v1/projects/${h.projectId}/historial?${qs}`)).json();
      return { total: page.total as number, ids: page.items.map((i: { run: { id: string } }) => i.run.id) as string[] };
    };
    expect(await ids('estado=fallo')).toEqual({ total: 2, ids: [r3.id, r2.id] });
    expect(await ids('agentId=fake')).toEqual({ total: 2, ids: [r3.id, r1.id] });
    expect(await ids('estado=fallo&agentId=fake')).toEqual({ total: 1, ids: [r3.id] });
    const otra = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Despensa', descripcion: '' });
    const ajeno = await seedRun(otra.id, 'fake', 'ok');
    expect(await ids(`taskId=${otra.id}`)).toEqual({ total: 1, ids: [ajeno.id] });
    expect((await ids(`taskId=${task.id}`)).total).toBe(3);
    expect(await ids(`desde=${r2.startedAt}&hasta=${r3.startedAt}`)).toEqual({ total: 1, ids: [r2.id] });
    expect(await ids(`hasta=${r2.startedAt}&limit=1`)).toEqual({ total: 1, ids: [r1.id] });
    expect((await get(`/api/v1/projects/${h.projectId}/historial?estado=raro`)).statusCode).toBe(400);
    expect((await get(`/api/v1/projects/${h.projectId}/historial?desde=ayer`)).statusCode).toBe(400);
  });
});

describe('GET /projects/:id/resumen', () => {
  it('tareas por estado (sin archivadas), runs de siempre, últimos 30 días, último run y alertas', async () => {
    await appWith([]); // la carpeta del componente "api" no existe
    const t1 = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Horno', descripcion: '' });
    const t2 = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Despensa', descripcion: '' });
    await h.uow.repos.tasks.transition(t2.id, 'lista');
    const vieja = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Vieja', descripcion: '' });
    await h.uow.repos.tasks.setArchived(vieja.id, true);

    await seedRun(vieja.id, 'fake', 'ok', { costoUsd: 1, tokensIn: 100, tokensOut: 100 }); // fuera de la ventana de 30 días
    h.db.clock.advance(31 * DIA);
    await seedRun(t1.id, 'fake', 'fallo', { tokensIn: 5 });
    await seedRun(t1.id, 'fake', 'cancelado');
    h.db.clock.advance(1_000);
    const corriendo = await seedRun(t2.id, 'otro', null);

    const res = await get(`/api/v1/projects/${h.projectId}/resumen`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      projectId: h.projectId,
      tareas: { backlog: 1, lista: 1, encolada: 0, ejecutando: 0, revision: 0, hecha: 0, fallida: 0 },
      archivadas: 1,
      runs: { total: 4, ok: 1, fallidos: 2, corriendo: 1 },
      ultimos30: { runs: 3, costoUsd: null, equivalenteUsd: null, tokensIn: 5, tokensCache: 0, tokensOut: 0 }, // nadie informó costo en la ventana
      ultimoRun: { id: corriendo.id, estado: 'corriendo', startedAt: corriendo.startedAt, agentId: 'otro', tareaTitulo: 'Despensa' },
      alertas: [{ tipo: 'cwdInexistente', detalle: expect.stringContaining('/tmp/proyecto-fake') }],
    });

    await h.uow.repos.runs.finish(corriendo.id, 'ok', { costoUsd: 0.25 });
    expect((await get(`/api/v1/projects/${h.projectId}/resumen`)).json().ultimos30.costoUsd).toBe(0.25);
  });

  it('un proyecto sin componentes ni runs avisa que no tiene dónde trabajar; inexistente = 404', async () => {
    await appWith(['/tmp/proyecto-fake']);
    expect((await get(`/api/v1/projects/${h.projectId}/resumen`)).json().alertas).toEqual([]);
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'vacío' });
    const body = (await get(`/api/v1/projects/${bare.id}/resumen`)).json();
    expect(body).toMatchObject({ runs: { total: 0, ok: 0, fallidos: 0, corriendo: 0 }, ultimos30: { runs: 0, costoUsd: null }, ultimoRun: null, archivadas: 0 });
    expect(body.alertas.map((a: { tipo: string }) => a.tipo)).toEqual(['sinComponentes']);
    expect((await get('/api/v1/projects/no-existe/resumen')).statusCode).toBe(404);
  });
});

describe('GET /projects/:id/sesiones', () => {
  it('lista los vínculos del proyecto: activos primero, después el más nuevo; inexistente = 404', async () => {
    const viejo = await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 's-1', cwd: '/x', titulo: 'Horno' });
    h.db.clock.advance(10);
    const otro = await h.uow.repos.bindings.bind({ agentId: 'otro', projectId: h.projectId, sessionRef: 's-2', cwd: '/y' });
    h.db.clock.advance(10);
    const nuevo = await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 's-3', cwd: '/x' }); // desactiva s-1

    const rows = (await get(`/api/v1/projects/${h.projectId}/sesiones`)).json();
    expect(rows.map((r: { id: string; activo: boolean }) => [r.id, r.activo])).toEqual([[nuevo.id, true], [otro.id, true], [viejo.id, false]]);
    expect(rows[2]).toEqual({ id: viejo.id, agentId: 'fake', sessionRef: 's-1', cwd: '/x', titulo: 'Horno', activo: false, updatedAt: expect.any(Number) });
    expect(Object.keys(rows[0]).sort()).toEqual(['activo', 'agentId', 'cwd', 'id', 'sessionRef', 'titulo', 'updatedAt']);
    expect((await get('/api/v1/projects/no-existe/sesiones')).statusCode).toBe(404);
  });
});

describe('GET /projects/:id/consumo', () => {
  it('por día (todos los días del rango, también los vacíos) y por agente (de más runs a menos)', async () => {
    await appWith([]);
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Horno', descripcion: '' });
    const inicio = h.db.clock.now();
    const a = await seedRun(task.id, 'fake', 'ok', { costoUsd: 0.5, tokensIn: 10, tokensOut: 20 });
    h.db.clock.advance(2 * DIA);
    await seedRun(task.id, 'otro', 'fallo', { tokensIn: 1 });
    // Con suscripción: su costo es el equivalente en precio de API, no se suma a lo pagado.
    await seedRun(task.id, 'otro', 'ok', { tokensOut: 2, costoUsd: 0.3, tokensIn: 40, tokensCacheLectura: 30, facturacion: 'suscripcion' });
    // otro proyecto: no cuenta
    const domain = (await h.uow.repos.domains.list())[0]!;
    const ajeno = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'ajeno' });
    const tAjena = await h.uow.repos.tasks.create({ projectId: ajeno.id, titulo: 'x', descripcion: '' });
    await seedRun(tAjena.id, 'fake', 'ok', { costoUsd: 9 });

    const desde = inicio;
    const hasta = inicio + 3 * DIA;
    const body = (await get(`/api/v1/projects/${h.projectId}/consumo?desde=${desde}&hasta=${hasta}`)).json();
    expect(body.desde).toBe(desde);
    expect(body.hasta).toBe(hasta);
    const dias = body.porDia.map((d: { dia: string }) => d.dia);
    expect(dias[0]).toBe(localDay(desde));
    expect(dias.at(-1)).toBe(localDay(hasta - 1));
    expect(new Set(dias).size).toBe(dias.length);
    expect(body.porDia.find((d: { dia: string }) => d.dia === localDay(a.startedAt))).toEqual({ dia: localDay(a.startedAt), runs: 1, ok: 1, costoUsd: 0.5, equivalenteUsd: null, tokensIn: 10, tokensCache: 0, tokensOut: 20 });
    expect(body.porDia.find((d: { dia: string }) => d.dia === localDay(a.startedAt + DIA))).toEqual({ dia: localDay(a.startedAt + DIA), runs: 0, ok: 0, costoUsd: null, equivalenteUsd: null, tokensIn: 0, tokensCache: 0, tokensOut: 0 });
    expect(body.porAgente).toEqual([
      { agentId: 'otro', runs: 2, ok: 1, costoUsd: null, equivalenteUsd: 0.3, tokensIn: 41, tokensCache: 30, tokensOut: 2, duracionMs: 0 },
      { agentId: 'fake', runs: 1, ok: 1, costoUsd: 0.5, equivalenteUsd: null, tokensIn: 10, tokensCache: 0, tokensOut: 20, duracionMs: 0 },
    ]);
  });

  it('sin rango toma los últimos 30 días hasta ahora; rangos inválidos o de más de un año son 400; inexistente = 404', async () => {
    await appWith([]);
    const now = h.db.clock.now();
    const body = (await get(`/api/v1/projects/${h.projectId}/consumo`)).json();
    expect(body).toMatchObject({ desde: now - 30 * DIA, hasta: now, porAgente: [] });
    expect(body.porDia[0].dia).toBe(localDay(now - 30 * DIA));
    expect(body.porDia.at(-1).dia).toBe(localDay(now - 1));
    expect((await get(`/api/v1/projects/${h.projectId}/consumo?desde=${now}&hasta=${now - 1}`)).statusCode).toBe(400);
    expect((await get(`/api/v1/projects/${h.projectId}/consumo?desde=${now - 400 * DIA}&hasta=${now}`)).statusCode).toBe(400);
    expect((await get('/api/v1/projects/no-existe/consumo')).statusCode).toBe(404);
  });
});

describe('PATCH /projects/:id con domainId (mover de dominio)', () => {
  it('mueve el proyecto; destino inexistente = 404, homónimo en el destino = 409', async () => {
    const patch = (payload: Record<string, unknown>) => app.inject({ method: 'PATCH', url: `/api/v1/projects/${h.projectId}`, headers: HOST, payload });
    const destino = await h.uow.repos.domains.create({ nombre: 'Despensa', color: '#00ff00' });
    const res = await patch({ domainId: destino.id });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: h.projectId, domainId: destino.id });
    expect((await patch({ domainId: 'nada' })).statusCode).toBe(404);
    const otro = await h.uow.repos.domains.create({ nombre: 'Taller', color: '#0000ff' });
    await h.uow.repos.projects.create({ domainId: otro.id, nombre: 'proyecto' });
    expect((await patch({ domainId: otro.id })).statusCode).toBe(409);
    expect((await patch({ domainId: '' })).statusCode).toBe(400);
  });
});
