import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { templatesFrom, verificationStep, type NewStep, type RunEvent, type Task } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { createGate, createHarness, waitFor, type Harness, type Script } from '../test/harness';
import { parseLinkNames } from './worktrees';

let h: Harness;
afterEach(() => h?.close());

type RepoFixture = ReturnType<typeof makeRepo>;

async function setup(files: Record<string, string> = { 'a.txt': 'uno\n', '.gitignore': 'node_modules\n.env\n' }): Promise<RepoFixture> {
  const repo = makeRepo(files);
  const base = await mkdtemp(join(tmpdir(), 'aisd-copias-'));
  h = await createHarness({ cwd: repo.dir, artifactsDir: join(base, 'runs'), worktreesDir: join(base, 'copias'), processEnv: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' } });
  await h.uow.repos.roleTemplates.insertMissing(templatesFrom({ implementar: 'Tarea: {{titulo}}\n\n{{descripcion}}' }));
  return repo;
}

const agente = (extra: Partial<NewStep> = {}): NewStep => ({ agentId: 'fake', rol: 'implementar', modelo: 'fake', ...extra });

async function enqueue(titulo: string, pasos: NewStep[] = [agente()], aislar = true): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: `desc ${titulo}`, pasos, aislar });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

/** El agente escribe en la carpeta donde lo lanzaron (la de su copia, si la tarea es aislada). */
const writer = (rel: string, content: string, sessionRef = 's-copia'): Script =>
  async function* ({ request }): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef, modelo: 'fake' };
    writeFileSync(join(request.cwd, rel), content);
    yield { tipo: 'fin', ok: true, resumen: 'listo' };
  };

async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

const taskOf = async (t: Task) => (await h.uow.repos.tasks.get(t.id))!;
const lastRun = async (t: Task) => (await h.uow.repos.runs.listByTask(t.id)).at(-1)!;

describe('parseLinkNames', () => {
  it('limpia la lista y descarta lo que saldría de la carpeta', () => {
    expect(parseLinkNames(' node_modules , vendor/,, .env\n../afuera, /etc, -rf, a/../b')).toEqual(['node_modules', 'vendor', '.env']);
    expect(parseLinkNames('')).toEqual([]);
  });
});

describe('tarea aislada en una copia de trabajo', () => {
  it('corre en la copia: la carpeta del proyecto no cambia, no queda sesión vinculada y el diff se mide en la copia', async () => {
    const repo = await setup();
    h.adapter.script = writer('nuevo.txt', 'hola\n');
    const task = await enqueue('Amasar');
    await advance();

    expect((await taskOf(task)).estado).toBe('hecha');
    const run = await lastRun(task);
    expect(run.cwd).not.toBe(repo.dir);
    expect(run.cwd).toContain(task.id);
    expect(run.claveSerializacion).toBe(`tarea:${task.id}`);
    expect(existsSync(join(repo.dir, 'nuevo.txt'))).toBe(false);
    expect(readFileSync(join(run.cwd, 'nuevo.txt'), 'utf8')).toBe('hola\n');
    expect(await h.uow.repos.bindings.listByProject(h.projectId)).toEqual([]);
    expect((await h.runtime.artifacts!.load(run.id))?.repos[0]).toMatchObject({ raiz: run.cwd, archivos: [{ estado: 'A', ruta: 'nuevo.txt' }] });
    // La copia no deja ramas nuevas en el repositorio.
    expect(repo.git('branch', '--list').trim().split('\n')).toHaveLength(1);

    const state = await h.runtime.worktrees.state(task.id);
    expect(state).toMatchObject({ aislar: true, estado: 'activa', repos: [{ raiz: repo.dir, archivos: [{ estado: 'A', ruta: 'nuevo.txt' }] }] });
  });

  it('aplicar lleva los cambios al proyecto, quita la copia y desde ahí la tarea sigue en la carpeta del proyecto', async () => {
    const repo = await setup();
    h.adapter.script = async function* ({ request }): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's-copia', modelo: 'fake' };
      writeFileSync(join(request.cwd, 'a.txt'), 'uno\ndos\n');
      writeFileSync(join(request.cwd, 'nuevo.txt'), 'hola\n');
      yield { tipo: 'fin', ok: true, resumen: 'listo' };
    };
    const task = await enqueue('Amasar');
    await advance();
    const copia = (await lastRun(task)).cwd;

    const state = await h.runtime.worktrees.apply(task.id);
    expect(state.estado).toBe('aplicada');
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\ndos\n');
    expect(readFileSync(join(repo.dir, 'nuevo.txt'), 'utf8')).toBe('hola\n');
    expect(existsSync(copia)).toBe(false);
    expect(repo.git('worktree', 'list').trim().split('\n')).toHaveLength(1);
    // Solo escribe archivos: ni commits ni índice.
    expect(repo.git('log', '--oneline').trim().split('\n')).toHaveLength(1);
    await expect(h.runtime.worktrees.apply(task.id)).rejects.toThrow(/no tiene una copia/);

    // Un commit en rama toma los archivos ya aplicados, desde la carpeta del proyecto.
    await h.settings.update({ gitCommit: 'manual' });
    const preview = await h.runtime.taskCommits.preview(task.id);
    expect(preview.repos.map((r) => [r.raiz, r.archivos.map((a) => a.ruta)])).toEqual([[repo.dir, ['a.txt', 'nuevo.txt']]]);

    // Empezar de nuevo y volver a correr: ya no crea otra copia sobre un proyecto con cambios sin commitear… salvo
    // que se empiece de nuevo, que descarta el registro y vuelve a aislar.
    await h.taskService.transition(task.id, 'lista');
    expect((await h.runtime.worktrees.state(task.id)).estado).toBe('sin-copia');
  });

  it('si el mismo archivo cambió en el proyecto, aplicar se rechaza sin tocar nada y la copia sigue', async () => {
    const repo = await setup();
    h.adapter.script = writer('a.txt', 'uno\nde la tarea\n');
    const task = await enqueue('Amasar');
    await advance();
    repo.write('a.txt', 'uno\nde la persona\n');

    await expect(h.runtime.worktrees.apply(task.id)).rejects.toThrow(/no entran limpios/);
    expect(readFileSync(join(repo.dir, 'a.txt'), 'utf8')).toBe('uno\nde la persona\n');
    expect((await h.runtime.worktrees.state(task.id)).estado).toBe('activa');
  });

  it('descartar quita la copia sin tocar el proyecto, y el commit en rama no ofrece lo descartado', async () => {
    const repo = await setup();
    h.adapter.script = writer('nuevo.txt', 'hola\n');
    const task = await enqueue('Amasar');
    await advance();
    const copia = (await lastRun(task)).cwd;

    expect((await h.runtime.worktrees.discard(task.id)).estado).toBe('sin-copia');
    expect(existsSync(copia)).toBe(false);
    expect(existsSync(join(repo.dir, 'nuevo.txt'))).toBe(false);
    expect(repo.git('status', '--porcelain').trim()).toBe('');
    expect((await h.runtime.taskCommits.preview(task.id)).repos).toEqual([]);
  });

  it('enlaza en la copia lo que el proyecto tiene y git ignora, y eso no cuenta como cambio', async () => {
    const repo = await setup();
    mkdirSync(join(repo.dir, 'node_modules'));
    repo.write('node_modules/pan/index.js', 'x\n');
    repo.write('.env', 'CLAVE=1\n');
    let visto = '';
    h.adapter.script = async function* ({ request }): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's-copia', modelo: 'fake' };
      visto = readFileSync(join(request.cwd, 'node_modules/pan/index.js'), 'utf8') + readFileSync(join(request.cwd, '.env'), 'utf8');
      yield { tipo: 'fin', ok: true, resumen: 'listo' };
    };
    const task = await enqueue('Amasar');
    await advance();
    expect(visto).toBe('x\nCLAVE=1\n');
    expect((await h.runtime.worktrees.state(task.id)).repos[0]!.archivos).toEqual([]);
  });

  it('los pasos siguientes y la verificación corren en la misma copia', async () => {
    const repo = await setup();
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    await h.uow.repos.components.update(component!.id, { verificacion: 'test -f listo.txt' });
    h.adapter.script = writer('listo.txt', 'ok\n');
    const task = await enqueue('Amasar', [agente(), verificationStep()]);
    await advance();
    await advance();

    expect((await taskOf(task)).estado).toBe('hecha');
    const runs = await h.uow.repos.runs.listByTask(task.id);
    expect(runs.map((r) => [r.agentId, r.estado])).toEqual([['fake', 'ok'], ['verificacion', 'ok']]);
    expect(runs[1]!.cwd).toBe(runs[0]!.cwd);
    expect(existsSync(join(repo.dir, 'listo.txt'))).toBe(false);
  });

  it('pedir cambios continúa la sesión de la copia; una sesión de otra carpeta no se continúa', async () => {
    await setup();
    h.adapter.script = writer('nuevo.txt', 'hola\n');
    const task = await enqueue('Amasar');
    await h.uow.repos.tasks.update(task.id, { revisarCambios: true });
    await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    const copia = (await lastRun(task)).cwd;

    h.adapter.sessions = [{ sessionRef: 's-copia', cwd: copia, titulo: 't', updatedAt: 1 } as never];
    await h.taskService.requestChanges(task.id, 'agregá sal');
    await advance();
    expect(h.adapter.requests.at(-1)).toMatchObject({ cwd: copia, sessionRef: 's-copia' });

    h.adapter.sessions = [{ sessionRef: 's-copia', cwd: '/otra/carpeta', titulo: 't', updatedAt: 1 } as never];
    await h.taskService.requestChanges(task.id, 'y pimienta');
    await advance();
    const ultimo = h.adapter.requests.at(-1)!;
    expect(ultimo.cwd).toBe(copia);
    expect(ultimo.sessionRef).toBeUndefined();
  });

  it('una aislada corre a la par de una tarea común del mismo proyecto', async () => {
    await setup();
    await h.settings.update({ paralelismo: 2 });
    const gate = createGate();
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: `s-${Math.random()}`, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true, resumen: 'listo' };
    };
    const comun = await enqueue('Común', [agente()], false);
    const aislada = await enqueue('Aislada');
    const otraComun = await enqueue('Otra común', [agente()], false);
    await h.settings.update({ paralelismo: 3 });
    await h.worker.tick();

    await waitFor(() => h.runtime.active.size === 2);
    expect((await taskOf(comun)).estado).toBe('ejecutando');
    expect((await taskOf(aislada)).estado).toBe('ejecutando');
    expect((await taskOf(otraComun)).estado).toBe('encolada');
    // Con la tarea en marcha no se aplica ni se descarta su copia.
    await expect(h.runtime.worktrees.discard(aislada.id)).rejects.toThrow(/cola o ejecutándose/);
    gate.open();
    await h.runtime.executor.drain();
  });

  it('un componente sin repositorio no se ejecuta en la carpeta del proyecto: la tarea falla con el motivo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aisd-sin-repo-'));
    const base = await mkdtemp(join(tmpdir(), 'aisd-copias-'));
    h = await createHarness({ cwd: dir, worktreesDir: join(base, 'copias') });
    await h.uow.repos.roleTemplates.insertMissing(templatesFrom({ implementar: '{{descripcion}}' }));
    const task = await enqueue('Amasar');
    await advance();

    expect((await taskOf(task)).estado).toBe('fallida');
    expect((await lastRun(task)).error).toMatch(/no está en un repositorio git/);
    expect(h.adapter.requests).toHaveLength(0);
  });

  it('archivar la tarea quita su copia', async () => {
    await setup();
    h.adapter.script = writer('nuevo.txt', 'hola\n');
    const task = await enqueue('Amasar');
    await advance();
    const copia = (await lastRun(task)).cwd;
    await h.taskService.archive(task.id);
    expect(existsSync(copia)).toBe(false);
  });
});
