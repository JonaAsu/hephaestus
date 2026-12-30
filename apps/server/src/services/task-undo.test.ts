import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { templatesFrom, type NewStep, type RunEvent, type Task } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { createHarness, type Harness, type Script } from '../test/harness';

let h: Harness;
afterEach(() => h?.close());

type RepoFixture = ReturnType<typeof makeRepo>;

async function setup(): Promise<RepoFixture> {
  const repo = makeRepo({ 'a.txt': 'uno\n', 'viejo.txt': 'se va\n' });
  const base = await mkdtemp(join(tmpdir(), 'aisd-deshacer-'));
  h = await createHarness({ cwd: repo.dir, artifactsDir: join(base, 'runs'), worktreesDir: join(base, 'copias') });
  await h.uow.repos.roleTemplates.insertMissing(templatesFrom({ implementar: '{{descripcion}}' }));
  return repo;
}

const agente = (): NewStep => ({ agentId: 'fake', rol: 'implementar', modelo: 'fake' });

async function enqueue(titulo: string, pasos: NewStep[] = [agente()], extra: { aislar?: boolean } = {}): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: `desc ${titulo}`, pasos, ...extra });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

const edit = (fn: (cwd: string) => void): Script =>
  async function* ({ request }): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: 's-uno', modelo: 'fake' };
    fn(request.cwd);
    yield { tipo: 'fin', ok: true, resumen: 'listo' };
  };

async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

describe('deshacer los cambios de una tarea', () => {
  it('devuelve lo modificado, lo creado y lo borrado a como estaba, y no se ofrece dos veces', async () => {
    const repo = await setup();
    h.adapter.script = edit((cwd) => {
      writeFileSync(join(cwd, 'a.txt'), 'uno\ndos\n');
      writeFileSync(join(cwd, 'nuevo.txt'), 'hola\n');
      unlinkSync(join(cwd, 'viejo.txt'));
    });
    const task = await enqueue('Amasar');
    await advance();

    const preview = await h.runtime.taskUndo.preview(task.id);
    expect(preview).toEqual({ disponible: true, motivo: null, repos: [{ raiz: repo.dir, archivos: ['a.txt', 'nuevo.txt', 'viejo.txt'] }] });

    expect(await h.runtime.taskUndo.undo(task.id)).toEqual({ repos: [{ raiz: repo.dir, archivos: 3 }] });
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\n');
    expect(existsSync(join(repo.dir, 'nuevo.txt'))).toBe(false);
    expect(readFileSync(join(repo.dir, 'viejo.txt'), 'utf8')).toBe('se va\n');
    expect(repo.git('status', '--porcelain').trim()).toBe('');

    expect(await h.runtime.taskUndo.preview(task.id)).toMatchObject({ disponible: false, motivo: 'La tarea no dejó cambios para deshacer.' });
    await expect(h.runtime.taskUndo.undo(task.id)).rejects.toThrow(/no dejó cambios/);
    // Lo deshecho tampoco se ofrece para commitear.
    expect((await h.runtime.taskCommits.preview(task.id)).repos).toEqual([]);
  });

  it('deshace los pasos de un pipeline del último al primero', async () => {
    const repo = await setup();
    let paso = 0;
    h.adapter.script = edit((cwd) => {
      paso++;
      writeFileSync(join(cwd, 'a.txt'), paso === 1 ? 'uno\ndos\n' : 'uno\ndos\ntres\n');
    });
    const task = await enqueue('Amasar', [agente(), agente()]);
    await advance();
    await advance();
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\ndos\ntres\n');

    await h.runtime.taskUndo.undo(task.id);
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\n');
  });

  it('si el archivo cambió después de la tarea, no pisa ese trabajo', async () => {
    const repo = await setup();
    h.adapter.script = edit((cwd) => writeFileSync(join(cwd, 'a.txt'), 'uno\ndos\n'));
    const task = await enqueue('Amasar');
    await advance();
    repo.write('a.txt', 'cero\nuno\ndos y medio\n');

    await expect(h.runtime.taskUndo.undo(task.id)).rejects.toThrow(/cambió después de la tarea.*No se tocó nada/s);
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('cero\nuno\ndos y medio\n');
    expect((await h.runtime.taskUndo.preview(task.id)).disponible).toBe(true);
  });

  it('una tarea aislada se deshace descartando la copia; ya aplicada, se deshace en el proyecto', async () => {
    const repo = await setup();
    h.adapter.script = edit((cwd) => writeFileSync(join(cwd, 'a.txt'), 'uno\ndos\n'));
    const task = await enqueue('Amasar', [agente()], { aislar: true });
    await advance();

    expect(await h.runtime.taskUndo.preview(task.id)).toMatchObject({ disponible: false, motivo: expect.stringContaining('descartá la copia') });
    await h.runtime.worktrees.apply(task.id);
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\ndos\n');
    expect(await h.runtime.taskUndo.preview(task.id)).toMatchObject({ disponible: true, repos: [{ raiz: repo.dir, archivos: ['a.txt'] }] });
    await h.runtime.taskUndo.undo(task.id);
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\n');
  });

  it('no deshace una tarea en la cola ni una ejecución anterior a «empezar de nuevo»', async () => {
    await setup();
    h.adapter.script = edit((cwd) => writeFileSync(join(cwd, 'a.txt'), 'uno\ndos\n'));
    const task = await enqueue('Amasar');
    await expect(h.runtime.taskUndo.undo(task.id)).rejects.toThrow(/Solo se deshacen/);
    await advance();
    await h.taskService.transition(task.id, 'lista');
    expect((await h.runtime.taskUndo.preview(task.id)).disponible).toBe(false);
  });
});
