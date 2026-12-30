import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DIRECT_ROLE, type NewStep, type RunEvent, type Task } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { createHarness, type Harness, type Script } from '../test/harness';
import { ConflictError, ValidationError } from './errors';
import { taskReview } from './review';

let h: Harness;
afterEach(() => h?.close());

async function setup() {
  const repo = makeRepo({ 'a.txt': 'uno\n' });
  h = await createHarness({ cwd: repo.dir, artifactsDir: await mkdtemp(join(tmpdir(), 'aisd-rev-')) });
  return repo;
}

const step = (extra: Partial<NewStep> = {}): NewStep => ({ agentId: 'fake', rol: 'implementar', modelo: 'fake', ...extra });

async function enqueue(titulo: string, options: { pasos?: NewStep[]; revisarCambios?: boolean } = {}): Promise<Task> {
  const task = await h.taskService.create({
    projectId: h.projectId,
    titulo,
    descripcion: `desc ${titulo}`,
    pasos: options.pasos ?? [step()],
    ...(options.revisarCambios === undefined ? {} : { revisarCambios: options.revisarCambios }),
  });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

const okRun = (sessionRef: string, edit?: () => void): Script =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef, modelo: 'fake' };
    edit?.();
    yield { tipo: 'fin', ok: true, resumen: `listo ${sessionRef}` };
  };

async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

const estadoOf = async (t: Task) => (await h.uow.repos.tasks.get(t.id))!.estado;
const review = (t: Task) => taskReview({ uow: h.uow, artifacts: h.runtime.artifacts! }, t.id, 1000);

describe('revisar antes de dar por hecha', () => {
  it('con cambios en los archivos la tarea queda en Revisión con el diff de cada run; aprobarla la pasa a Hecha', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'uno\ndos\n'));
    const task = await enqueue('Con revisión', { revisarCambios: true });
    await advance();

    expect(await estadoOf(task)).toBe('revision');
    const { runs } = await review(task);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.paso).toEqual({ orden: 1, rol: 'implementar', instrucciones: null });
    expect(runs[0]!.cambios.repos[0]!.archivos).toEqual([{ estado: 'M', ruta: 'a.txt' }]);
    expect(runs[0]!.diff).toContain('+dos');
    expect(runs[0]!.run.resumen).toBe('listo s-1');

    await h.taskService.transition(task.id, 'hecha');
    expect(await estadoOf(task)).toBe('hecha');
  });

  it('sin cambios en los archivos pasa a Hecha igual: no hay nada que revisar', async () => {
    await setup();
    h.adapter.script = okRun('s-1');
    const task = await enqueue('Solo una pregunta', { revisarCambios: true });
    await advance();
    expect(await estadoOf(task)).toBe('hecha');
    expect((await review(task)).runs).toEqual([]);
  });

  it('sin la opción, una tarea con cambios pasa directo a Hecha (como siempre)', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'otro\n'));
    const task = await enqueue('Sin revisión', { revisarCambios: false });
    await advance();
    expect(await estadoOf(task)).toBe('hecha');
  });

  it('en un pipeline cuenta lo que cambió cualquier paso, aunque el último (p. ej. revisar) no toque nada', async () => {
    const repo = await setup();
    let call = 0;
    h.adapter.script = async function* () {
      call += 1;
      yield { tipo: 'inicio', sessionRef: `s-${call}`, modelo: 'fake' };
      if (call === 1) repo.write('a.txt', 'uno\ndos\n');
      yield { tipo: 'fin', ok: true, resumen: `paso ${call}` };
    };
    const task = await enqueue('Pipeline', { pasos: [step(), step({ rol: 'revisar' })], revisarCambios: true });
    await advance();
    expect(await estadoOf(task)).toBe('encolada'); // entre pasos no se revisa: recién al final
    await advance();
    expect(await estadoOf(task)).toBe('revision');
    expect((await review(task)).runs.map((r) => r.paso.orden)).toEqual([1]);
  });

  it('lo que dejó en disco un run fallido cuenta: si el reintento termina bien sin tocar nada, igual va a Revisión', async () => {
    const repo = await setup();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: 's-1', modelo: 'fake' };
      repo.write('a.txt', 'a medias\n');
      yield { tipo: 'fin', ok: false, error: 'se cortó' };
    };
    const task = await enqueue('Falla a medias', { revisarCambios: true });
    await advance();
    expect(await estadoOf(task)).toBe('fallida');

    h.adapter.script = okRun('s-2'); // el reintento no cambia nada
    await h.taskService.transition(task.id, 'encolada');
    await advance();
    expect(await estadoOf(task)).toBe('revision'); // antes: Hecha, mientras Revisión mostraba el archivo
    const { runs } = await review(task);
    expect(runs.map((r) => r.run.estado)).toEqual(['fallo']);
  });

  it('en Revisión con todos los pasos terminados no se puede «Reanudar»: no queda nada que ejecutar', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'x\n'));
    const task = await enqueue('Sin pendientes', { revisarCambios: true });
    await advance();
    await expect(h.taskService.transition(task.id, 'encolada')).rejects.toThrow(/No quedan pasos por ejecutar/);
    expect(await estadoOf(task)).toBe('revision');
  });

  it('una tarea nueva toma el ajuste revisarCambios si no lo indica', async () => {
    await setup();
    const sinAjuste = await h.taskService.create({ projectId: h.projectId, titulo: 'a', descripcion: '' });
    expect(sinAjuste.revisarCambios).toBe(false);
    await h.settings.update({ revisarCambios: true });
    expect((await h.taskService.create({ projectId: h.projectId, titulo: 'b', descripcion: '' })).revisarCambios).toBe(true);
    expect((await h.taskService.create({ projectId: h.projectId, titulo: 'c', descripcion: '', revisarCambios: false })).revisarCambios).toBe(false);
  });
});

describe('pedir cambios', () => {
  it('agrega un paso con el comentario que continúa la sesión del último run; al terminar vuelve a Revisión', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-original', () => repo.write('a.txt', 'uno\ndos\n'));
    const task = await enqueue('Botón', { pasos: [step({ esfuerzo: 'high', permisos: 'edicion' })], revisarCambios: true });
    await advance();
    expect(await estadoOf(task)).toBe('revision');

    h.adapter.sessions = [{ sessionRef: 's-original', cwd: repo.dir, titulo: 'Botón', ultimaActividad: 1 }];
    const queued = await h.taskService.requestChanges(task.id, '  Cambiá «dos» por «tres».  ');
    expect(queued.estado).toBe('encolada');
    const steps = await h.uow.repos.steps.listByTask(task.id);
    expect(steps.map((s) => [s.orden, s.rol, s.estado, s.instrucciones])).toEqual([
      [1, 'implementar', 'ok', null],
      [2, DIRECT_ROLE, 'pendiente', 'Cambiá «dos» por «tres».'],
    ]);
    // Mismo agente y configuración que el último paso, sobre la sesión que ese paso usó.
    expect(steps[1]).toMatchObject({ agentId: 'fake', modelo: 'fake', esfuerzo: 'high', permisos: 'edicion', sessionRef: 's-original', fork: false });

    h.adapter.script = okRun('s-original', () => repo.write('a.txt', 'uno\ntres\n'));
    await advance();
    const request = h.adapter.requests[1]!;
    expect(request.sessionRef).toBe('s-original');
    expect(request.prompt).toContain('# Cambios pedidos en la revisión de «Botón»');
    expect(request.prompt).toContain('Cambiá «dos» por «tres».');
    expect(request.prompt).toContain('## La tarea original (contexto)');
    expect(request.prompt).toContain('desc Botón');
    expect(request.prompt).toContain('Resultado del paso 1 de 2'); // y lo que hizo el paso anterior
    expect(request.prompt).toContain('+dos');

    expect(await estadoOf(task)).toBe('revision');
    const { runs } = await review(task);
    expect(runs.map((r) => r.paso.instrucciones)).toEqual([null, 'Cambiá «dos» por «tres».']);
    expect(runs[1]!.diff).toContain('+tres');
  });

  it('si el agente ya no lista la sesión del último run, el paso no la fija (va a la vinculada o a una nueva)', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-borrada', () => repo.write('a.txt', 'x\n'));
    const task = await enqueue('Sesión borrada', { revisarCambios: true });
    await advance();
    await h.taskService.requestChanges(task.id, 'cambiá algo');
    expect((await h.uow.repos.steps.listByTask(task.id))[1]!.sessionRef).toBeNull();
    h.adapter.script = okRun('s-nueva', () => repo.write('a.txt', 'y\n'));
    await advance();
    expect(await estadoOf(task)).toBe('revision'); // corrió igual
  });

  it('solo desde Revisión, con un comentario no vacío', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'x\n'));
    const task = await enqueue('Validaciones', { revisarCambios: true });
    await expect(h.taskService.requestChanges(task.id, 'algo')).rejects.toBeInstanceOf(ConflictError); // encolada
    await advance();
    await expect(h.taskService.requestChanges(task.id, '   ')).rejects.toBeInstanceOf(ValidationError);
    expect(await h.uow.repos.steps.listByTask(task.id)).toHaveLength(1); // nada quedó agregado
    await h.taskService.transition(task.id, 'hecha');
    await expect(h.taskService.requestChanges(task.id, 'algo')).rejects.toBeInstanceOf(ConflictError);
  });

  it('si no se puede encolar (el agente ya no está), no queda un paso agregado', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'x\n'));
    const task = await enqueue('Sin agente', { revisarCambios: true });
    await advance();
    h.adapters.delete('fake');
    await expect(h.taskService.requestChanges(task.id, 'cambiá algo')).rejects.toBeInstanceOf(ValidationError);
    expect(await h.uow.repos.steps.listByTask(task.id)).toHaveLength(1);
    expect(await estadoOf(task)).toBe('revision');
  });

  it('«Empezar de nuevo» descarta los cambios pedidos y la revisión arranca vacía', async () => {
    const repo = await setup();
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'x\n'));
    const task = await enqueue('Reinicio', { revisarCambios: true });
    await advance();
    await h.taskService.requestChanges(task.id, 'otra cosa');
    h.adapter.script = okRun('s-1', () => repo.write('a.txt', 'y\n'));
    await advance();
    expect(await estadoOf(task)).toBe('revision');

    await h.taskService.transition(task.id, 'lista');
    expect((await h.uow.repos.steps.listByTask(task.id)).map((s) => [s.rol, s.instrucciones])).toEqual([['implementar', null]]);
    expect((await review(task)).runs).toEqual([]); // los runs viejos ya no son de esta ejecución
  });
});
