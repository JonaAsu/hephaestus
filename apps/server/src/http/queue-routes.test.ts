import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createGate, createHarness, SESSION_ID, type Harness } from '../test/harness';

const PORT = 8040;
const HOST = { host: `127.0.0.1:${PORT}` };

let h: Harness;
let app: FastifyInstance;
beforeEach(async () => {
  h = await createHarness();
  app = await buildApp(h.appDeps(PORT));
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const call = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: HOST, ...(payload === undefined ? {} : { payload: payload as object }) });

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
const enqueue = async (titulo = 't') => {
  const task = (await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo, paso })).json();
  await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'lista' });
  await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'encolada' });
  return task as { id: string };
};

describe('GET/PATCH /settings', () => {
  it('devuelve valores y definiciones (la UI se arma sola a partir de las definiciones)', async () => {
    const body = (await call('GET', '/api/v1/settings')).json();
    expect(body.valores).toMatchObject({ paralelismo: 3, colaPausada: false, presupuestoDiarioMin: 0 });
    expect(body.definiciones.paralelismo).toMatchObject({ tipo: 'int', min: 1, max: 16, etiqueta: 'Runs en paralelo' });
    expect(body.definiciones.colaPausada.tipo).toBe('bool');
  });

  it('PATCH actualiza y devuelve los valores nuevos', async () => {
    const response = await call('PATCH', '/api/v1/settings', { paralelismo: 5, retencionDias: 60 });
    expect(response.statusCode).toBe(200);
    expect(response.json().valores).toMatchObject({ paralelismo: 5, retencionDias: 60 });
    expect((await call('GET', '/api/v1/settings')).json().valores.paralelismo).toBe(5);
  });

  it.each([
    [{ paralelismo: 0 }, /entre 1 y 16/],
    [{ paralelismo: 'tres' }, /entero/],
    [{ colaPausada: 'sí' }, /verdadero o falso/],
    [{ nope: 1 }, /desconocido/],
  ])('rechaza %j con 400 y un mensaje claro', async (patch, message) => {
    const response = await call('PATCH', '/api/v1/settings', patch);
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(message);
  });

  it('un cuerpo que no es un objeto da 400', async () => {
    expect((await call('PATCH', '/api/v1/settings', [1, 2])).statusCode).toBe(400);
  });
});

describe('cola: /queue, /queue/pause, /queue/resume', () => {
  it('muestra una tarea encolada esperando y las razones', async () => {
    h.adapter.script = async function* ({ cancelled }) {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: await cancelled };
    };
    await call('POST', '/api/v1/queue/pause');
    await enqueue('esperando');

    const queue = (await call('GET', '/api/v1/queue')).json();
    expect(queue).toMatchObject({ pausada: true, motivoPausa: 'manual', paralelismo: 3, activos: [] });
    expect(queue.esperando).toMatchObject([{ titulo: 'esperando', posicion: 1, razon: 'pausada', proyecto: { nombre: 'proyecto' } }]);
  });

  it('pause y resume cambian el ajuste y devuelven el estado', async () => {
    expect((await call('POST', '/api/v1/queue/pause')).json().pausada).toBe(true);
    expect((await call('GET', '/api/v1/settings')).json().valores.colaPausada).toBe(true);
    expect((await call('POST', '/api/v1/queue/resume')).json().pausada).toBe(false);
    expect((await call('GET', '/api/v1/settings')).json().valores.colaPausada).toBe(false);
  });

  it('pausar y reanudar es idempotente', async () => {
    await call('POST', '/api/v1/queue/pause');
    await call('POST', '/api/v1/queue/pause');
    expect((await call('POST', '/api/v1/queue/resume')).json().pausada).toBe(false);
    expect((await call('POST', '/api/v1/queue/resume')).json().pausada).toBe(false);
  });

  it('con el worker en marcha, reanudar arranca lo encolado sin ninguna otra acción', async () => {
    h.worker.start();
    await call('POST', '/api/v1/queue/pause');
    const task = await enqueue('automática');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect((await call('GET', `/api/v1/tasks/${task.id}`)).json().estado).toBe('encolada');

    await call('POST', '/api/v1/queue/resume');
    const deadline = Date.now() + 3000;
    while ((await call('GET', `/api/v1/tasks/${task.id}`)).json().estado !== 'hecha') {
      if (Date.now() > deadline) throw new Error('no arrancó tras reanudar');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  });

  it('muestra el run activo con su proyecto', async () => {
    const gate = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    await enqueue('corriendo');
    await h.worker.tick();
    const queue = (await call('GET', '/api/v1/queue')).json();
    expect(queue.activos).toMatchObject([{ titulo: 'corriendo', proyecto: { nombre: 'proyecto' }, agentId: 'fake' }]);
    gate.open();
    await h.runtime.executor.drain();
  });
});

describe('POST /tasks/:id/fork', () => {
  it('activa y desactiva el fork del paso (204)', async () => {
    const task = await enqueue();
    expect((await call('POST', `/api/v1/tasks/${task.id}/fork`, { fork: true })).statusCode).toBe(204);
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.fork).toBe(true);
    expect((await call('POST', `/api/v1/tasks/${task.id}/fork`, { fork: false })).statusCode).toBe(204);
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.fork).toBe(false);
  });

  it('errores: tarea inexistente 404, cuerpo inválido 400, sin paso 400, ejecutando 409', async () => {
    expect((await call('POST', '/api/v1/tasks/nada/fork', { fork: true })).statusCode).toBe(404);
    const task = await enqueue();
    expect((await call('POST', `/api/v1/tasks/${task.id}/fork`, { fork: 'si' })).statusCode).toBe(400);

    const sinPaso = (await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'sin paso' })).json();
    expect((await call('POST', `/api/v1/tasks/${sinPaso.id}/fork`, { fork: true })).statusCode).toBe(400);

    const gate = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    await h.worker.tick();
    expect((await call('POST', `/api/v1/tasks/${task.id}/fork`, { fork: true })).statusCode).toBe(409);
    gate.open();
    await h.runtime.executor.drain();
  });

  it('el board expone el flag fork del paso', async () => {
    const task = await enqueue();
    await call('POST', `/api/v1/tasks/${task.id}/fork`, { fork: true });
    expect((await call('GET', '/api/v1/board')).json()[0].paso.fork).toBe(true);
  });
});

describe('sesiones: marca de "ocupada"', () => {
  beforeEach(() => {
    h.adapter.sessions = [
      { sessionRef: 'libre', cwd: '/g', titulo: 'Libre', ultimaActividad: 3 },
      { sessionRef: 'terminal', cwd: '/g', titulo: 'En terminal', ultimaActividad: 2 },
    ];
  });

  it('marca las sesiones abiertas en otro proceso con el detalle', async () => {
    h.adapter.busy = new Map([['terminal', 'abierta en claude-vscode (pid 7, idle)']]);
    const sessions = (await call('GET', '/api/v1/sessions?agentId=fake')).json();
    expect(sessions.find((s: { sessionRef: string }) => s.sessionRef === 'libre').ocupada).toBeUndefined();
    expect(sessions.find((s: { sessionRef: string }) => s.sessionRef === 'terminal').ocupada).toEqual({ detalle: 'abierta en claude-vscode (pid 7, idle)' });
  });

  it('marca la sesión que el dashboard mismo está usando', async () => {
    const gate = createGate();
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'libre', cwd: '/g' });
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: 'libre', modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    await enqueue('usa la sesión');
    await h.worker.tick();
    const sessions = (await call('GET', '/api/v1/sessions?agentId=fake')).json();
    expect(sessions.find((s: { sessionRef: string }) => s.sessionRef === 'libre').ocupada.detalle).toMatch(/ejecutando «usa la sesión» desde el dashboard/);
    gate.open();
    await h.runtime.executor.drain();
  });

  it('si no se puede saber qué sesiones están abiertas, se listan igual sin marca', async () => {
    h.adapter.busySessions = () => Promise.reject(new Error('boom'));
    const sessions = (await call('GET', '/api/v1/sessions?agentId=fake')).json();
    expect(sessions).toHaveLength(2);
    expect(sessions.every((s: { ocupada?: unknown }) => s.ocupada === undefined)).toBe(true);
  });
});
