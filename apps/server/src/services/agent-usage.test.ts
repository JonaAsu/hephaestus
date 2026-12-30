import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { PlanUsage } from '@aisd/core';
import { buildApp } from '../http/app';
import { createHarness, type Harness } from '../test/harness';
import { PLAN_CACHE_MS } from './agent-usage';

let h: Harness;
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  await h.close();
});

const PLAN: PlanUsage = { plan: 'max', limites: [{ clave: 'sesion', detalle: null, porcentaje: 15, reiniciaAt: 1_800_000_900_000 }], medidoAt: 1, origen: 'consulta' };

async function finishedRun(agentId: string, data: { costoUsd?: number; tokensIn?: number; tokensOut?: number }, hace = 0, dura = 1_000) {
  const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Horno', descripcion: '' });
  h.db.clock.advance(-hace);
  const run = await h.uow.repos.runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k', facturacion: 'suscripcion' });
  h.db.clock.advance(dura);
  await h.uow.repos.runs.finish(run.id, 'ok', data);
  h.db.clock.advance(hace - dura);
}

describe('AgentUsageService', () => {
  it('junta el plan, lo corrido hoy y en 7 días por ESTE agente y los topes del tablero', async () => {
    h = await createHarness({ processEnv: { PATH: '/usr/bin', ANTHROPIC_API_KEY: 'sk-horno-secreta' } });
    const envs: Array<Record<string, string>> = [];
    Object.assign(h.adapter, { planUsage: (env: Record<string, string>) => (envs.push(env), Promise.resolve(PLAN)) });
    await h.settings.update({ presupuestoDiarioMin: 120 });
    await finishedRun('fake', { costoUsd: 0.5, tokensIn: 100, tokensOut: 10 }, 0, 6 * 60_000);
    await finishedRun('fake', { costoUsd: 0.25, tokensIn: 10, tokensOut: 1 }, 3 * 86_400_000); // hace 3 días: solo en 7 días
    await finishedRun('otro', { costoUsd: 9 }); // otro agente: no cuenta

    const usage = await h.runtime.agentUsage.usage('fake');
    expect(usage).toMatchObject({ agentId: 'fake', plan: PLAN, planMotivo: null, planError: null, topes: { presupuestoDiarioMin: 120 } });
    expect(usage.hoy).toMatchObject({ runs: 1, equivalenteUsd: 0.5, tokensIn: 100, tiempoMs: 6 * 60_000 });
    expect(usage.semana).toMatchObject({ runs: 2, equivalenteUsd: 0.75 });
    expect(usage.topes.usoDiarioMin).toBe(6); // lo de hoy de TODOS los agentes (el de otro dura 1 s)
    // La consulta va con el entorno de la suscripción: nada de claves aunque el servidor tenga una.
    expect(Object.keys(envs[0]!).sort()).toEqual(['PATH']);
  });

  it('reutiliza la consulta del plan un minuto; «refrescar» la repite', async () => {
    h = await createHarness();
    let consultas = 0;
    Object.assign(h.adapter, { planUsage: () => (consultas++, Promise.resolve(PLAN)) });
    await h.runtime.agentUsage.usage('fake');
    await h.runtime.agentUsage.usage('fake');
    expect(consultas).toBe(1);
    await h.runtime.agentUsage.usage('fake', { refrescar: true });
    expect(consultas).toBe(2);
    h.db.clock.advance(PLAN_CACHE_MS);
    await h.runtime.agentUsage.usage('fake');
    expect(consultas).toBe(3);
  });

  it('por qué no hay plan: clave de API, agente que no lo informa, sin datos o error', async () => {
    h = await createHarness({ config: { auth: { modo: 'api-key', envKey: 'CLAVE_HORNO' } } });
    Object.assign(h.adapter, { planUsage: () => Promise.reject(new Error('no debería consultarse')) });
    expect(await h.runtime.agentUsage.usage('fake')).toMatchObject({ plan: null, planMotivo: 'api' });
    await h.close();

    h = await createHarness();
    expect(await h.runtime.agentUsage.usage('fake')).toMatchObject({ plan: null, planMotivo: 'no-soportado' });
    Object.assign(h.adapter, { planUsage: () => Promise.resolve(null) });
    expect(await h.runtime.agentUsage.usage('fake', { refrescar: true })).toMatchObject({ plan: null, planMotivo: 'sin-datos' });
    Object.assign(h.adapter, { planUsage: () => Promise.reject(new Error('el CLI no arrancó')) });
    expect(await h.runtime.agentUsage.usage('fake', { refrescar: true })).toMatchObject({ plan: null, planMotivo: 'error', planError: 'el CLI no arrancó' });
  });

  it('GET /agents/:id/uso (con ?refrescar=1) y 404 para un agente que no existe', async () => {
    h = await createHarness();
    let consultas = 0;
    Object.assign(h.adapter, { planUsage: () => (consultas++, Promise.resolve(PLAN)) });
    app = await buildApp(h.appDeps(8040));
    const get = (url: string) => app!.inject({ method: 'GET', url, headers: { host: '127.0.0.1:8040' } });
    const res = await get('/api/v1/agents/fake/uso');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ agentId: 'fake', plan: { plan: 'max' } });
    await get('/api/v1/agents/fake/uso?refrescar=1');
    expect(consultas).toBe(2);
    expect((await get('/api/v1/agents/no-existe/uso')).statusCode).toBe(404);
    expect((await get('/api/v1/agents/fake/uso?refrescar=si')).statusCode).toBe(400);
  });
});
