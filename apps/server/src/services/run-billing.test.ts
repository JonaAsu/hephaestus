import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger, type AgentConfig, type RunEvent } from '@aisd/core';
import { createHarness, SESSION_ID, type Harness } from '../test/harness';
import { backfillBilling } from './run-billing';

let h: Harness;
afterEach(() => h.close());

const codex: Partial<AgentConfig> = { tipo: 'codex', modelos: ['gpt-6.1-sol'], auth: { modo: 'login-chatgpt' } };

/** Uso de un turno de Codex: tokens con la semántica de OpenAI (la entrada incluye la caché), sin dólares. */
const codexRun = (uso: Partial<Extract<RunEvent, { tipo: 'uso' }>>) =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'gpt-6.1-sol' };
    yield { tipo: 'uso', ...uso };
    yield { tipo: 'fin', ok: true, resumen: 'listo' };
  };

async function runOnce(modelo: string) {
  const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Horno', descripcion: 'revisar', paso: { agentId: 'fake', rol: 'implementar', modelo } });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  await h.worker.tick();
  await h.runtime.executor.drain();
  return (await h.uow.repos.runs.listByTask(task.id)).at(-1)!;
}

describe('facturación del run', () => {
  it('Claude con su login: el costo es el equivalente de la suscripción', async () => {
    h = await createHarness();
    expect(await runOnce('fake')).toMatchObject({ facturacion: 'suscripcion', costoUsd: 0.25 });
  });

  it('con clave de API: pagado por uso', async () => {
    h = await createHarness({ config: { auth: { modo: 'api-key', envKey: 'CLAVE_HORNO' } }, processEnv: { PATH: '/usr/bin', CLAVE_HORNO: 'sk-horno' } });
    expect(await runOnce('fake')).toMatchObject({ facturacion: 'api', costoUsd: 0.25 });
  });

  it('sin forma de pago conocida (modelo local): sin facturación', async () => {
    h = await createHarness({ config: { auth: { modo: 'ninguna' } } });
    expect((await runOnce('fake')).facturacion).toBeNull();
  });
});

describe('costo de Codex con la lista de precios', () => {
  it('se calcula al cerrar el run: entrada nueva, caché y salida a precio de API', async () => {
    h = await createHarness({ config: codex });
    h.adapter.script = codexRun({ tokensIn: 1_000_000, cacheLectura: 800_000, tokensOut: 10_000 });
    const run = await runOnce('gpt-6.1-sol');
    // 200k nuevos × $2 + 800k de caché × $0,10 + 10k de salida × $10, por millón.
    expect(run.costoUsd).toBeCloseTo(0.58, 10);
    expect(run).toMatchObject({ facturacion: 'suscripcion', tokensIn: 1_000_000, tokensCacheLectura: 800_000 });
  });

  it('un modelo sin precio queda sin costo (nunca uno inventado), igual que un run sin tokens', async () => {
    h = await createHarness({ config: codex });
    h.adapter.script = codexRun({ tokensIn: 1_000, tokensOut: 10 });
    expect((await runOnce('gpt-9-inexistente')).costoUsd).toBeNull();
    h.adapter.script = codexRun({});
    expect((await runOnce('gpt-6.1-sol')).costoUsd).toBeNull();
  });

  it('otro agente que no informa costo no se calcula con precios de OpenAI', async () => {
    h = await createHarness({ config: { modelos: ['gpt-6.1-sol'] } });
    h.adapter.script = codexRun({ tokensIn: 1_000, tokensOut: 10 });
    expect((await runOnce('gpt-6.1-sol')).costoUsd).toBeNull();
  });

  it('si el agente informó costo, se respeta el suyo', async () => {
    h = await createHarness({ config: codex });
    h.adapter.script = codexRun({ tokensIn: 1_000_000, tokensOut: 0, costoUsd: 0.01 });
    expect((await runOnce('gpt-6.1-sol')).costoUsd).toBe(0.01);
  });
});

describe('backfillBilling', () => {
  it('completa la facturación y el costo de Codex de los runs viejos sin pisar lo que ya estaba', async () => {
    h = await createHarness({ config: codex });
    const { runs } = h.uow.repos;
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 'Vieja', descripcion: '' });
    const mk = (agentId: string) => runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'gpt-6.1-sol', claveSerializacion: 'k' });
    const sinCosto = await mk('fake');
    await runs.finish(sinCosto.id, 'ok', { tokensIn: 1_000_000, tokensCacheLectura: 800_000, tokensOut: 10_000 });
    const conCosto = await mk('fake');
    await runs.finish(conCosto.id, 'ok', { tokensIn: 1_000_000, tokensOut: 0, costoUsd: 0.01 });
    const sinTokens = await mk('fake');
    await runs.finish(sinTokens.id, 'fallo', { error: 'x' });
    const pagado = await runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'gpt-6.1-sol', claveSerializacion: 'k', facturacion: 'api' });
    const corriendo = await mk('fake');
    const ajeno = await mk('agente-borrado');
    await runs.finish(ajeno.id, 'ok', { tokensIn: 5, tokensOut: 5 });

    await backfillBilling({ uow: h.uow, adapters: h.adapters, prices: h.runtime.openAiPrices, logger: silentLogger });

    expect((await runs.get(sinCosto.id))?.costoUsd).toBeCloseTo(0.58, 10);
    expect(await runs.get(sinCosto.id)).toMatchObject({ facturacion: 'suscripcion' });
    expect((await runs.get(conCosto.id))?.costoUsd).toBe(0.01);
    expect((await runs.get(sinTokens.id))?.costoUsd).toBeNull();
    expect((await runs.get(pagado.id))?.facturacion).toBe('api'); // ya tenía: no se pisa
    expect((await runs.get(corriendo.id))?.costoUsd).toBeNull(); // todavía no terminó
    expect(await runs.get(ajeno.id)).toMatchObject({ facturacion: null, costoUsd: null }); // agente que ya no existe
  });
});
