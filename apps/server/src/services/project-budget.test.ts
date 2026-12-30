import { afterEach, describe, expect, it } from 'vitest';
import type { RunEvent, Task } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { startOfLocalMonth } from './project-budget';

let h: Harness;
afterEach(() => h?.close());

const costing = (costoUsd: number) =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: `s-${costoUsd}`, modelo: 'fake' };
    yield { tipo: 'uso', costoUsd };
    yield { tipo: 'fin', ok: true, resumen: 'listo' };
  };

async function enqueue(titulo: string): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: '', paso: { agentId: 'fake', rol: 'directo', modelo: 'fake' } });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

const estado = async (t: Task) => (await h.uow.repos.tasks.get(t.id))!.estado;

describe('presupuesto mensual por proyecto', () => {
  it('startOfLocalMonth da el primer instante del mes local', () => {
    const d = new Date(startOfLocalMonth(new Date(2026, 10, 17, 15, 30).getTime()));
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 10, 1, 0]);
  });

  it('sin tope no frena nada; con tope alcanzado las tareas del proyecto esperan y al subirlo arrancan', async () => {
    h = await createHarness();
    h.adapter.script = costing(1.5);
    const primera = await enqueue('uno');
    await advance();
    expect(await estado(primera)).toBe('hecha');
    expect(await h.runtime.budgets.get(h.projectId)).toMatchObject({ limiteUsd: null, gastadoUsd: 1.5, agotado: false });

    expect(await h.runtime.budgets.set(h.projectId, 1)).toMatchObject({ limiteUsd: 1, agotado: true });
    const segunda = await enqueue('dos');
    await advance();
    expect(await estado(segunda)).toBe('encolada');
    expect((await h.worker.status()).esperando.map((e) => e.razon)).toEqual(['presupuesto-proyecto']);

    await h.runtime.budgets.set(h.projectId, 10);
    await advance();
    expect(await estado(segunda)).toBe('hecha');
    expect((await h.runtime.budgets.get(h.projectId)).gastadoUsd).toBe(3);

    await h.runtime.budgets.set(h.projectId, null);
    expect((await h.runtime.budgets.get(h.projectId)).limiteUsd).toBeNull();
  });

  it('lo gastado el mes pasado no cuenta', async () => {
    h = await createHarness();
    h.adapter.script = costing(5);
    await enqueue('uno');
    await advance();
    await h.runtime.budgets.set(h.projectId, 2);
    expect((await h.runtime.budgets.get(h.projectId)).agotado).toBe(true);
    h.db.clock.advance(32 * 24 * 60 * 60 * 1000);
    expect(await h.runtime.budgets.get(h.projectId)).toMatchObject({ gastadoUsd: 0, agotado: false });
  });

  it('rechaza montos inválidos y proyectos que no existen', async () => {
    h = await createHarness();
    await expect(h.runtime.budgets.set(h.projectId, 0)).rejects.toThrow(/mayor que 0/);
    await expect(h.runtime.budgets.set(h.projectId, -3)).rejects.toThrow(/mayor que 0/);
    await expect(h.runtime.budgets.set('no-existe', 5)).rejects.toThrow(/proyecto/);
  });
});
