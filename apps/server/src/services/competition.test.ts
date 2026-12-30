import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { verificationStep, type RunEvent } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { FakeAdapter, agentConfig, createGate, createHarness, waitFor, type Harness, type Script } from '../test/harness';

let h: Harness;
let suplente: FakeAdapter;
afterEach(() => h?.close());

const writer = (texto: string, espera?: Promise<void>): Script =>
  async function* ({ request }): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: `s-${texto}`, modelo: 'fake' };
    await espera;
    writeFileSync(join(request.cwd, 'pan.txt'), `${texto}\n`);
    yield { tipo: 'fin', ok: true, resumen: `hecho por ${texto}` };
  };

async function setup(): Promise<ReturnType<typeof makeRepo>> {
  const repo = makeRepo({ 'a.txt': 'uno\n' });
  const base = await mkdtemp(join(tmpdir(), 'aisd-competencia-'));
  h = await createHarness({ cwd: repo.dir, artifactsDir: join(base, 'runs'), worktreesDir: join(base, 'copias') });
  suplente = new FakeAdapter('suplente', writer('suplente'));
  h.adapters.set('suplente', { adapter: suplente, config: agentConfig({ id: 'suplente', nombre: 'Suplente', modelos: ['sup-1'] }) });
  h.adapter.script = writer('titular');
  return repo;
}

const newTask = (pasos = [{ agentId: 'fake', rol: 'directo', modelo: 'fake', permisos: 'planificar' as const }, verificationStep()]) =>
  h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: 'hacé el pan', criterios: 'que leude', pasos });

describe('competencia entre agentes', () => {
  it('crea una copia aislada por rival con sus pasos adaptados y recuerda el grupo', async () => {
    await setup();
    const task = await newTask();
    await h.taskService.transition(task.id, 'lista');

    const grupo = await h.runtime.competition.start(task.id, [{ agentId: 'suplente' }]);
    expect(grupo.tareas.map((t) => [t.titulo, t.estado, t.agentId, t.modelo])).toEqual([['Amasar', 'lista', 'fake', 'fake'], ['Amasar · suplente', 'lista', 'suplente', 'sup-1']]);
    expect((await h.uow.repos.tasks.get(task.id))!.aislar).toBe(true);
    const rival = (await h.uow.repos.tasks.get(grupo.tareas[1]!.id))!;
    expect(rival).toMatchObject({ aislar: true, descripcion: 'hacé el pan', criterios: 'que leude' });
    expect((await h.uow.repos.steps.listByTask(rival.id)).map((s) => [s.tipo, s.agentId, s.modelo, s.permisos])).toEqual([['agente', 'suplente', 'sup-1', 'planificar'], ['verificacion', 'verificacion', '-', null]]);
    // Desde cualquiera de las dos se ve el mismo grupo.
    expect((await h.runtime.competition.groupOf(rival.id))?.id).toBe(grupo.id);
  });

  it('las participantes corren a la par, cada una en su copia; se aplica una y se descartan las demás', async () => {
    const repo = await setup();
    await h.settings.update({ paralelismo: 2 });
    const task = await newTask([{ agentId: 'fake', rol: 'directo', modelo: 'fake', permisos: 'planificar' as const }]);
    const grupo = await h.runtime.competition.start(task.id, [{ agentId: 'suplente' }]);
    for (const t of grupo.tareas) {
      await h.taskService.transition(t.id, 'lista');
      await h.taskService.transition(t.id, 'encolada');
    }
    // Los dos agentes quedan trabajando a la vez hasta que se los suelta.
    const gate = createGate();
    h.adapter.script = writer('titular', gate.wait);
    suplente.script = writer('suplente', gate.wait);
    await h.worker.tick();
    await waitFor(() => h.runtime.active.size === 2);
    gate.open();
    await h.runtime.executor.drain();

    const [propia, rival] = grupo.tareas;
    const copiaRival = (await h.uow.repos.runs.listByTask(rival!.id))[0]!.cwd;
    expect(readFileSync(join(copiaRival, 'pan.txt'), 'utf8')).toBe('suplente\n');
    expect(existsSync(join(repo.dir, 'pan.txt'))).toBe(false);

    await h.runtime.worktrees.apply(propia!.id);
    await h.runtime.worktrees.discard(rival!.id);
    expect(readFileSync(join(repo.dir, 'pan.txt'), 'utf8')).toBe('titular\n');
    expect(existsSync(copiaRival)).toBe(false);
  });

  it('valida la tarea y los rivales antes de crear nada', async () => {
    await setup();
    const task = await newTask();
    const antes = (await h.uow.repos.tasks.list()).length;
    await expect(h.runtime.competition.start(task.id, [])).rejects.toThrow(/entre 1 y 3/);
    await expect(h.runtime.competition.start(task.id, [{ agentId: 'fake' }])).rejects.toThrow(/ya es el agente de la tarea/);
    await expect(h.runtime.competition.start(task.id, [{ agentId: 'nadie' }])).rejects.toThrow(/no existe/);
    await expect(h.runtime.competition.start(task.id, [{ agentId: 'suplente' }, { agentId: 'suplente' }])).rejects.toThrow(/repetido/);
    expect((await h.uow.repos.tasks.list()).length).toBe(antes);
    expect((await h.uow.repos.tasks.get(task.id))!.aislar).toBe(false);
    expect(await h.runtime.competition.groupOf(task.id)).toBeNull();

    await h.runtime.competition.start(task.id, [{ agentId: 'suplente' }]);
    await expect(h.runtime.competition.start(task.id, [{ agentId: 'suplente' }])).rejects.toThrow(/ya está en una competencia/);

    const corrida = await newTask([{ agentId: 'fake', rol: 'directo', modelo: 'fake', permisos: 'planificar' as const }]);
    await h.taskService.transition(corrida.id, 'lista');
    await h.taskService.transition(corrida.id, 'encolada');
    await expect(h.runtime.competition.start(corrida.id, [{ agentId: 'suplente' }])).rejects.toThrow(/Backlog o Lista/);
  });
});
