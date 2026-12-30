import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DispatchRequest, Run, Task } from '@aisd/core';
import { createGate, createHarness, SESSION_ID, waitFor, type Harness, type ScriptContext } from '../test/harness';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.close());

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };

async function addProject(nombre: string) {
  const domain = (await h.uow.repos.domains.list())[0]!;
  const project = await h.uow.repos.projects.create({ domainId: domain.id, nombre });
  await h.uow.repos.components.create({ projectId: project.id, nombre: 'api', tipo: 'api', cwd: `/tmp/${nombre}` });
  return project.id;
}

async function enqueue(titulo: string, options: { projectId?: string; step?: Record<string, unknown> } = {}): Promise<Task> {
  const task = await h.taskService.create({ projectId: options.projectId ?? h.projectId, titulo, descripcion: titulo, paso: { ...paso, ...options.step } });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10); // enqueuedAt estrictamente creciente: el FIFO no depende de empates
  return task;
}

/** Un guion que bloquea cada tarea en su propia compuerta (se identifican por el título, que viaja en el prompt). */
function gatedScript() {
  const gates = new Map<string, ReturnType<typeof createGate>>();
  const started: string[] = [];
  const titleOf = (ctx: ScriptContext) => ctx.request.prompt.split('\n')[0]!.replace('Tarea: ', '').trim();
  h.adapter.script = async function* (ctx) {
    const title = titleOf(ctx);
    started.push(title);
    if (!gates.has(title)) gates.set(title, createGate());
    yield { tipo: 'inicio', sessionRef: `sesion-${title}`, modelo: 'fake' };
    // Un agente real respeta la cancelación; si el guion de prueba no, el apagado se quedaría esperando.
    const cancelado = await Promise.race([gates.get(title)!.wait.then(() => null), ctx.cancelled]);
    yield cancelado === null ? { tipo: 'fin', ok: true } : { tipo: 'fin', ok: false, error: cancelado };
  };
  return {
    started,
    release: (title: string) => {
      if (!gates.has(title)) gates.set(title, createGate());
      gates.get(title)!.open();
    },
  };
}

const estadoDe = async (task: Task) => (await h.uow.repos.tasks.get(task.id))!.estado;
const activos = () => h.runtime.active.list().map((r) => r.titulo).sort();
const lastRun = async (task: Task): Promise<Run> => (await h.uow.repos.runs.listByTask(task.id)).at(-1)!;

describe('Worker — locks y orden (criterio F4: 5 tareas en 2 proyectos)', () => {
  it('lanza una tarea por proyecto a la vez, en orden FIFO, y avanza al liberarse cada proyecto', async () => {
    const p2 = await addProject('segundo');
    const script = gatedScript();
    const [a1, a2, a3] = [await enqueue('a1'), await enqueue('a2'), await enqueue('a3')];
    const [b1, b2] = [await enqueue('b1', { projectId: p2 }), await enqueue('b2', { projectId: p2 })];

    await h.worker.tick();
    expect(activos()).toEqual(['a1', 'b1']); //  un run por proyecto; los demás esperan
    expect(await estadoDe(a2)).toBe('encolada');
    expect(await estadoDe(b2)).toBe('encolada');

    script.release('a1');
    await waitFor(async () => (await estadoDe(a1)) === 'hecha');
    await h.worker.tick();
    expect(activos()).toEqual(['a2', 'b1']);

    script.release('b1');
    await waitFor(async () => (await estadoDe(b1)) === 'hecha');
    await h.worker.tick();
    expect(activos()).toEqual(['a2', 'b2']);

    script.release('a2');
    script.release('b2');
    await waitFor(async () => (await estadoDe(a2)) === 'hecha' && (await estadoDe(b2)) === 'hecha');
    await h.worker.tick();
    expect(activos()).toEqual(['a3']);
    script.release('a3');
    await h.runtime.executor.drain();

    expect(script.started).toEqual(['a1', 'b1', 'a2', 'b2', 'a3']); // el orden exacto de arranque
    for (const t of [a1, a2, a3, b1, b2]) expect(await estadoDe(t)).toBe('hecha');
  });

  it('NUNCA hay dos runs activos en el mismo proyecto, ni dos en la misma sesión (verificado en cada instante)', async () => {
    const p2 = await addProject('segundo');
    const p3 = await addProject('tercero');
    // Los tres proyectos comparten la MISMA sesión vinculada (sesión de grupo).
    for (const id of [h.projectId, p2, p3]) await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: id, sessionRef: 'grupo', cwd: '/grupo' });

    let maxPorProyecto = 0;
    let maxPorSesion = 0;
    let concurrent = 0;
    let maxConcurrent = 0;
    h.adapter.script = async function* (ctx) {
      concurrent++;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      const activas = h.runtime.active.list();
      const byProject = new Map<string, number>();
      for (const r of activas) byProject.set(r.projectId, (byProject.get(r.projectId) ?? 0) + 1);
      maxPorProyecto = Math.max(maxPorProyecto, ...byProject.values());
      maxPorSesion = Math.max(maxPorSesion, activas.filter((r) => r.sessionKey === 'fake:grupo').length);
      yield { tipo: 'inicio', sessionRef: 'grupo', modelo: 'fake' };
      await new Promise((resolve) => setTimeout(resolve, 15));
      concurrent--;
      void ctx;
      yield { tipo: 'fin', ok: true };
    };

    const tasks: Task[] = [];
    for (let i = 0; i < 4; i++) for (const p of [h.projectId, p2, p3]) tasks.push(await enqueue(`t${tasks.length}`, { projectId: p }));

    h.worker.start();
    await waitFor(async () => (await Promise.all(tasks.map(estadoDe))).every((e) => e === 'hecha'), 8_000, 'que terminen las 12 tareas');
    expect(maxPorProyecto).toBe(1);
    expect(maxPorSesion).toBe(1);
    expect(maxConcurrent).toBe(1); // al compartir sesión, TODO es secuencial aunque haya cupo
  });

  it('el FIFO es por enqueuedAt, no por el orden de creación', async () => {
    const script = gatedScript();
    const p2 = await addProject('segundo');
    const creadaPrimero = await h.taskService.create({ projectId: h.projectId, titulo: 'creada primero', descripcion: '', paso });
    const creadaSegundo = await h.taskService.create({ projectId: p2, titulo: 'creada segundo', descripcion: '', paso });
    for (const t of [creadaPrimero, creadaSegundo]) await h.taskService.transition(t.id, 'lista');
    await h.settings.update({ paralelismo: 1 });

    await h.taskService.transition(creadaSegundo.id, 'encolada'); // se encola primero
    h.db.clock.advance(10);
    await h.taskService.transition(creadaPrimero.id, 'encolada');

    await h.worker.tick();
    expect(script.started).toEqual(['creada segundo']);
  });
});

describe('Worker — despacho directo y cola comparten candados', () => {
  it('un despacho directo y una pasada del worker simultáneos sobre el mismo proyecto: arranca UNO solo', async () => {
    const script = gatedScript();
    const queued = await enqueue('encolada');

    const direct = h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'Tarea: directa', modelo: 'fake' });
    const results = await Promise.allSettled([h.worker.tick(), direct]);

    expect(activos()).toHaveLength(1); // jamás dos runs en el mismo proyecto
    const directResult = results[1]!;
    expect(directResult.status).toBe('rejected'); // la encolada estaba antes en el FIFO: el directo no se cuela
    expect(String((directResult as PromiseRejectedResult).reason)).toMatch(/run activo|tareas esperando/);
    expect(await estadoDe(queued)).toBe('ejecutando');
    expect(script.started).toEqual(['encolada']);
    script.release('encolada');
    await h.runtime.executor.drain();
  });

  it('CARRERA REAL: entre confirmar el lanzamiento y registrar el run activo, otro lanzamiento no puede ver un cupo libre', async () => {
    // Con paralelismo 1, un run recién lanzado (ya en "ejecutando" en la base pero todavía no en el registro
    // de activos) no es candidato ni está activo: sin el candado de lanzamiento, un despacho directo
    // concurrente vería el cupo libre y arrancaría un SEGUNDO run. Se ensancha la ventana para forzarlo.
    const script = gatedScript();
    const p2 = await addProject('p2');
    await h.settings.update({ paralelismo: 1 });
    const queued = await enqueue('encolada');

    const transaction = h.uow.transaction.bind(h.uow);
    h.uow.transaction = (async (work: Parameters<typeof transaction>[0]) => {
      const result = await transaction(work);
      await new Promise((resolve) => setTimeout(resolve, 30)); // ventana: commit hecho, run aún sin registrar
      return result;
    }) as typeof h.uow.transaction;

    const tick = h.worker.tick();
    // Se espera a estar DENTRO de la ventana: la tarea ya figura "ejecutando" en la base (commit hecho),
    // pero el run todavía no está en el registro de activos.
    await waitFor(async () => (await estadoDe(queued)) === 'ejecutando', 2_000, 'que se confirme el lanzamiento');
    expect(h.runtime.active.size).toBe(0);
    const direct = h.service.startDirect({ projectId: p2, agentId: 'fake', prompt: 'Tarea: directa', modelo: 'fake' });
    const results = await Promise.allSettled([tick, direct]);

    expect(activos()).toEqual(['encolada']); // un solo run, nunca dos con paralelismo 1
    expect(results[1]!.status).toBe('rejected');
    expect(String((results[1] as PromiseRejectedResult).reason)).toMatch(/máximo de 1 runs en paralelo/);
    script.release('encolada');
    h.uow.transaction = transaction;
    await h.runtime.executor.drain();
  });

  it('el despacho directo NO se cuela delante de lo que ya está esperando en el proyecto', async () => {
    gatedScript();
    await enqueue('esperando');
    await h.settings.update({ colaPausada: true }); // la cola no avanza
    await expect(h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' })).rejects.toThrow(/pausada/);

    await h.settings.update({ colaPausada: false });
    await expect(
      h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' }),
    ).rejects.toThrow(/run activo|tareas esperando/); // hay una tarea anterior en el FIFO de este proyecto
  });

  it('un despacho directo rechazado no deja tareas a medias en el tablero', async () => {
    gatedScript();
    await enqueue('ocupa el proyecto');
    await h.worker.tick();
    const antes = (await h.uow.repos.tasks.list()).length;
    await expect(h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' })).rejects.toThrow();
    expect((await h.uow.repos.tasks.list()).length).toBe(antes);
  });

  it('un despacho directo respeta el paralelismo y avisa el límite', async () => {
    const script = gatedScript();
    const p2 = await addProject('p2');
    await h.settings.update({ paralelismo: 1 });
    await h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'Tarea: uno', modelo: 'fake' });
    await expect(h.service.startDirect({ projectId: p2, agentId: 'fake', prompt: 'Tarea: dos', modelo: 'fake' })).rejects.toThrow(/máximo de 1 runs en paralelo/);
    script.release('uno');
    await h.runtime.executor.drain();
  });
});

describe('Worker — capacidad (paralelismo)', () => {
  it('respeta el paralelismo configurado y lo ajusta en caliente', async () => {
    const script = gatedScript();
    const proyectos = [h.projectId, await addProject('p2'), await addProject('p3'), await addProject('p4')];
    for (const [i, p] of proyectos.entries()) await enqueue(`t${i}`, { projectId: p });

    await h.settings.update({ paralelismo: 2 });
    await h.worker.tick();
    expect(activos()).toHaveLength(2);

    await h.settings.update({ paralelismo: 4 }); // subir el cupo lanza lo que esperaba
    await h.worker.tick();
    expect(activos()).toHaveLength(4);
    for (let i = 0; i < 4; i++) script.release(`t${i}`);
    await h.runtime.executor.drain();
  });

  it('bajar el paralelismo NO mata runs en curso: simplemente no arranca nuevos hasta liberarse cupo', async () => {
    const script = gatedScript();
    const [p2, p3] = [await addProject('p2'), await addProject('p3')];
    await enqueue('x', { projectId: h.projectId });
    await enqueue('y', { projectId: p2 });
    await h.worker.tick();
    expect(activos()).toHaveLength(2);

    await h.settings.update({ paralelismo: 1 });
    const z = await enqueue('z', { projectId: p3 });
    await h.worker.tick();
    expect(activos()).toHaveLength(2); // siguen los 2 que ya corrían
    expect(await estadoDe(z)).toBe('encolada');

    script.release('x');
    script.release('y');
    await h.runtime.executor.drain();
    await h.worker.tick();
    expect(activos()).toEqual(['z']);
    script.release('z');
    await h.runtime.executor.drain();
  });
});

describe('Worker — pausa y presupuesto diario', () => {
  it('con la cola pausada no arranca nada; al reanudar, retoma sola', async () => {
    const task = await enqueue('pausada');
    await h.settings.update({ colaPausada: true });
    await h.worker.tick();
    expect(await estadoDe(task)).toBe('encolada');
    expect(h.runtime.active.size).toBe(0);

    await h.settings.update({ colaPausada: false });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });

  it('pausar no cancela lo que ya está corriendo', async () => {
    const script = gatedScript();
    const task = await enqueue('en curso');
    await h.worker.tick();
    await h.settings.update({ colaPausada: true });
    expect(activos()).toEqual(['en curso']);
    script.release('en curso');
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });

  it('al agotarse el presupuesto diario de tiempo, la cola se pausa hasta el día siguiente', async () => {
    const script = gatedScript();
    const p2 = await addProject('p2');
    await h.settings.update({ presupuestoDiarioMin: 10 });

    const primera = await enqueue('primera');
    await h.worker.tick();
    h.db.clock.advance(11 * 60_000); // corre 11 min: se pasó del presupuesto de 10
    script.release('primera');
    await h.runtime.executor.drain();
    expect(await estadoDe(primera)).toBe('hecha');

    const segunda = await enqueue('segunda', { projectId: p2 });
    await h.worker.tick();
    expect(await estadoDe(segunda)).toBe('encolada');
    const status = await h.worker.status();
    expect(status).toMatchObject({ pausada: true, motivoPausa: 'presupuesto-diario', presupuestoDiarioMin: 10 });
    expect(status.usoDiarioMin).toBeGreaterThanOrEqual(10);
    expect(status.esperando[0]).toMatchObject({ razon: 'presupuesto-diario' });

    // Al día siguiente el contador arranca de cero y la cola retoma.
    h.db.clock.advance(24 * 3_600_000);
    await h.worker.tick();
    script.release('segunda');
    await h.runtime.executor.drain();
    expect(await estadoDe(segunda)).toBe('hecha');
  });

  it('presupuesto 0 significa sin límite', async () => {
    await h.settings.update({ presupuestoDiarioMin: 0 });
    const task = await enqueue('x');
    h.db.clock.advance(100 * 3_600_000);
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });
});

describe('Worker — sesión vinculada en otro directorio', () => {
  it('sin plantilla, el prompt dice desde dónde arranca y sobre qué componente es la tarea', async () => {
    // Caso real: la sesión del proyecto vive en la API y la tarea es del front.
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: SESSION_ID, cwd: '/tmp/otra-carpeta' });
    const front = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'vitrina', tipo: 'front', cwd: '/tmp/vitrina' });
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Ajustes', descripcion: 'Ajustá el login.', componentIds: [front.id], paso: { ...paso, rol: 'directo' } });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await waitFor(async () => (await estadoDe(task)) === 'hecha');
    expect(h.adapter.requests[0]!.cwd).toBe('/tmp/otra-carpeta');
    expect(h.adapter.requests[0]!.prompt).toBe('Ajustá el login.\n\n## Componentes\n\nEstás trabajando desde /tmp/otra-carpeta. La tarea es sobre:\n- vitrina (front): /tmp/vitrina');
  });
});

describe('Worker — sesiones abiertas en una terminal', () => {
  beforeEach(async () => {
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'abierta', cwd: '/grupo' });
  });

  it('espera mientras la sesión esté abierta en otro proceso, y arranca sola cuando se libera', async () => {
    h.adapter.busy = new Map([['abierta', 'abierta en claude-vscode (pid 7, idle)']]);
    const task = await enqueue('bloqueada');
    await h.worker.tick();
    expect(await estadoDe(task)).toBe('encolada');

    const status = await h.worker.status();
    expect(status.esperando[0]).toMatchObject({ razon: 'sesion-terminal', detalle: 'abierta en claude-vscode (pid 7, idle)', posicion: 1 });

    h.adapter.busy = new Map(); // la persona cerró la terminal
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });

  it('una tarea en fork NO espera: copia la sesión y corre aunque la original esté abierta', async () => {
    h.adapter.busy = new Map([['abierta', 'abierta en claude-vscode']]);
    const task = await enqueue('en copia', { step: { fork: true } });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
    expect(h.adapter.requests[0]).toMatchObject({ sessionRef: 'abierta', fork: true });
  });

  it('activar el fork sobre una tarea ENCOLADA y bloqueada la destraba', async () => {
    h.adapter.busy = new Map([['abierta', 'abierta en terminal']]);
    const task = await enqueue('destrabable');
    await h.worker.tick();
    expect(await estadoDe(task)).toBe('encolada');

    await h.taskService.setFork(task.id, true);
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });

  it('una sesión que el dashboard mismo está usando se bloquea por el lock propio (no por "terminal")', async () => {
    const script = gatedScript();
    const p2 = await addProject('p2');
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: p2, sessionRef: 'abierta', cwd: '/grupo' });
    h.adapter.busy = new Map([['abierta', 'esto no debería mostrarse como razón']]);
    await enqueue('una', { step: { fork: false } });
    h.adapter.busy = new Map();
    await h.worker.tick();
    expect(activos()).toEqual(['una']);

    await enqueue('dos', { projectId: p2 });
    h.adapter.busy = new Map([['abierta', 'x']]);
    const status = await h.worker.status();
    expect(status.esperando[0]).toMatchObject({ razon: 'sesion-ocupada' });
    script.release('una');
    script.release('dos');
    await h.runtime.executor.drain();
  });

  it('si no se puede consultar qué sesiones están abiertas, la cola sigue (no se bloquea por un fallo de detección)', async () => {
    h.adapter.busySessions = () => Promise.reject(new Error('ps no disponible'));
    const task = await enqueue('x');
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });
});

describe('Worker — tareas que no se pueden ejecutar', () => {
  it('sin agente, con agente desconocido o sin destino: se informan con un run fallido y NO frenan a las demás', async () => {
    const buena = await enqueue('buena');
    // Se rompe una tarea encolada DESPUÉS de encolarla (el agente deja de existir).
    const rota = await enqueue('rota', { step: { agentId: 'fantasma' } }).catch(() => null);
    expect(rota).toBeNull(); // validateStep ya la rechaza al crearla: el camino normal no deja pasar un agente inexistente

    const task = await enqueue('rota-despues', { projectId: await addProject('otro') });
    h.adapters.set('otro-agente', h.adapters.get('fake')!);
    const steps = await h.uow.repos.steps.listByTask(task.id);
    h.db.context.sqlite.prepare('UPDATE task_steps SET agent_id = ? WHERE id = ?').run('desaparecido', steps[0]!.id);

    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(buena)).toBe('hecha');
    expect(await estadoDe(task)).toBe('fallida');
    expect(await lastRun(task)).toMatchObject({ estado: 'fallo', error: 'El agente "desaparecido" no está disponible.' });
  });

  it('la tarea desencolada justo antes de lanzarse se omite sin afectar a las demás', async () => {
    const p2 = await addProject('p2');
    h.adapter.sessions = [{ sessionRef: 'explicita', cwd: '/grupo', ultimaActividad: 1 }];
    const victima = await enqueue('victima', { step: { sessionRef: 'explicita' } });
    const otra = await enqueue('otra', { projectId: p2 });
    // Mientras el worker resuelve el destino (listSessions), la persona desencola la tarea.
    const original = h.adapter.listSessions.bind(h.adapter);
    h.adapter.listSessions = async () => {
      await h.uow.repos.tasks.transition(victima.id, 'lista');
      return original();
    };

    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(await estadoDe(victima)).toBe('lista');
    expect(await h.uow.repos.runs.listByTask(victima.id)).toHaveLength(0);
    expect(await estadoDe(otra)).toBe('hecha');
  });
});

describe('Worker — arranque automático y despertares', () => {
  it('encolar despierta al worker: la tarea corre sola, sin tick manual', async () => {
    h.worker.start();
    const task = await enqueue('automática');
    await waitFor(async () => (await estadoDe(task)) === 'hecha', 3_000, 'que corra sola');
  });

  it('al terminar un run, arranca solo el siguiente del mismo proyecto (el aviso de fin despierta la cola)', async () => {
    const script = gatedScript();
    h.worker.start();
    const [a, b] = [await enqueue('a'), await enqueue('b')];
    await waitFor(() => activos().includes('a'), 2_000, 'que arranque a');
    expect(await estadoDe(b)).toBe('encolada');

    script.release('a');
    await waitFor(() => activos().includes('b'), 2_000, 'que arranque b solo');
    script.release('b');
    await waitFor(async () => (await estadoDe(b)) === 'hecha');
    expect(await estadoDe(a)).toBe('hecha');
  });

  it('el sondeo periódico retoma la cola aunque nadie la despierte (sesión que se libera, cambio de día…)', async () => {
    await h.close();
    h = await createHarness({ pollMs: 30 });
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'abierta', cwd: '/grupo' });
    h.adapter.busy = new Map([['abierta', 'terminal']]);
    h.worker.start();
    const task = await enqueue('sondeo');
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(await estadoDe(task)).toBe('encolada');

    h.adapter.busy = new Map(); // se libera sin avisarle a nadie
    await waitFor(async () => (await estadoDe(task)) === 'hecha', 3_000, 'que el sondeo la retome');
  });

  it('stop() deja de lanzar tareas nuevas', async () => {
    h.worker.start();
    h.worker.stop();
    const task = await enqueue('quieta');
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(await estadoDe(task)).toBe('encolada');
  });

  it('muchos despertares seguidos se fusionan: no lanzan la misma tarea dos veces', async () => {
    h.worker.start();
    const task = await enqueue('unica');
    for (let i = 0; i < 20; i++) h.worker.kick();
    await waitFor(async () => (await estadoDe(task)) === 'hecha');
    expect(await h.uow.repos.runs.listByTask(task.id)).toHaveLength(1);
    expect(h.adapter.requests).toHaveLength(1);
  });
});

describe('Worker — relaciones (dependencias) y programación', () => {
  it('relacionadas encoladas en orden arbitrario corren DE A UNA en su orden: t3 → t1 → t5', async () => {
    const script = gatedScript();
    const [p2, p3] = [await addProject('p2'), await addProject('p3')];
    // En proyectos DISTINTOS: sin la relación, las tres arrancarían en paralelo.
    const t1 = await h.taskService.create({ projectId: h.projectId, titulo: 't1', descripcion: '', paso });
    const t3 = await h.taskService.create({ projectId: p2, titulo: 't3', descripcion: '', paso });
    const t5 = await h.taskService.create({ projectId: p3, titulo: 't5', descripcion: '', paso });
    await h.taskService.relate([t3.id, t1.id, t5.id]);
    for (const t of [t1, t5, t3]) {
      await h.taskService.transition(t.id, 'lista');
      await h.taskService.transition(t.id, 'encolada');
      h.db.clock.advance(10);
    }

    await h.worker.tick();
    expect(activos()).toEqual(['t3']); // la de orden 1, aunque t1 y t5 se encolaron antes
    expect((await h.worker.status()).esperando.map((e) => [e.titulo, e.razon])).toEqual([
      ['t1', 'relacion'],
      ['t5', 'relacion'],
    ]);

    script.release('t3');
    await waitFor(async () => (await estadoDe(t3)) === 'hecha');
    await h.worker.tick();
    expect(activos()).toEqual(['t1']);

    script.release('t1');
    await waitFor(async () => (await estadoDe(t1)) === 'hecha');
    await h.worker.tick();
    expect(activos()).toEqual(['t5']);
    script.release('t5');
    await h.runtime.executor.drain();
    expect(script.started).toEqual(['t3', 't1', 't5']);
  });

  it('una sola del grupo encolada corre sin esperar a las que no están encoladas', async () => {
    const script = gatedScript();
    const t1 = await h.taskService.create({ projectId: h.projectId, titulo: 't1', descripcion: '', paso });
    const p2 = await addProject('p2');
    const t5 = await h.taskService.create({ projectId: p2, titulo: 't5', descripcion: '', paso });
    await h.taskService.relate([t1.id, t5.id]); // t5 es la ÚLTIMA del grupo
    await h.taskService.transition(t5.id, 'lista');
    await h.taskService.transition(t5.id, 'encolada');

    await h.worker.tick();
    expect(activos()).toEqual(['t5']);
    script.release('t5');
    await h.runtime.executor.drain();
  });

  it('la espera por relación no bloquea a otra tarea del mismo proyecto', async () => {
    const script = gatedScript();
    const p2 = await addProject('p2');
    const otraDelGrupo = await h.taskService.create({ projectId: p2, titulo: 'primera', descripcion: '', paso });
    const bloqueada = await h.taskService.create({ projectId: h.projectId, titulo: 'segunda', descripcion: '', paso });
    await h.taskService.relate([otraDelGrupo.id, bloqueada.id]);
    await enqueue('independiente'); // mismo proyecto que "segunda"
    await h.taskService.transition(bloqueada.id, 'lista');
    await h.taskService.transition(bloqueada.id, 'encolada');
    // "primera" NO está encolada... pero sí corriendo: se simula encolándola y arrancándola.
    await h.taskService.transition(otraDelGrupo.id, 'lista');
    await h.taskService.transition(otraDelGrupo.id, 'encolada');

    await h.worker.tick();
    expect(activos()).toEqual(['independiente', 'primera']); // "segunda" espera por el grupo, no retiene el proyecto
    expect((await h.worker.status()).esperando.map((e) => [e.titulo, e.razon])).toEqual([['segunda', 'relacion']]);
    script.release('independiente');
    script.release('primera');
    await waitFor(async () => (await estadoDe(otraDelGrupo)) === 'hecha');
    await h.worker.tick();
    expect(activos()).toEqual(['segunda']);
    script.release('segunda');
    await h.runtime.executor.drain();
  });

  it('una encolada programada espera su hora sin bloquear el proyecto, y arranca al llegar', async () => {
    const script = gatedScript();
    const hora = h.db.clock.now() + 60_000;
    const diferida = await h.taskService.create({ projectId: h.projectId, titulo: 'diferida', descripcion: '', paso, programadaAt: hora });
    await h.taskService.transition(diferida.id, 'lista');
    await h.taskService.transition(diferida.id, 'encolada');
    h.db.clock.advance(10);
    await enqueue('inmediata'); // mismo proyecto, encolada DESPUÉS

    await h.worker.tick();
    expect(activos()).toEqual(['inmediata']);
    expect((await h.worker.status()).esperando.map((e) => [e.titulo, e.razon])).toEqual([['diferida', 'programada']]);

    script.release('inmediata');
    await waitFor(async () => (await estadoDe(diferida)) !== 'ejecutando' && activos().length === 0);
    h.db.clock.advance(60_000);
    await h.worker.tick();
    expect(activos()).toEqual(['diferida']);
    script.release('diferida');
    await h.runtime.executor.drain();
  });

  it('una tarea en Lista con hora programada se encola SOLA al llegar la hora', async () => {
    const script = gatedScript();
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'nocturna', descripcion: '', paso, programadaAt: h.db.clock.now() + 60_000 });
    await h.taskService.transition(task.id, 'lista');

    await h.worker.tick();
    expect(await estadoDe(task)).toBe('lista'); // todavía no es la hora

    h.db.clock.advance(60_001);
    await h.worker.tick();
    expect(activos()).toEqual(['nocturna']);
    script.release('nocturna');
    await h.runtime.executor.drain();
    expect(await estadoDe(task)).toBe('hecha');
  });

  it('si al llegar la hora la tarea no se puede encolar, pierde la hora (no se reintenta en bucle) y queda en Lista', async () => {
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'rota', descripcion: '', programadaAt: h.db.clock.now() + 10 }); // SIN paso
    await h.taskService.transition(task.id, 'lista');
    h.db.clock.advance(11);
    await h.worker.tick();

    const after = (await h.uow.repos.tasks.get(task.id))!;
    expect(after.estado).toBe('lista');
    expect(after.programadaAt).toBeNull();
  });
});

describe('Worker — status() explica la cola', () => {
  it('devuelve activos, esperando con su posición y la razón de cada espera', async () => {
    const script = gatedScript();
    const p2 = await addProject('p2');
    await h.settings.update({ paralelismo: 1 });
    await enqueue('corriendo');
    await enqueue('mismo-proyecto');
    await enqueue('otro-proyecto', { projectId: p2 });
    await h.worker.tick();

    const status = await h.worker.status();
    expect(status).toMatchObject({ pausada: false, motivoPausa: null, paralelismo: 1 });
    expect(status.activos).toMatchObject([{ titulo: 'corriendo', proyecto: { nombre: 'proyecto' }, agentId: 'fake' }]);
    expect(status.esperando.map((e) => [e.titulo, e.posicion, e.razon])).toEqual([
      ['mismo-proyecto', 1, 'proyecto-ocupado'],
      ['otro-proyecto', 2, 'capacidad'],
    ]);
    script.release('corriendo');
    await h.runtime.executor.drain();
  });

  it('una tarea sin destino aparece como "sin-destino" con el detalle', async () => {
    const task = await enqueue('x');
    const steps = await h.uow.repos.steps.listByTask(task.id);
    h.db.context.sqlite.prepare('UPDATE task_steps SET agent_id = ? WHERE id = ?').run('borrado', steps[0]!.id);
    const status = await h.worker.status();
    expect(status.esperando[0]).toMatchObject({ razon: 'sin-destino', detalle: 'El agente "borrado" no está disponible.' });
  });

  it('con la cola vacía devuelve todo vacío', async () => {
    expect(await h.worker.status()).toMatchObject({ activos: [], esperando: [], usoDiarioMin: 0 });
  });
});

describe('Worker — prompt y política', () => {
  it('arma el prompt con la plantilla del rol (editable) y las rutas de los componentes afectados', async () => {
    await h.uow.repos.roleTemplates.upsert({ rol: 'implementar', titulo: '', descripcion: '', plantilla: 'HACER: {{titulo}} / {{descripcion}}\nDONDE:\n{{componentes}}' });
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Mi tarea', descripcion: 'detalle', componentIds: [component!.id], paso });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');

    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.prompt).toBe(`HACER: Mi tarea / detalle\nDONDE:\n- api (api): ${h.cwd}`);
  });

  it('un agente que lee otras carpetas recibe las de trabajo y las de solo lectura; el ajuste lo apaga', async () => {
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    const otra = mkdtempSync(join(tmpdir(), 'aisd-molino-'));
    await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'molino', tipo: 'api', cwd: otra });
    (h.adapter.capabilities as { leerOtrasCarpetas?: boolean }).leerOtrasCarpetas = true;
    const lanzar = async (titulo: string): Promise<DispatchRequest> => {
      const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: 'detalle', componentIds: [component!.id], paso });
      await h.taskService.transition(task.id, 'lista');
      await h.taskService.transition(task.id, 'encolada');
      await h.worker.tick();
      await h.runtime.executor.drain();
      return h.adapter.requests.at(-1)!;
    };

    const con = await lanzar('Con lectura');
    expect(con.directoriosLectura).toEqual([otra]);
    expect(con.directoriosAdicionales).toBeUndefined();
    expect(con.prompt).toContain(`## Otros componentes del proyecto (solo lectura)`);
    expect(con.prompt).toContain(`- molino (api): ${otra}`);

    await h.settings.update({ componentesLectura: false });
    const sin = await lanzar('Sin lectura');
    expect(sin.directoriosLectura).toBeUndefined();
    expect(sin.prompt).not.toContain('Otros componentes');
  });

  it('los pasos siguientes se piden solo en el último paso de un pipeline', async () => {
    await h.settings.update({ sugerenciasTarea: false });
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Pipeline', descripcion: 'detalle', pedirSugerencias: true, pasos: [paso, paso] });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await h.runtime.executor.drain();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests).toHaveLength(2);
    expect(h.adapter.requests[0]!.prompt).not.toContain('```sugerencias');
    expect(h.adapter.requests[1]!.prompt).toContain('```sugerencias');
  });

  it('una tarea sin la marca no los pide; el ajuste decide lo que viene marcado', async () => {
    await h.settings.update({ sugerenciasTarea: false });
    expect((await h.taskService.create({ projectId: h.projectId, titulo: 'a', descripcion: '', paso })).pedirSugerencias).toBe(false);
    await h.settings.update({ sugerenciasTarea: true });
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'b', descripcion: '', paso });
    expect(task.pedirSugerencias).toBe(true);
    expect((await h.taskService.create({ projectId: h.projectId, titulo: 'c', descripcion: '', paso, pedirSugerencias: false })).pedirSugerencias).toBe(false);
  });

  it('un agente que no declara leer otras carpetas no las recibe ni se le ofrecen', async () => {
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'molino', tipo: 'api', cwd: mkdtempSync(join(tmpdir(), 'aisd-molino-')) });
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Sin capacidad', descripcion: 'detalle', componentIds: [component!.id], paso });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.directoriosLectura).toBeUndefined();
    expect(h.adapter.requests[0]!.prompt).not.toContain('Otros componentes');
  });

  it('con prompt mejorado, {{descripcion}} es el prompt mejorado y la descripción original no viaja', async () => {
    await h.uow.repos.roleTemplates.upsert({ rol: 'implementar', titulo: '', descripcion: '', plantilla: '{{descripcion}}' });
    const task = await h.taskService.create({
      projectId: h.projectId,
      titulo: 'Mi tarea',
      descripcion: 'texto crudo de la persona',
      promptMejorado: 'Objetivo: arreglar el login.\nCriterios: …',
      paso,
    });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');

    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.prompt).toBe('Objetivo: arreglar el login.\nCriterios: …');
    expect(h.adapter.requests[0]!.prompt).not.toContain('texto crudo');
  });

  it('aplica la política de permisos del agente y proyecto, y el esfuerzo y el presupuesto del paso', async () => {
    await h.policyService.set({ agentId: 'fake', autoApprove: ['Read', 'Edit'] });
    await enqueue('con política', { step: { esfuerzo: 'high', budgetUsd: 0.75 } });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]).toMatchObject({ autoApprove: ['Read', 'Edit'], esfuerzo: 'high', budgetUsd: 0.75, modelo: 'fake' });
  });

  it('un run del tablero no lleva tope de tiempo: las tareas largas no se cortan solas', async () => {
    await enqueue('x');
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.timeoutMs).toBeUndefined();
  });

  it('todo run lleva el MCP de escritura de producción como «solo con una persona aprobando»', async () => {
    await enqueue('x');
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.mcpConAprobacion).toEqual(['mssql-produccion-escritura']);
  });
});

describe('Runtime — apagado ordenado', () => {
  it('stop() cancela lo que corre, no deja runs en "corriendo" y deja la tarea en Revisión', async () => {
    h.adapter.script = async function* ({ cancelled }) {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: await cancelled };
    };
    h.worker.start();
    const task = await enqueue('larga');
    await waitFor(() => h.runtime.active.size === 1, 2_000, 'que arranque');

    await h.runtime.stop('servidor detenido');
    expect(await h.uow.repos.runs.listByEstado('corriendo')).toHaveLength(0);
    expect(await lastRun(task)).toMatchObject({ estado: 'cancelado', error: 'cancelado: servidor detenido' });
    expect(await estadoDe(task)).toBe('revision');
  });

  it('tras stop() no arranca nada más aunque haya tareas encoladas', async () => {
    await h.runtime.stop();
    const task = await enqueue('tarde');
    h.worker.kick();
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(await estadoDe(task)).toBe('encolada');
  });
});

describe('conexión del agente y entorno del run', () => {
  async function envOfRun(conexion: 'cli' | 'api'): Promise<Record<string, string>> {
    const d = await createHarness({
      config: { auth: { modo: 'suscripcion' }, api: { envKey: 'MI_CLAVE_API' }, conexion } as never,
      processEnv: { PATH: '/usr/bin', MI_CLAVE_API: 'valor-api', OTRA_CLAVE: 'no-debe-pasar' },
    });
    let env: Record<string, string> = {};
    d.adapter.script = async function* (ctx) {
      env = { ...ctx.request.env };
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: true };
    };
    const task = await d.taskService.create({ projectId: d.projectId, titulo: 't', descripcion: 't', paso });
    await d.taskService.transition(task.id, 'lista');
    await d.taskService.transition(task.id, 'encolada');
    await d.worker.tick();
    await waitFor(async () => (await d.uow.repos.tasks.get(task.id))?.estado === 'hecha');
    await d.close();
    return env;
  }

  it('apuntando a la CLI el agente no recibe la clave de la API', async () => {
    const env = await envOfRun('cli');
    expect(env).not.toHaveProperty('MI_CLAVE_API');
    expect(env).not.toHaveProperty('OTRA_CLAVE');
  });

  it('apuntando a la API recibe solo esa clave', async () => {
    const env = await envOfRun('api');
    expect(env['MI_CLAVE_API']).toBe('valor-api');
    expect(env).not.toHaveProperty('OTRA_CLAVE');
  });
});

describe('robustez del cierre de un run', () => {
  it('si la base falla al cerrar el run, el servidor sigue (se registra y queda para la recuperación de huérfanos)', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    // main.ts apaga el servidor ante un rechazo sin manejar: acá se escucha el mismo evento.
    const previous = process.listeners('unhandledRejection');
    process.removeAllListeners('unhandledRejection');
    process.on('unhandledRejection', onUnhandled);
    const realGet = h.uow.repos.runs.get.bind(h.uow.repos.runs);
    let failClose = false;
    let failed = false;
    const spy = vi.spyOn(h.uow.repos.runs, 'get').mockImplementation((id) => {
      if (!failClose) return realGet(id);
      failed = true;
      return Promise.reject(new Error('se cayó la base'));
    });
    try {
      h.adapter.script = async function* () {
        failClose = true; // lo que sigue al stream (leer el run para cerrarlo) falla
        yield { tipo: 'fin', ok: true, resumen: 'listo' };
      };
      const task = await enqueue('cierre que falla');
      await h.worker.tick();
      await waitFor(() => failed, 3_000, 'que falle el cierre');
      await new Promise((resolve) => setTimeout(resolve, 50)); // deja que Node detecte un rechazo sin manejar
      expect(unhandled).toEqual([]);
      spy.mockRestore();
      const [run] = await h.uow.repos.runs.listByTask(task.id);
      expect(run?.estado).toBe('corriendo'); // sin cerrar: lo resuelve recoverOrphanRuns al reiniciar
    } finally {
      spy.mockRestore();
      process.off('unhandledRejection', onUnhandled);
      for (const listener of previous) process.on('unhandledRejection', listener);
    }
  });
});

describe('costo de una pasada del planificador', () => {
  it('con varias tareas que eligieron sesión, las sesiones del agente se listan UNA vez por pasada', async () => {
    const p2 = await addProject('otro');
    h.adapter.sessions = [{ sessionRef: SESSION_ID, cwd: '/tmp/proyecto-fake', ultimaActividad: 0 }];
    await enqueue('una', { step: { sessionRef: SESSION_ID } });
    await enqueue('otra', { projectId: p2, step: { sessionRef: SESSION_ID } });
    const spy = vi.spyOn(h.adapter, 'listSessions');
    await h.worker.status();
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
