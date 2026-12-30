import { afterEach, describe, expect, it } from 'vitest';
import type { NewStep, RunEvent, Task } from '@aisd/core';
import { FakeAdapter, agentConfig, createHarness, quickRun, type Harness } from '../test/harness';

let h: Harness;
let suplente: FakeAdapter;
afterEach(() => h?.close());

const failing = (error: string) =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'fin', ok: false, error };
  };

async function setup(respaldo = true): Promise<void> {
  h = await createHarness();
  suplente = new FakeAdapter('suplente', quickRun('hecho por el suplente'));
  h.adapters.set('suplente', { adapter: suplente, config: agentConfig({ id: 'suplente', nombre: 'Suplente', modelos: ['sup-1', 'sup-2'] }) });
  if (respaldo) await h.agentService.update('fake', { respaldo: 'suplente' });
}

async function enqueue(pasos: NewStep[]): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: 'hacé el pan', pasos });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

const paso = (extra: Partial<NewStep> = {}): NewStep => ({ agentId: 'fake', rol: 'directo', modelo: 'fake', ...extra });
const estado = async (t: Task) => (await h.uow.repos.tasks.get(t.id))!.estado;
const runs = async (t: Task) => (await h.uow.repos.runs.listByTask(t.id)).map((r) => [r.agentId, r.modelo, r.estado]);

describe('agente de respaldo', () => {
  it('si el agente del paso falla, el paso se reintenta una vez con el de respaldo y el pipeline sigue', async () => {
    await setup();
    h.adapter.script = failing('límite de uso alcanzado');
    const task = await enqueue([paso({ permisos: 'planificar' }), paso({ agentId: 'suplente', modelo: 'sup-2' })]);

    await advance();
    expect(await estado(task)).toBe('encolada');
    const [primero] = await h.uow.repos.runs.listByTask(task.id);
    expect(primero!.error).toBe('límite de uso alcanzado — se reintenta con el agente de respaldo «suplente».');
    const [step] = await h.uow.repos.steps.listByTask(task.id);
    expect(step).toMatchObject({ agentId: 'suplente', modelo: 'sup-1', permisos: 'planificar', sessionRef: null, fork: false });

    await advance();
    await advance();
    expect(await estado(task)).toBe('hecha');
    expect(await runs(task)).toEqual([['fake', 'fake', 'fallo'], ['suplente', 'sup-1', 'ok'], ['suplente', 'sup-2', 'ok']]);
    expect(suplente.requests[0]!.prompt).toContain('hacé el pan');
  });

  it('si el respaldo también falla, la tarea queda fallida (no hay segundo respaldo ni vuelta atrás)', async () => {
    await setup();
    await h.agentService.update('suplente', { respaldo: 'fake' });
    h.adapter.script = failing('caído');
    suplente.script = failing('también caído');
    const task = await enqueue([paso()]);
    await advance();
    await advance();
    expect(await estado(task)).toBe('fallida');
    expect(await runs(task)).toEqual([['fake', 'fake', 'fallo'], ['suplente', 'sup-1', 'fallo']]);
  });

  it('sin respaldo configurado, falla como siempre; cancelar no dispara el respaldo', async () => {
    await setup(false);
    h.adapter.script = failing('caído');
    const task = await enqueue([paso()]);
    await advance();
    expect(await estado(task)).toBe('fallida');
    expect(suplente.requests).toHaveLength(0);
  });

  it('el respaldo se valida: tiene que existir y no ser el mismo agente; null lo quita', async () => {
    await setup();
    await expect(h.agentService.update('fake', { respaldo: 'fake' })).rejects.toThrow(/su propio respaldo/);
    await expect(h.agentService.update('fake', { respaldo: 'nadie' })).rejects.toThrow(/no existe/);
    expect((await h.agentService.update('fake', { respaldo: null })).respaldo).toBeNull();
  });
});
