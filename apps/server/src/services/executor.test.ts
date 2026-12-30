import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InvalidTransitionError, type RunEvent } from '@aisd/core';
import { createGate, createHarness, SESSION_ID, waitFor, type Harness } from '../test/harness';
import { TIMEOUT_ERROR, classifyOutcome } from './executor';

describe('classifyOutcome', () => {
  it('ok limpio → hecha', () => {
    expect(classifyOutcome({ ok: true, cancelled: false, denegaciones: 0 })).toEqual({ run: 'ok', step: 'ok', task: 'hecha' });
  });

  it('ok pero con permisos denegados → Revisión (el agente pudo no terminar lo pedido)', () => {
    expect(classifyOutcome({ ok: true, cancelled: false, denegaciones: 2 })).toEqual({ run: 'ok', step: 'ok', task: 'revision' });
  });

  it('cancelado (por la persona, presupuesto o apagado) → Revisión: hay trabajo parcial que mirar', () => {
    expect(classifyOutcome({ ok: false, cancelled: true, denegaciones: 0 })).toEqual({ run: 'cancelado', step: 'cancelado', task: 'revision' });
  });

  it('tiempo excedido → fallo pero la tarea va a Revisión (también deja trabajo parcial)', () => {
    expect(classifyOutcome({ ok: false, error: TIMEOUT_ERROR, cancelled: false, denegaciones: 0 })).toEqual({ run: 'fallo', step: 'fallo', task: 'revision' });
  });

  it('ok limpio en una tarea que pide revisión → Revisión; entre pasos sigue a la cola', () => {
    expect(classifyOutcome({ ok: true, cancelled: false, denegaciones: 0, revisar: true })).toEqual({ run: 'ok', step: 'ok', task: 'revision' });
    expect(classifyOutcome({ ok: true, cancelled: false, denegaciones: 0, revisar: true, hasNext: true }).task).toBe('encolada');
    expect(classifyOutcome({ ok: true, cancelled: false, denegaciones: 0, revisar: false }).task).toBe('hecha');
    expect(classifyOutcome({ ok: false, error: 'x', cancelled: false, denegaciones: 0, revisar: true }).task).toBe('fallida'); // un fallo sigue siendo fallo
  });

  it('cualquier otro fallo → fallida', () => {
    expect(classifyOutcome({ ok: false, error: 'se rompió', cancelled: false, denegaciones: 0 })).toEqual({ run: 'fallo', step: 'fallo', task: 'fallida' });
  });

  it('la cancelación gana sobre el error del agente (un run cancelado casi siempre termina con un error)', () => {
    expect(classifyOutcome({ ok: false, error: 'AbortError', cancelled: true, denegaciones: 0 }).run).toBe('cancelado');
  });
});

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.close());

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
async function enqueue(titulo = 'Tarea', stepOverrides: Record<string, unknown> = {}) {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: 'detalle', paso: { ...paso, ...stepOverrides } });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}
const runOf = async (taskId: string) => (await h.uow.repos.runs.listByTask(taskId)).at(-1)!;

describe('RunExecutor — ciclo de vida', () => {
  it('un run exitoso deja run ok, paso ok y tarea hecha, con costo y eventos persistidos', async () => {
    const task = await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();

    const run = await runOf(task.id);
    expect(run).toMatchObject({ estado: 'ok', costoUsd: 0.25, tokensIn: 10, tokensOut: 5, sessionRef: SESSION_ID });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('hecha');
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.estado).toBe('ok');
    expect((await h.uow.repos.runEvents.list(run.id)).map((e) => e.tipo)).toEqual(['inicio', 'texto', 'uso', 'fin']);
  });

  it('mientras corre: tarea ejecutando, paso corriendo, run corriendo y registrado como activo', async () => {
    const gate = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    const task = await enqueue();
    await h.worker.tick();

    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('ejecutando');
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.estado).toBe('corriendo');
    expect((await runOf(task.id)).estado).toBe('corriendo');
    expect(h.runtime.active.findByTask(task.id)).toBeDefined();

    gate.open();
    await h.runtime.executor.drain();
    expect(h.runtime.active.size).toBe(0);
  });

  it('un fallo deja run fallo, paso fallo y tarea fallida con el error', async () => {
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: 'tests rojos' };
    };
    const task = await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await runOf(task.id)).toMatchObject({ estado: 'fallo', error: 'tests rojos' });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('fallida');
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.estado).toBe('fallo');
  });
});

describe('RunExecutor — presupuesto genérico', () => {
  const costly = (costoUsd: number) =>
    async function* ({ cancelled }: { cancelled: Promise<string> }): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'uso', costoUsd };
      const motivo = await Promise.race([cancelled, new Promise<string>((resolve) => setTimeout(() => resolve(''), 300))]);
      yield { tipo: 'fin', ok: motivo === '', ...(motivo === '' ? {} : { error: motivo }) };
    };

  it('cancela el run cuando el costo informado supera el presupuesto, aunque el agente no tenga tope nativo', async () => {
    h.adapter.script = costly(0.9);
    const task = await enqueue('Cara', { budgetUsd: 0.5 });
    await h.worker.tick();
    await h.runtime.executor.drain();

    expect(h.adapter.cancelReasons).toEqual(['presupuesto excedido ($0.5)']);
    const run = await runOf(task.id);
    expect(run).toMatchObject({ estado: 'cancelado', error: 'cancelado: presupuesto excedido ($0.5)', costoUsd: 0.9 });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('revision');
  });

  it('no cancela si el costo está dentro del presupuesto, ni sin presupuesto', async () => {
    h.adapter.script = costly(0.4);
    const within = await enqueue('Dentro', { budgetUsd: 0.5 });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.cancelReasons).toEqual([]);
    expect(await runOf(within.id)).toMatchObject({ estado: 'ok' });

    h.adapter.script = costly(99);
    const none = await enqueue('Sin tope');
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.cancelReasons).toEqual([]);
    expect(await runOf(none.id)).toMatchObject({ estado: 'ok' });
  });

  it('el costo exacto igual al presupuesto NO lo excede', async () => {
    h.adapter.script = costly(0.5);
    await enqueue('Justo', { budgetUsd: 0.5 });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.cancelReasons).toEqual([]);
  });
});

describe('RunExecutor — sesiones y fork', () => {
  it('una sesión NUEVA queda vinculada al proyecto', async () => {
    await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await h.uow.repos.bindings.activeFor('fake', h.projectId)).toMatchObject({ sessionRef: SESSION_ID, cwd: h.cwd });
  });

  it('continuar una sesión vinculada NO crea otro vínculo y manda sessionRef/cwd de la sesión', async () => {
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'vinculada', cwd: '/grupo' });
    await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]).toMatchObject({ sessionRef: 'vinculada', cwd: '/grupo' });
    expect(h.adapter.requests[0]!.fork).toBeUndefined();
    expect((await h.uow.repos.bindings.listByProject(h.projectId))).toHaveLength(1);
  });

  it('en fork: manda fork=true, y la copia NO reemplaza al vínculo del proyecto', async () => {
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'original', cwd: '/grupo' });
    const task = await enqueue('Copia', { fork: true });
    await h.worker.tick();
    await h.runtime.executor.drain();

    expect(h.adapter.requests[0]).toMatchObject({ sessionRef: 'original', fork: true });
    expect((await h.uow.repos.bindings.activeFor('fake', h.projectId))?.sessionRef).toBe('original'); // sigue la original
    expect((await runOf(task.id)).sessionRef).toBe(SESSION_ID); // el run registra la sesión REAL usada (la copia)
  });

  it('fork sin ninguna sesión que copiar se ignora (es una sesión nueva normal)', async () => {
    await enqueue('Sin origen', { fork: true });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.fork).toBeUndefined();
    expect(await h.uow.repos.bindings.activeFor('fake', h.projectId)).not.toBeNull(); // y sí se vincula, como cualquier sesión nueva
  });
});

describe('RunExecutor — atomicidad y errores', () => {
  it('si la tarea cambió entre la decisión y el lanzamiento, NO se crea ningún run ni se toca el paso', async () => {
    const task = await enqueue();
    const [step] = await h.uow.repos.steps.listByTask(task.id);
    await h.taskService.transition(task.id, 'lista'); // la persona la desencola justo antes de que arranque

    await expect(
      h.runtime.executor.launch({
        task: (await h.uow.repos.tasks.get(task.id))!,
        step: step!,
        entry: h.adapters.get('fake')!,
        target: { cwd: h.cwd, sessionRef: null, claveSerializacion: 'k', origen: 'componente' },
        proyectoNombre: 'p',
        prompt: 'x',
        modelo: 'fake',
        esfuerzo: null,
        budgetUsd: null,
        autoApprove: [],
        env: {},
        knownSecrets: [],
        fork: false,
        permisos: null,
        interactive: false,
      }),
    ).rejects.toBeInstanceOf(InvalidTransitionError);

    expect(await h.uow.repos.runs.listByTask(task.id)).toHaveLength(0);
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.estado).toBe('pendiente');
    expect(h.runtime.active.size).toBe(0);
  });

  it('dispatch que lanza de forma síncrona: run en fallo, tarea fallida y NADA queda activo', async () => {
    h.adapter.dispatchThrows = new Error('esfuerzo inválido');
    const task = await enqueue();
    await h.worker.tick(); // el worker captura el error: no tira abajo la cola
    expect((await runOf(task.id))).toMatchObject({ estado: 'fallo', error: 'esfuerzo inválido' });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('fallida');
    expect(h.runtime.active.size).toBe(0);
  });

  it('cancel de un run inexistente devuelve false (no explota)', async () => {
    expect(await h.runtime.executor.cancel('no-existe', 'x')).toBe(false);
  });

  it('una tarea sin destino deja un run fallido con el MOTIVO (no desaparece en silencio)', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'sin-componentes' });
    const task = await h.taskService.create({ projectId: bare.id, titulo: 'Huérfana', descripcion: '', paso });
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: bare.id, sessionRef: 's', cwd: '/g' });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.uow.repos.bindings.deactivate((await h.uow.repos.bindings.activeFor('fake', bare.id))!.id); // se pierde el destino tras encolar

    await h.worker.tick();
    const run = await runOf(task.id);
    expect(run).toMatchObject({ estado: 'fallo', error: expect.stringMatching(/no tiene componentes/) });
    expect((await h.uow.repos.runEvents.list(run.id))[0]?.payload).toMatchObject({ tipo: 'fin', ok: false });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('fallida');
    await waitFor(() => h.runtime.active.size === 0);
  });
});
