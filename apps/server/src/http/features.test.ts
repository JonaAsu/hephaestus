import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../test/harness';
import { buildApp } from './app';

let h: Harness;
let app: FastifyInstance;
const HOST = { host: '127.0.0.1:8040' };

beforeEach(async () => {
  h = await createHarness({ attachmentsDir: await mkdtemp(join(tmpdir(), 'aisd-http-adjuntos-')),
  });
  app = await buildApp(h.appDeps(8040));
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const call = (method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object) => app.inject({ method, url, headers: HOST, ...(payload === undefined ? {} : { payload }) });
const newTask = async (extra: object = {}) => (await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'Amasar el pan', descripcion: 'con levadura', paso: { agentId: 'fake', rol: 'directo', modelo: 'fake' }, ...extra })).json() as { id: string; aislar: boolean };

describe('rutas de las funcionalidades nuevas', () => {
  it('adjuntos: subir, listar, descargar como adjunto sin interpretar y quitar', async () => {
    const task = await newTask();
    const url = `/api/v1/tasks/${task.id}/adjuntos`;
    const subida = await call('POST', url, { nombre: 'página.html', contenido: Buffer.from('<script>alert(1)</script>').toString('base64') });
    expect(subida.statusCode).toBe(200);
    expect(subida.json()).toMatchObject([{ nombre: 'página.html', bytes: 25 }]);

    const descarga = await call('GET', `${url}/${encodeURIComponent('página.html')}`);
    expect(descarga.statusCode).toBe(200);
    expect(descarga.headers['content-type']).toBe('application/octet-stream');
    expect(descarga.headers['content-disposition']).toBe(`attachment; filename*=UTF-8''p%C3%A1gina.html`);
    expect(descarga.headers['x-content-type-options']).toBe('nosniff');
    expect(descarga.body).toBe('<script>alert(1)</script>');

    expect((await call('POST', url, { nombre: 'x.txt' })).statusCode).toBe(400);
    expect((await call('GET', `${url}/no-esta.txt`)).statusCode).toBe(404);
    expect((await call('DELETE', `${url}/${encodeURIComponent('página.html')}`)).json()).toEqual([]);
    expect((await call('GET', '/api/v1/tasks/no-existe/adjuntos')).statusCode).toBe(404);
  });

  it('la marca «aislar» se guarda al crear y al editar, y la copia arranca sin crear', async () => {
    const task = await newTask({ aislar: true });
    expect(task.aislar).toBe(true);
    expect((await call('GET', `/api/v1/tasks/${task.id}/copia`)).json()).toEqual({ aislar: true, estado: 'sin-copia', repos: [] });
    expect(((await call('PATCH', `/api/v1/tasks/${task.id}`, { aislar: false })).json() as { aislar: boolean }).aislar).toBe(false);
    expect((await call('POST', `/api/v1/tasks/${task.id}/copia/aplicar`)).statusCode).toBe(409);
  });

  it('presupuesto, deshacer, búsqueda y eficacia responden por HTTP', async () => {
    const task = await newTask();
    expect((await call('PUT', `/api/v1/projects/${h.projectId}/presupuesto`, { limiteUsd: 12.5 })).json()).toMatchObject({ limiteUsd: 12.5, gastadoUsd: 0, agotado: false });
    expect((await call('PUT', `/api/v1/projects/${h.projectId}/presupuesto`, { limiteUsd: -1 })).statusCode).toBe(400);
    expect((await call('GET', `/api/v1/projects/${h.projectId}/presupuesto`)).json()).toMatchObject({ limiteUsd: 12.5 });

    expect((await call('GET', `/api/v1/tasks/${task.id}/deshacer`)).json()).toMatchObject({ disponible: false });
    expect((await call('POST', `/api/v1/tasks/${task.id}/deshacer`)).statusCode).toBe(409);

    expect((await call('GET', '/api/v1/buscar?q=LEVADURA')).json()).toMatchObject({ q: 'LEVADURA', tareas: [{ id: task.id, extracto: 'con levadura' }] });
    expect((await call('GET', '/api/v1/buscar?q=a')).statusCode).toBe(400);
    expect((await call('GET', '/api/v1/reports/eficacia')).json()).toEqual({ desde: null, hasta: null, porModelo: [], porPlantilla: [] });
  });

  it('el respaldo de un agente se edita por HTTP y se valida', async () => {
    expect((await call('PATCH', '/api/v1/agents/fake', { respaldo: 'fake' })).statusCode).toBe(400);
    expect((await call('PATCH', '/api/v1/agents/fake', { respaldo: 'nadie' })).statusCode).toBe(400);
  });
});
