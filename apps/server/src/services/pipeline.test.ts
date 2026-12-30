import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { silentLogger, type NewStep, type RunEvent, type Task, templatesFrom } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { FakeAdapter, createHarness, waitFor, type Harness, type Script } from '../test/harness';
import { RunArtifacts } from './run-artifacts';
import { recoverOrphanRuns } from './recovery';

let h: Harness;
afterEach(() => h?.close());

type RepoFixture = ReturnType<typeof makeRepo>;

async function setup(options: { repo?: RepoFixture | null; artifacts?: boolean } = {}) {
  const repo = options.repo === undefined ? makeRepo({ 'a.txt': 'uno\n' }) : options.repo;
  const artifactsDir = options.artifacts === false ? undefined : await mkdtemp(join(tmpdir(), 'aisd-pipe-'));
  h = await createHarness({ ...(repo === null ? {} : { cwd: repo.dir }), ...(artifactsDir === undefined ? {} : { artifactsDir }) });
  const second = new FakeAdapter('fake2');
  h.adapters.set('fake2', { adapter: second, config: { ...h.adapters.get('fake')!.config, id: 'fake2' } });
  await h.uow.repos.roleTemplates.insertMissing(templatesFrom({ implementar: 'Tarea: {{titulo}}\n\n{{descripcion}}', revisar: 'Revisá: {{titulo}}\n\n{{handoff}}' }));
  return { repo, second, artifactsDir };
}

const step = (agentId: string, rol: string, extra: Partial<NewStep> = {}): NewStep => ({ agentId, rol, modelo: 'fake', ...extra });

async function enqueue(titulo: string, pasos: NewStep[]): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: `desc ${titulo}`, pasos });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

const okRun = (resumen: string, edit?: () => void): Script =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: `s-${resumen}`, modelo: 'fake' };
    edit?.();
    yield { tipo: 'fin', ok: true, resumen };
  };

/** Avanza la cola un paso y espera a que el run termine. */
async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

const taskOf = async (t: Task) => (await h.uow.repos.tasks.get(t.id))!;
const stepsOf = async (t: Task) => (await h.uow.repos.steps.listByTask(t.id)).map((s) => s.estado);

describe('pipeline de varios pasos', () => {
  it('claude(implementar) → otro agente(revisar): el segundo recibe resumen, archivos y diff del primero', async () => {
    const { repo, second } = await setup();
    h.adapter.script = okRun('Agregué la línea dos', () => repo!.write('a.txt', 'uno\ndos\n'));
    const task = await enqueue('Mi tarea', [step('fake', 'implementar'), step('fake2', 'revisar')]);

    await advance();
    // Entre pasos la tarea vuelve a la cola, con el primero ok y el segundo pendiente.
    expect((await taskOf(task)).estado).toBe('encolada');
    expect(await stepsOf(task)).toEqual(['ok', 'pendiente']);
    expect(second.requests).toHaveLength(0);

    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
    expect(await stepsOf(task)).toEqual(['ok', 'ok']);

    const prompt = second.requests[0]!.prompt;
    expect(prompt).toContain('Revisá: Mi tarea');
    expect(prompt).toContain('Resultado del paso 1 de 2 (implementar, fake)');
    expect(prompt).toContain('Agregué la línea dos');
    expect(prompt).toContain('- M a.txt');
    expect(prompt).toContain('+dos');
    expect(h.adapter.requests[0]!.prompt).not.toContain('Resultado del paso'); // el primer paso no recibe handoff

    const runs = await h.uow.repos.runs.listByTask(task.id);
    expect(runs.map((r) => [r.agentId, r.estado])).toEqual([['fake', 'ok'], ['fake2', 'ok']]);
    expect(runs[0]!.gitBaseRef).toContain(repo!.dir); // la foto previa quedó registrada
  });

  it('un cambio grande llega TRUNCADO al tope, con la ruta del diff completo en disco', async () => {
    const { repo, second } = await setup();
    await h.settings.update({ handoffMaxLineas: 40 });
    h.adapter.script = okRun('cambio enorme', () => repo!.write('grande.txt', Array.from({ length: 8_000 }, (_, i) => `fila ${i}`).join('\n') + '\n'));
    const task = await enqueue('Grande', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    await advance();

    const prompt = second.requests[0]!.prompt;
    expect(prompt).toMatch(/primeras 40 de 80\d\d líneas/);
    expect(prompt).not.toContain('fila 7999');
    const path = /El diff completo está en: (\S+)/.exec(prompt)![1]!;
    const full = await (await import('node:fs/promises')).readFile(path, 'utf8');
    expect(full).toContain('fila 7999'); // lo recortado del prompt sí está completo en el archivo
    expect(prompt.length).toBeLessThan(3_000);
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('un paso cuyo rol no usa {{handoff}} igual recibe lo del anterior (revisar → implementar)', async () => {
    const { repo } = await setup();
    h.adapter.script = okRun('Hallazgo: falta validar la entrada', () => repo!.write('nota.txt', 'x'));
    const second = h.adapters.get('fake2')!.adapter as FakeAdapter;
    second.script = okRun('arreglado');
    await enqueue('Ciclo', [step('fake', 'revisar'), step('fake2', 'implementar')]);
    await advance();
    await advance();
    const prompt = second.requests[0]!.prompt;
    expect(prompt).toContain('Tarea: Ciclo'); // la plantilla de implementar
    expect(prompt).toContain('Hallazgo: falta validar la entrada'); // y lo del paso anterior, agregado al final
  });

  it('la continuación conserva su lugar en la cola: otra tarea del proyecto no se cuela entre los pasos', async () => {
    await setup();
    const order: string[] = [];
    const tag: Script = async function* (ctx) {
      order.push(ctx.request.prompt.split('\n')[0]!);
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: true, resumen: 'ok' };
    };
    h.adapter.script = tag;
    (h.adapters.get('fake2')!.adapter as FakeAdapter).script = tag;
    await enqueue('A', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await enqueue('B', [step('fake', 'implementar')]);

    for (let i = 0; i < 3; i++) await advance();
    expect(order).toEqual(['Tarea: A', 'Revisá: A', 'Tarea: B']);
  });

  it('paso 1 falla → tarea fallida, paso 2 saltado; reintentar vuelve a empezar desde el paso 1', async () => {
    await setup();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: 'se rompió' };
    };
    const task = await enqueue('Falla', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    expect((await taskOf(task)).estado).toBe('fallida');
    expect(await stepsOf(task)).toEqual(['fallo', 'saltado']);

    h.adapter.script = okRun('ahora sí');
    await h.taskService.transition(task.id, 'encolada');
    expect(await stepsOf(task)).toEqual(['pendiente', 'pendiente']); // el reintento deja todo listo para reanudar
    await advance();
    await advance();
    expect(await stepsOf(task)).toEqual(['ok', 'ok']);
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('paso 2 falla → el reintento reanuda SOLO en el paso 2 (el 1 no se repite) y conserva el handoff', async () => {
    const { repo, second } = await setup();
    h.adapter.script = okRun('primero hecho', () => repo!.write('a.txt', 'uno\ncambio\n'));
    second.script = async function* () {
      yield { tipo: 'inicio', sessionRef: 's2', modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: 'timeout del proveedor' };
    };
    const task = await enqueue('Retoma', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('fallida');
    expect(await stepsOf(task)).toEqual(['ok', 'fallo']);

    second.script = okRun('revisado');
    await h.taskService.transition(task.id, 'encolada');
    expect(await stepsOf(task)).toEqual(['ok', 'pendiente']);
    await advance();

    expect(h.adapter.requests).toHaveLength(1); // el paso 1 NO volvió a correr
    expect(second.requests).toHaveLength(2);
    expect(second.requests[1]!.prompt).toContain('primero hecho'); // y el reintento recibió el handoff original
    expect(second.requests[1]!.prompt).toContain('+cambio');
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('cancelar durante el paso 1 → Revisión y el resto del pipeline queda saltado', async () => {
    await setup();
    h.adapter.script = async function* (ctx) {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      const motivo = await ctx.cancelled;
      yield { tipo: 'fin', ok: false, error: motivo };
    };
    const task = await enqueue('Cancelar', [step('fake', 'implementar'), step('fake2', 'revisar'), step('fake2', 'tests')]);
    await h.worker.tick();
    await waitFor(() => h.runtime.active.size === 1);
    await h.service.cancel(h.runtime.active.list()[0]!.runId, 'basta');
    await h.runtime.executor.drain();
    expect((await taskOf(task)).estado).toBe('revision');
    expect(await stepsOf(task)).toEqual(['cancelado', 'saltado', 'saltado']);
  });

  it('un paso ok con permisos denegados detiene el pipeline en Revisión', async () => {
    await setup();
    h.adapter.script = async function* (ctx) {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      const run = (await h.uow.repos.runs.listByEstado('corriendo'))[0]!;
      await h.uow.repos.runs.addDenegacion(run.id);
      void ctx;
      yield { tipo: 'fin', ok: true, resumen: 'a medias' };
    };
    const task = await enqueue('Denegado', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    expect(await stepsOf(task)).toEqual(['ok', 'saltado']);
  });

  it('un directorio que no es un repositorio git: el handoff lo dice, sin fallar', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aisd-sin-git-'));
    await writeFile(join(dir, 'x.txt'), 'x');
    const { second } = await setup({ repo: null });
    await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'extra', tipo: 'otro', cwd: dir });
    h.adapter.script = okRun('hice cosas');
    await enqueue('Sin git', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    await advance();
    // No dice «no modificó nada» (no lo sabe): dice qué carpeta no se pudo medir.
    expect(second.requests[0]!.prompt).toMatch(new RegExp(`No se pudieron medir los cambios en [^\\n]*${dir}[^\\n]*: no son? un repositorio git propio`));
    expect(second.requests[0]!.prompt).not.toContain('no modificó ningún archivo');
  });

  it('sin carpeta de artefactos el pipeline funciona igual, solo que sin diff', async () => {
    const { second } = await setup({ artifacts: false });
    h.adapter.script = okRun('listo');
    const task = await enqueue('Sin artefactos', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    await advance();
    expect(second.requests[0]!.prompt).toContain('listo');
    expect(second.requests[0]!.prompt).toContain('No hay información sobre los archivos');
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('un agente por paso, cada uno con su modelo y esfuerzo', async () => {
    const { second } = await setup();
    h.adapter.script = okRun('a');
    second.script = okRun('b');
    await enqueue('Mixto', [step('fake', 'implementar', { esfuerzo: 'high' }), { agentId: 'fake2', rol: 'revisar', modelo: 'otro-modelo', esfuerzo: 'low' }]);
    await advance();
    await advance();
    expect(h.adapter.requests[0]).toMatchObject({ modelo: 'fake', esfuerzo: 'high' });
    expect(second.requests[0]).toMatchObject({ modelo: 'otro-modelo', esfuerzo: 'low' });
  });

  it('una tarea de un solo paso sigue yendo directo a hecha (sin pasar por encolada)', async () => {
    await setup();
    h.adapter.script = okRun('solo');
    const task = await enqueue('Simple', [step('fake', 'implementar')]);
    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('el tablero muestra todos los pasos con su estado y el paso actual', async () => {
    await setup();
    h.adapter.script = okRun('a');
    await enqueue('Tablero', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    await advance();
    const [card] = await h.taskService.board();
    expect(card!.pasos.map((p) => [p.orden, p.rol, p.estado])).toEqual([[1, 'implementar', 'ok'], [2, 'revisar', 'pendiente']]);
    expect(card!.paso).toMatchObject({ agentId: 'fake2', rol: 'revisar' }); // el actual es el primero no terminado
    expect(card!.totalPasos).toBe(2);
  });

  it('la recuperación tras un crash en el paso 1 deja el resto saltado y la tarea en Revisión', async () => {
    await setup();
    const task = await enqueue('Crash', [step('fake', 'implementar'), step('fake2', 'revisar')]);
    const steps = await h.uow.repos.steps.listByTask(task.id);
    // Se simula el estado que deja un kill -9: tarea ejecutando, paso 1 corriendo, run corriendo.
    await h.uow.repos.tasks.transition(task.id, 'ejecutando');
    await h.uow.repos.steps.transition(steps[0]!.id, 'corriendo');
    await h.uow.repos.runs.create({ taskId: task.id, stepId: steps[0]!.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    await recoverOrphanRuns(h.uow, silentLogger);
    expect((await taskOf(task)).estado).toBe('revision');
    expect(await stepsOf(task)).toEqual(['cancelado', 'saltado']);
  });
});

describe('validación del pipeline', () => {
  it('rechaza más de 10 pasos, indica cuál paso falla y no acepta paso y pasos juntos', async () => {
    await setup();
    const base = { projectId: h.projectId, titulo: 't', descripcion: '' };
    await expect(h.taskService.create({ ...base, pasos: Array.from({ length: 11 }, () => step('fake', 'implementar')) })).rejects.toThrow(/máximo 10/);
    await expect(h.taskService.create({ ...base, pasos: [step('fake', 'implementar'), step('nada', 'revisar')] })).rejects.toThrow(/Paso 2: .*nada/);
    await expect(h.taskService.create({ ...base, paso: step('fake', 'implementar'), pasos: [step('fake', 'implementar')] })).rejects.toThrow(/no los dos/);
  });

  it('editar los pasos de una tarea ya ejecutada la reconfigura desde cero', async () => {
    await setup();
    h.adapter.script = okRun('a');
    const task = await enqueue('Edita', [step('fake', 'implementar')]);
    await advance();
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.update(task.id, { pasos: [step('fake', 'implementar'), step('fake2', 'revisar')] });
    expect(await stepsOf(task)).toEqual(['pendiente', 'pendiente']);
  });
});

describe('RunArtifacts + poda', () => {
  it('la retención borra el diff en disco de los runs compactados (el run queda, con su prompt y su respuesta)', async () => {
    const { repo, artifactsDir } = await setup();
    h.adapter.script = okRun('a', () => repo!.write('a.txt', 'cambio\n'));
    const task = await enqueue('Poda', [step('fake', 'implementar')]);
    await advance();
    const run = (await h.uow.repos.runs.listByTask(task.id))[0]!;
    const store = new RunArtifacts(artifactsDir!);
    expect(await store.load(run.id)).not.toBeNull();

    h.db.clock.advance(40 * 86_400_000);
    const { compactOldRuns } = await import('./retention');
    await compactOldRuns({ uow: h.uow, settings: h.settings, logger: silentLogger, artifacts: store, now: () => h.db.clock.now() });
    const kept = await h.uow.repos.runs.get(run.id);
    expect(kept?.compactadaAt).toEqual(expect.any(Number));
    expect(kept?.prompt).toContain('Poda');
    expect(await store.load(run.id)).toBeNull();
  });
});

describe('GET /runs/:id/changes con artefactos reales', () => {
  it('devuelve los archivos, el diff recortado al pedido y si estaba truncado', async () => {
    const { repo } = await setup();
    h.adapter.script = okRun('a', () => repo!.write('grande.txt', Array.from({ length: 500 }, (_, i) => `fila ${i}`).join('\n') + '\n'));
    const task = await enqueue('Cambios', [step('fake', 'implementar')]);
    await advance();
    const run = (await h.uow.repos.runs.listByTask(task.id))[0]!;

    const { buildApp } = await import('../http/app');
    const app = await buildApp(h.appDeps(8040));
    const res = await app.inject({ method: 'GET', url: `/api/v1/runs/${run.id}/changes?lineas=30`, headers: { host: '127.0.0.1:8040' } });
    const body = res.json();
    expect(body.cambios.repos[0].archivos).toEqual([{ estado: 'A', ruta: 'grande.txt' }]);
    expect(body.diff.split('\n')).toHaveLength(30);
    expect(body.truncado).toBe(true);
    const full = await app.inject({ method: 'GET', url: `/api/v1/runs/${run.id}/changes?lineas=5000`, headers: { host: '127.0.0.1:8040' } });
    expect(full.json().truncado).toBe(false);
    await app.close();
  });
});
