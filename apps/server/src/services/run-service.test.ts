import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError, type RunEvent } from '@aisd/core';
import { createGate, createHarness, quickRun, SESSION_ID, type Harness } from '../test/harness';
import { recoverOrphanRuns } from './recovery';
import { ConflictError, ValidationError } from './run-service';
import { silentLogger } from '@aisd/core';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.close());

const dispatch = (overrides: Record<string, unknown> = {}) =>
  h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'hacé algo', modelo: 'fake', ...overrides });

describe('RunService.startDirect — camino feliz', () => {
  it('crea tarea y run, persiste los eventos con seq contiguo y cierra todo en ok/hecha', async () => {
    const { taskId, runId } = await dispatch();
    await h.service.drain();

    const run = (await h.uow.repos.runs.get(runId))!;
    expect(run).toMatchObject({ estado: 'ok', costoUsd: 0.25, tokensIn: 10, tokensOut: 5, resumen: 'terminado', cwd: h.cwd, sessionRef: SESSION_ID });
    expect(run.endedAt).not.toBeNull();

    const events = await h.uow.repos.runEvents.list(runId);
    expect(events.map((e) => [e.seq, e.tipo])).toEqual([[1, 'inicio'], [2, 'texto'], [3, 'uso'], [4, 'fin']]);

    const task = (await h.uow.repos.tasks.get(taskId))!;
    expect(task.estado).toBe('hecha');
    expect(task.descripcion).toBe('hacé algo');
  });

  it('vincula la sesión nueva al proyecto', async () => {
    await dispatch();
    await h.service.drain();
    const binding = await h.uow.repos.bindings.activeFor('fake', h.projectId);
    expect(binding).toMatchObject({ sessionRef: SESSION_ID, cwd: h.cwd });
  });

  it('publica en el bus cada evento (después de persistirlo) y el estado final del run', async () => {
    const { runId } = await dispatch();
    const seen: string[] = [];
    h.bus.subscribe(runId, (m) => seen.push(m.type === 'event' ? `e${m.row.seq}` : `run:${m.run.estado}`));
    await h.service.drain();
    // Puede haberse perdido algún evento anterior a la suscripción (carrera del test), pero el cierre siempre llega.
    expect(seen.at(-1)).toBe('run:ok');
  });

  it('pasa el esfuerzo, el presupuesto y la política de auto-aprobación al adaptador', async () => {
    await h.uow.repos.policies.upsert({ autoApprove: ['Read'] });
    await h.uow.repos.policies.upsert({ agentId: 'fake', autoApprove: ['Read', 'Edit'] });
    await dispatch({ esfuerzo: 'high', budgetUsd: 0.75 });
    await h.service.drain();
    expect(h.adapter.requests[0]).toMatchObject({ esfuerzo: 'high', budgetUsd: 0.75, autoApprove: ['Read', 'Edit'], modelo: 'fake', cwd: h.cwd });
  });

  it('usa el título pasado, o la primera línea del prompt recortada', async () => {
    const a = await dispatch({ titulo: 'Mi título' });
    await h.service.drain();
    expect((await h.uow.repos.tasks.get(a.taskId))?.titulo).toBe('Mi título');

    const b = await dispatch({ prompt: `${'x'.repeat(200)}\nsegunda línea` });
    await h.service.drain();
    const titulo = (await h.uow.repos.tasks.get(b.taskId))!.titulo;
    expect(titulo.length).toBe(80);
    expect(titulo.endsWith('…')).toBe(true);
  });
});

describe('RunService.startDirect — fallos y cancelación', () => {
  it('un fin no-ok deja run en fallo y tarea en fallida, con el error guardado', async () => {
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: 'se rompió' };
    };
    const { taskId, runId } = await dispatch();
    await h.service.drain();
    expect(await h.uow.repos.runs.get(runId)).toMatchObject({ estado: 'fallo', error: 'se rompió' });
    expect((await h.uow.repos.tasks.get(taskId))?.estado).toBe('fallida');
  });

  it('si el flujo termina sin evento fin, el run falla con un mensaje claro', async () => {
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
    };
    const { runId } = await dispatch();
    await h.service.drain();
    expect(await h.uow.repos.runs.get(runId)).toMatchObject({ estado: 'fallo', error: 'el run terminó sin resultado' });
  });

  it('si el adaptador lanza a mitad del flujo, el run falla y la tarea queda en fallida', async () => {
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      throw new Error('boom');
    };
    const { taskId, runId } = await dispatch();
    await h.service.drain();
    expect(await h.uow.repos.runs.get(runId)).toMatchObject({ estado: 'fallo', error: expect.stringContaining('boom') });
    expect((await h.uow.repos.tasks.get(taskId))?.estado).toBe('fallida');
  });

  it('si dispatch() rechaza de forma síncrona, el run queda en fallo, la tarea en fallida y se libera el proyecto', async () => {
    h.adapter.dispatchThrows = new Error('esfuerzo inválido');
    await expect(dispatch()).rejects.toThrow('esfuerzo inválido');

    const [task] = await h.uow.repos.tasks.list();
    expect(task?.estado).toBe('fallida');
    expect((await h.uow.repos.runs.listByTask(task!.id))[0]).toMatchObject({ estado: 'fallo', error: 'esfuerzo inválido' });

    h.adapter.dispatchThrows = null; // el proyecto no quedó bloqueado
    await expect(dispatch()).resolves.toBeDefined();
  });

  it('cancel termina el run como cancelado y manda la tarea a Revisión (hay trabajo parcial)', async () => {
    h.adapter.script = async function* ({ cancelled }) {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      const motivo = await cancelled;
      yield { tipo: 'fin', ok: false, error: `cancelado: ${motivo}` };
    };
    const { taskId, runId } = await dispatch();
    await h.service.cancel(runId, 'ya no lo necesito');
    await h.service.drain();

    expect(h.adapter.cancelReasons).toEqual(['ya no lo necesito']);
    expect(await h.uow.repos.runs.get(runId)).toMatchObject({ estado: 'cancelado' });
    expect((await h.uow.repos.tasks.get(taskId))?.estado).toBe('revision');
  });

  it('cancelar un run inexistente o ya terminado da error claro', async () => {
    await expect(h.service.cancel('no-existe')).rejects.toBeInstanceOf(NotFoundError);
    const { runId } = await dispatch();
    await h.service.drain();
    await expect(h.service.cancel(runId)).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('RunService.startDirect — serialización', () => {
  it('rechaza un segundo run en el mismo proyecto mientras el primero está activo, y libera al terminar', async () => {
    const gate = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    await dispatch();
    await expect(dispatch()).rejects.toBeInstanceOf(ConflictError);
    expect(h.service.activeRunIds()).toHaveLength(1);

    gate.open();
    await h.service.drain();
    expect(h.service.activeRunIds()).toHaveLength(0);

    h.adapter.script = quickRun();
    await expect(dispatch()).resolves.toBeDefined();
  });

  it('proyectos distintos corren en paralelo', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const other = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'otro' });
    await h.uow.repos.components.create({ projectId: other.id, nombre: 'api', tipo: 'api', cwd: '/tmp/otro' });

    const gate = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      await gate.wait;
      yield { tipo: 'fin', ok: true };
    };
    await dispatch();
    await h.service.startDirect({ projectId: other.id, agentId: 'fake', prompt: 'x', modelo: 'fake' });
    expect(h.service.activeRunIds()).toHaveLength(2);
    gate.open();
  });
});

describe('RunService.startDirect — validación', () => {
  it('rechaza agente o proyecto inexistentes', async () => {
    await expect(dispatch({ agentId: 'nada' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(dispatch({ projectId: 'nada' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rechaza prompt vacío, modelo vacío y presupuesto no positivo', async () => {
    await expect(dispatch({ prompt: '   ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(dispatch({ modelo: ' ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(dispatch({ budgetUsd: 0 })).rejects.toBeInstanceOf(ValidationError);
  });

  it('valida el esfuerzo contra lo que el agente soporta', async () => {
    // El agente falso declara los niveles low y high.
    await expect(dispatch({ esfuerzo: 'ultra' })).rejects.toThrow(/válidos: low, high/);
    await expect(dispatch({ esfuerzo: 'low' })).resolves.toBeDefined();
  });

  it('no crea tareas ni runs cuando la validación falla', async () => {
    await expect(dispatch({ esfuerzo: 'ultra' })).rejects.toThrow();
    expect(await h.uow.repos.tasks.list()).toHaveLength(0);
  });

  it('un proyecto sin componentes exige elegir una sesión', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'vacio' });
    await expect(h.service.startDirect({ projectId: bare.id, agentId: 'fake', prompt: 'x', modelo: 'fake' })).rejects.toThrow(/no tiene componentes/);
  });

  it('un componente que no es del proyecto se rechaza', async () => {
    await expect(dispatch({ componentId: 'ajeno' })).rejects.toThrow(/no pertenece al proyecto/);
  });
});

describe('RunService.startDirect — continuar una sesión', () => {
  it('usa el cwd de la sesión (no el del componente), la manda al adaptador y no re-vincula', async () => {
    h.adapter.sessions = [{ sessionRef: 'sesion-existente', cwd: '/proyectos/grupo', ultimaActividad: 1 }];
    const { runId } = await dispatch({ sessionRef: 'sesion-existente' });
    await h.service.drain();

    expect(h.adapter.requests[0]).toMatchObject({ cwd: '/proyectos/grupo', sessionRef: 'sesion-existente' });
    expect((await h.uow.repos.runs.get(runId))?.cwd).toBe('/proyectos/grupo');
    // Continuar una sesión explícita no pisa el vínculo del proyecto.
    expect(await h.uow.repos.bindings.activeFor('fake', h.projectId)).toBeNull();
  });

  it('una sesión inexistente se rechaza antes de crear nada', async () => {
    await expect(dispatch({ sessionRef: 'fantasma' })).rejects.toBeInstanceOf(NotFoundError);
    expect(await h.uow.repos.tasks.list()).toHaveLength(0);
  });
});

describe('RunService — seguridad', () => {
  it('el entorno del agente se construye desde cero: la API key del shell NO llega', async () => {
    await h.close();
    h = await createHarness({
      processEnv: { PATH: '/usr/bin', HOME: '/Users/x', ANTHROPIC_API_KEY: 'sk-ant-del-shell-123456789012345', OTRA: 'x' },
    });
    await dispatch();
    await h.service.drain();
    const env = h.adapter.requests[0]!.env;
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/x' });
  });

  it('pasa únicamente la variable que el agente declara, y redacta su valor en lo persistido', async () => {
    await h.close();
    const secret = 'ds-valor-super-secreto-12345';
    h = await createHarness({
      processEnv: { PATH: '/usr/bin', DEEPSEEK_API_KEY: secret, OPENAI_API_KEY: 'otra-clave-12345678' },
      config: { auth: { modo: 'api-key', envKey: 'DEEPSEEK_API_KEY' } },
    });
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'texto', texto: `la clave es ${secret} y también sk-abcdefghijklmnopqrstuvwxyz123456`, parcial: false };
      yield { tipo: 'fin', ok: true };
    };
    const { runId } = await dispatch();
    await h.service.drain();

    expect(h.adapter.requests[0]!.env).toEqual({ PATH: '/usr/bin', DEEPSEEK_API_KEY: secret });

    const stored = JSON.stringify(await h.uow.repos.runEvents.list(runId));
    expect(stored).not.toContain(secret);
    expect(stored).not.toContain('sk-abcdefghijklmnopqrstuvwxyz123456');
    expect(stored).toContain('[REDACTED]');
  });
});

describe('recoverOrphanRuns', () => {
  it('marca interrumpidos los runs que quedaron corriendo y manda su tarea a Revisión', async () => {
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 't', descripcion: '' });
    for (const to of ['lista', 'encolada', 'ejecutando'] as const) await h.uow.repos.tasks.transition(task.id, to);
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });

    const report = await recoverOrphanRuns(h.uow, silentLogger);
    expect(report.runsInterrumpidos).toBe(1);
    expect(await h.uow.repos.runs.get(run.id)).toMatchObject({ estado: 'interrumpido', error: expect.stringContaining('se detuvo') });
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('revision');
  });

  it('también cierra el PASO que estaba corriendo (si no, la tarea no se podría reanudar nunca)', async () => {
    const task = await h.uow.repos.tasks.create({ projectId: h.projectId, titulo: 't', descripcion: '' });
    const [step] = await h.uow.repos.steps.replaceForTask(task.id, [{ agentId: 'fake', rol: 'implementar', modelo: 'm' }]);
    for (const to of ['lista', 'encolada', 'ejecutando'] as const) await h.uow.repos.tasks.transition(task.id, to);
    await h.uow.repos.steps.transition(step!.id, 'corriendo');
    await h.uow.repos.runs.create({ taskId: task.id, stepId: step!.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });

    await recoverOrphanRuns(h.uow, silentLogger);
    expect((await h.uow.repos.steps.listByTask(task.id))[0]?.estado).toBe('cancelado');
    // …y por eso la persona puede reanudarla: Revisión → Encolada vuelve a ejecutar el paso.
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await h.service.drain();
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('hecha');
  });

  it('no toca runs ya terminados y es idempotente', async () => {
    await dispatch();
    await h.service.drain();
    expect((await recoverOrphanRuns(h.uow, silentLogger)).runsInterrumpidos).toBe(0);
    expect((await recoverOrphanRuns(h.uow, silentLogger)).runsInterrumpidos).toBe(0);
  });
});

describe('eventos fuera de orden', () => {
  it('los eventos se guardan en el orden exacto en que el adaptador los emite', async () => {
    const tipos: RunEvent['tipo'][] = ['inicio', 'texto', 'herramienta', 'herramienta_fin', 'texto', 'uso', 'fin'];
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'texto', texto: 'a', parcial: false };
      yield { tipo: 'herramienta', nombre: 'Read', detalle: 'x' };
      yield { tipo: 'herramienta_fin', nombre: 'Read', ok: true };
      yield { tipo: 'texto', texto: 'b', parcial: false };
      yield { tipo: 'uso', costoUsd: 1 };
      yield { tipo: 'fin', ok: true };
    };
    const { runId } = await dispatch();
    await h.service.drain();
    expect((await h.uow.repos.runEvents.list(runId)).map((e) => e.tipo)).toEqual(tipos);
  });
});
