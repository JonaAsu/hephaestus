import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { ChangeFeed, type ChangeEvent } from './change-feed';

let h: Harness;
let feed: ChangeFeed;
let events: ChangeEvent[];

beforeEach(async () => {
  h = await createHarness();
  feed = new ChangeFeed({ uow: h.uow, logger: silentLogger, pollMs: 3_600_000 });
  events = [];
  feed.subscribe((e) => {
    events.push(e);
  });
});
afterEach(async () => {
  feed.stop();
  await h.close();
});

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
const create = (titulo: string) => h.taskService.create({ projectId: h.projectId, titulo, descripcion: titulo, paso });
const summary = () => events.map((e) => `${e.tipo}:${e.task.titulo}${e.tipo === 'tarea.estado' ? `:${e.anterior}→${e.task.estado}` : ''}`);

describe('ChangeFeed', () => {
  it('lo que ya existía al arrancar no se avisa; lo nuevo sí, con el estado anterior', async () => {
    await create('vieja');
    await feed.start();
    expect(events).toEqual([]);

    const task = await create('nueva');
    await feed.poll();
    await h.taskService.transition(task.id, 'lista');
    await feed.poll();
    await h.taskService.update(task.id, { titulo: 'nueva (editada)' });
    await feed.poll();
    expect(summary()).toEqual(['tarea.creada:nueva', 'tarea.estado:nueva:backlog→lista', 'tarea.actualizada:nueva (editada)']);
  });

  it('releer el margen hacia atrás no duplica avisos', async () => {
    await feed.start();
    await create('una');
    await feed.poll();
    await feed.poll();
    await feed.poll();
    expect(summary()).toEqual(['tarea.creada:una']);
  });

  it('un cambio que commitea con una hora apenas anterior a lo ya leído no se pierde', async () => {
    await feed.start();
    const a = await create('a');
    h.db.clock.advance(1_000);
    await create('b');
    await feed.poll();
    // Una transacción lenta deja `a` con un updated_at ANTERIOR a `b`, que ya se leyó.
    h.db.clock.advance(-500);
    await h.taskService.transition(a.id, 'lista');
    await feed.poll();
    expect(summary()).toContain('tarea.estado:a:backlog→lista');
  });

  it('archivar se ve (las archivadas no salen del feed)', async () => {
    const task = await create('para archivar');
    for (const to of ['lista', 'encolada'] as const) await h.taskService.transition(task.id, to);
    await h.uow.repos.tasks.transition(task.id, 'ejecutando');
    await h.uow.repos.tasks.transition(task.id, 'hecha');
    await feed.start();
    await h.taskService.archive(task.id);
    await feed.poll();
    expect(events.map((e) => [e.tipo, e.task.archivadaAt !== null])).toEqual([['tarea.actualizada', true]]);
  });

  it('un consumidor que falla no frena a los demás', async () => {
    const otros: string[] = [];
    feed.subscribe(() => {
      throw new Error('roto');
    });
    feed.subscribe((e) => {
      otros.push(e.task.titulo);
    });
    await feed.start();
    await create('x');
    await feed.poll();
    expect(otros).toEqual(['x']);
  });

  it('dos sondeos simultáneos son uno solo', async () => {
    await feed.start();
    await create('x');
    await Promise.all([feed.poll(), feed.poll(), feed.poll()]);
    expect(events).toHaveLength(1);
  });
});
