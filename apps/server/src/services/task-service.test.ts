import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '@aisd/core';
import { createHarness, waitFor, type Harness } from '../test/harness';
import { ConflictError, ValidationError } from './errors';
import { TaskService } from './task-service';

let h: Harness;
let service: TaskService;
beforeEach(async () => {
  h = await createHarness();
  service = new TaskService({ uow: h.uow, agents: h.adapters });
});
afterEach(() => h.close());

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
const create = (overrides: Record<string, unknown> = {}) =>
  service.create({ projectId: h.projectId, titulo: 'Mi tarea', descripcion: 'detalle', paso, ...overrides });

describe('TaskService.create', () => {
  it('crea la tarea en backlog con su paso inicial y recorta el título', async () => {
    const task = await create({ titulo: '  Mi tarea  ' });
    expect(task).toMatchObject({ titulo: 'Mi tarea', estado: 'backlog', descripcion: 'detalle' });
    expect(await h.uow.repos.steps.listByTask(task.id)).toMatchObject([{ agentId: 'fake', rol: 'implementar', estado: 'pendiente' }]);
  });

  it('permite crearla sin paso (se define después)', async () => {
    const task = await create({ paso: undefined });
    expect(await h.uow.repos.steps.listByTask(task.id)).toHaveLength(0);
  });

  it('rechaza título vacío, proyecto inexistente y componentes ajenos', async () => {
    await expect(create({ titulo: '   ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(create({ projectId: 'nada' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(create({ componentIds: ['ajeno'] })).rejects.toThrow(/no pertenecen al proyecto/);
  });

  it.each([
    [{ agentId: 'nada' }, /no existe/],
    [{ modelo: ' ' }, /modelo/],
    [{ rol: '' }, /rol/],
    [{ esfuerzo: 'ultra' }, /válidos: low, high/],
    [{ budgetUsd: 0 }, /presupuesto/],
  ])('rechaza un paso inválido %j', async (override, message) => {
    await expect(create({ paso: { ...paso, ...override } })).rejects.toThrow(message);
    expect(await h.uow.repos.tasks.list()).toHaveLength(0); // no queda nada a medias
  });

  it('guarda los componentes elegidos', async () => {
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    const task = await create({ componentIds: [component!.id] });
    expect(task.componentIds).toEqual([component!.id]);
  });
});

describe('TaskService.update', () => {
  it('edita título, descripción y paso', async () => {
    const task = await create();
    const updated = await service.update(task.id, { titulo: 'Nuevo', descripcion: 'otra', paso: { ...paso, esfuerzo: 'high' } });
    expect(updated).toMatchObject({ titulo: 'Nuevo', descripcion: 'otra' });
    expect((await h.uow.repos.steps.listByTask(task.id))[0]).toMatchObject({ esfuerzo: 'high' });
  });

  it('quitar el paso (null) deja la tarea sin agente', async () => {
    const task = await create();
    await service.update(task.id, { paso: null });
    expect(await h.uow.repos.steps.listByTask(task.id)).toHaveLength(0);
  });

  it('no se puede editar mientras está encolada o ejecutando', async () => {
    const task = await create();
    await service.transition(task.id, 'lista');
    await service.transition(task.id, 'encolada');
    await expect(service.update(task.id, { titulo: 'x' })).rejects.toBeInstanceOf(ConflictError);
  });

  it('rechaza un título vacío y una tarea inexistente', async () => {
    const task = await create();
    await expect(service.update(task.id, { titulo: ' ' })).rejects.toBeInstanceOf(ValidationError);
    await expect(service.update('nada', { titulo: 'x' })).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('TaskService.transition', () => {
  it('permite el ciclo de usuario backlog → lista → encolada → lista', async () => {
    const task = await create();
    expect((await service.transition(task.id, 'lista')).estado).toBe('lista');
    expect((await service.transition(task.id, 'encolada')).estado).toBe('encolada');
    expect((await service.transition(task.id, 'lista')).estado).toBe('lista');
  });

  it.each([
    ['backlog', 'ejecutando'],
    ['backlog', 'hecha'],
    ['lista', 'hecha'],
    ['lista', 'ejecutando'],
  ] as const)('una persona NO puede pasar de %s a %s', async (from, to) => {
    const task = await create();
    if (from !== 'backlog') await service.transition(task.id, from);
    await expect(service.transition(task.id, to)).rejects.toBeInstanceOf(ConflictError);
  });

  it('no deja encolar sin paso configurado', async () => {
    const task = await create({ paso: undefined });
    await service.transition(task.id, 'lista');
    await expect(service.transition(task.id, 'encolada')).rejects.toThrow(/no tiene agente configurado/);
    expect((await h.uow.repos.tasks.get(task.id))?.estado).toBe('lista');
  });

  it('no deja encolar si el agente del paso dejó de estar disponible', async () => {
    const task = await create();
    await service.transition(task.id, 'lista');
    h.adapters.delete('fake');
    await expect(service.transition(task.id, 'encolada')).rejects.toThrow(/no está disponible/);
  });

  it('no deja encolar si no se sabe dónde ejecutarla (sin componentes ni sesión)', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'sin-componentes' });
    const task = await service.create({ projectId: bare.id, titulo: 't', descripcion: '', paso });
    await service.transition(task.id, 'lista');
    await expect(service.transition(task.id, 'encolada')).rejects.toBeInstanceOf(ValidationError);
  });

  it('encola si hay una sesión vinculada aunque el proyecto no tenga componentes', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'solo-sesion' });
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: bare.id, sessionRef: 's1', cwd: '/grupo' });
    const task = await service.create({ projectId: bare.id, titulo: 't', descripcion: '', paso });
    await service.transition(task.id, 'lista');
    expect((await service.transition(task.id, 'encolada')).estado).toBe('encolada');
  });

  it('con una sesión elegida en el paso, exige que exista', async () => {
    h.adapter.sessions = [{ sessionRef: 'real', cwd: '/grupo', ultimaActividad: 1 }];
    const bad = await create({ paso: { ...paso, sessionRef: 'fantasma' } });
    await service.transition(bad.id, 'lista');
    await expect(service.transition(bad.id, 'encolada')).rejects.toBeInstanceOf(NotFoundError);

    const good = await create({ paso: { ...paso, sessionRef: 'real' } });
    await service.transition(good.id, 'lista');
    expect((await service.transition(good.id, 'encolada')).estado).toBe('encolada');
  });

  it('reabrir (hecha → lista) recrea los pasos pendientes para poder ejecutarla de nuevo', async () => {
    const task = await create();
    const [step] = await h.uow.repos.steps.listByTask(task.id);
    // Se simula una ejecución completa.
    await h.uow.repos.tasks.transition(task.id, 'lista');
    await h.uow.repos.tasks.transition(task.id, 'encolada');
    await h.uow.repos.tasks.transition(task.id, 'ejecutando');
    await h.uow.repos.steps.transition(step!.id, 'corriendo');
    await h.uow.repos.steps.transition(step!.id, 'ok');
    await h.uow.repos.tasks.transition(task.id, 'hecha');

    await service.transition(task.id, 'lista');
    const steps = await h.uow.repos.steps.listByTask(task.id);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ estado: 'pendiente' });
    expect(steps[0]!.id).not.toBe(step!.id);
  });

  it('reencolar desde Revisión CONSERVA los pasos (se reanuda donde quedó)', async () => {
    const task = await create({ paso: undefined, pasos: [paso, { ...paso, rol: 'revisar' }] });
    const [step, next] = await h.uow.repos.steps.listByTask(task.id);
    for (const to of ['lista', 'encolada', 'ejecutando'] as const) await h.uow.repos.tasks.transition(task.id, to);
    await h.uow.repos.steps.transition(step!.id, 'corriendo');
    await h.uow.repos.steps.transition(step!.id, 'ok');
    await h.uow.repos.steps.transition(next!.id, 'saltado'); // p. ej. el paso 1 tuvo permisos denegados
    await h.uow.repos.tasks.transition(task.id, 'revision');

    await service.transition(task.id, 'encolada');
    expect((await h.uow.repos.steps.listByTask(task.id)).map((s) => [s.id, s.estado])).toEqual([
      [step!.id, 'ok'],
      [next!.id, 'pendiente'],
    ]);
  });
});

describe('TaskService.transition — mover en cualquier sentido del flujo', () => {
  const executed = async (final: 'revision' | 'fallida' | 'hecha') => {
    const task = await create();
    await service.transition(task.id, 'encolada');
    const [step] = await h.uow.repos.steps.listByTask(task.id);
    await h.uow.repos.tasks.transition(task.id, 'ejecutando');
    await h.uow.repos.steps.transition(step!.id, 'corriendo');
    await h.uow.repos.steps.transition(step!.id, 'ok');
    await h.uow.repos.tasks.transition(task.id, final);
    return task;
  };

  it('del backlog se puede encolar directo', async () => {
    const task = await create();
    expect(await service.transition(task.id, 'encolada')).toMatchObject({ estado: 'encolada' });
    expect((await h.uow.repos.tasks.get(task.id))?.enqueuedAt).not.toBeNull();
  });

  it('una encolada vuelve al backlog y sale de la cola', async () => {
    const task = await create();
    await service.transition(task.id, 'encolada');
    expect(await service.transition(task.id, 'backlog')).toMatchObject({ estado: 'backlog', enqueuedAt: null });
  });

  it.each(['revision', 'fallida', 'hecha'] as const)('de %s al backlog empieza de nuevo: los pasos vuelven a pendiente', async (estado) => {
    const task = await executed(estado);
    expect(await service.transition(task.id, 'backlog')).toMatchObject({ estado: 'backlog' });
    expect((await h.uow.repos.steps.listByTask(task.id)).map((s) => s.estado)).toEqual(['pendiente']);
  });

  it('una en ejecución no se mueve a mano', async () => {
    const task = await create();
    await service.transition(task.id, 'encolada');
    await h.uow.repos.tasks.transition(task.id, 'ejecutando');
    await expect(service.transition(task.id, 'backlog')).rejects.toBeInstanceOf(ConflictError);
  });
});

describe('TaskService.enqueue (lote)', () => {
  it('procesa cada tarea por separado: un fallo no frena al resto, y deduplica ids', async () => {
    const ok1 = await create({ titulo: 'a' });
    const ok2 = await create({ titulo: 'b' });
    const sinPaso = await create({ titulo: 'c', paso: undefined });
    const yaEncolada = await create({ titulo: 'd' });
    for (const t of [ok1, ok2, sinPaso]) await service.transition(t.id, 'lista');
    await service.transition(yaEncolada.id, 'encolada');

    const results = await service.enqueue([ok1.id, sinPaso.id, ok2.id, yaEncolada.id, 'no-existe', ok1.id]);

    expect(results.map((r) => [r.id, r.ok])).toEqual([
      [ok1.id, true],
      [sinPaso.id, false],
      [ok2.id, true],
      [yaEncolada.id, false],
      ['no-existe', false],
    ]);
    expect(results.find((r) => r.id === sinPaso.id)?.error).toMatch(/agente configurado/);
    expect((await h.uow.repos.tasks.listEnqueued()).map((t) => t.titulo)).toEqual(['a', 'b', 'd']);
  });

  it('encolar dos veces la misma tarea no la duplica', async () => {
    const task = await create();
    await service.transition(task.id, 'lista');
    const first = await service.enqueue([task.id]);
    const second = await service.enqueue([task.id]);
    expect(first[0]?.ok).toBe(true);
    expect(second[0]?.ok).toBe(false);
    expect(await h.uow.repos.tasks.listEnqueued()).toHaveLength(1);
  });
});

describe('TaskService — relaciones', () => {
  const tresListas = async () => {
    const t1 = await create({ titulo: 't1' });
    const t3 = await create({ titulo: 't3' });
    const t5 = await create({ titulo: 't5' });
    for (const t of [t1, t3, t5]) await service.transition(t.id, 'lista');
    return { t1, t3, t5 };
  };

  it('relaciona en el orden dado y el tablero muestra posición y total del grupo', async () => {
    const { t1, t3, t5 } = await tresListas();
    await service.relate([t3.id, t1.id, t5.id]);

    const board = await service.board();
    const rel = (id: string) => board.find((c) => c.id === id)!.relacion!;
    expect(rel(t3.id)).toMatchObject({ orden: 1, total: 3 });
    expect(rel(t1.id)).toMatchObject({ orden: 2, total: 3 });
    expect(rel(t5.id)).toMatchObject({ orden: 3, total: 3 });
    expect(rel(t1.id).id).toBe(rel(t3.id).id);
  });

  it('exige dos tareas distintas y rechaza relacionar una que se está ejecutando', async () => {
    const { t1, t3 } = await tresListas();
    await expect(service.relate([t1.id])).rejects.toBeInstanceOf(ValidationError);
    await expect(service.relate([t1.id, t1.id])).rejects.toBeInstanceOf(ValidationError);

    await service.transition(t3.id, 'encolada');
    await h.uow.repos.tasks.transition(t3.id, 'ejecutando');
    await expect(service.relate([t1.id, t3.id])).rejects.toBeInstanceOf(ConflictError);
  });

  it('unrelate saca la tarea y relatedPending lista las otras del grupo en su orden', async () => {
    const { t1, t3, t5 } = await tresListas();
    await service.relate([t3.id, t1.id, t5.id]);

    expect((await service.relatedPending(t1.id)).map((t) => t.titulo)).toEqual(['t3', 't5']);
    await service.unrelate(t3.id);
    expect((await service.relatedPending(t1.id)).map((t) => t.titulo)).toEqual(['t5']);
    expect(await service.relatedPending(t3.id)).toEqual([]);
  });

  it('al encolar en lote, las de un grupo entran a la cola en el orden del grupo', async () => {
    const { t1, t3, t5 } = await tresListas();
    const suelta = await create({ titulo: 'suelta' });
    await service.transition(suelta.id, 'lista');
    await service.relate([t3.id, t1.id, t5.id]);

    // Se piden en orden arbitrario: todas entran (el ORDEN de ejecución del grupo lo garantiza el
    // planificador por `relacionOrden`, no el FIFO, que puede empatar por milisegundo).
    const results = await service.enqueue([suelta.id, t1.id, t5.id, t3.id]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.map((r) => r.id)).toEqual([suelta.id, t1.id, t5.id, t3.id]); // la respuesta respeta lo pedido
    expect((await h.uow.repos.tasks.listEnqueued()).map((t) => t.titulo).sort()).toEqual(['suelta', 't1', 't3', 't5']);
  });
});

describe('TaskService — permisos del paso', () => {
  it('guarda el modo de permisos del paso', async () => {
    const task = await create({ paso: { ...paso, permisos: 'planificar' } });
    expect((await h.uow.repos.steps.listByTask(task.id))[0]!.permisos).toBe('planificar');
  });

  it('rechaza un modo que el agente no declara', async () => {
    (h.adapter.capabilities as { modosPermiso?: readonly string[] }).modosPermiso = ['manual'];
    await expect(create({ paso: { ...paso, permisos: 'automatico' } })).rejects.toThrow(/Modo de permisos/);
    (h.adapter.capabilities as { modosPermiso?: readonly string[] }).modosPermiso = [];
    await expect(create({ paso: { ...paso, permisos: 'manual' } })).rejects.toThrow(/no permite elegir el modo/);
  });
});

describe('TaskService — programación', () => {
  it('create y update guardan y limpian la hora programada', async () => {
    const hora = 1_800_000_000_000;
    const task = await create({ programadaAt: hora });
    expect(task.programadaAt).toBe(hora);
    expect((await service.board()).find((c) => c.id === task.id)!.programadaAt).toBe(hora);

    await service.update(task.id, { programadaAt: null });
    expect((await h.uow.repos.tasks.get(task.id))!.programadaAt).toBeNull();
  });
});

describe('TaskService — archivo', () => {
  const hecha = async (titulo = 'lista para archivar') => {
    const task = await create({ titulo });
    await service.transition(task.id, 'lista');
    await h.uow.repos.tasks.transition(task.id, 'encolada');
    await h.uow.repos.tasks.transition(task.id, 'ejecutando');
    await h.uow.repos.tasks.transition(task.id, 'hecha');
    return task;
  };

  it('archiva una hecha: sale del tablero y aparece en el archivo; desarchivar la devuelve', async () => {
    const task = await hecha();
    await service.archive(task.id);
    expect((await service.board()).map((c) => c.id)).not.toContain(task.id);
    const page = await service.archiveList({ limit: 10, offset: 0 });
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ titulo: 'lista para archivar', proyecto: { nombre: 'proyecto' }, dominio: { nombre: 'Dominio' } });

    await service.unarchive(task.id);
    expect((await service.board()).find((c) => c.id === task.id)?.estado).toBe('hecha');
  });

  it('solo se archivan hechas; una archivada no se edita, ni se mueve, ni se archiva dos veces', async () => {
    const pendiente = await create({ titulo: 'pendiente' });
    await expect(service.archive(pendiente.id)).rejects.toThrow(/Solo se archivan tareas hechas/);

    const task = await hecha();
    await service.archive(task.id);
    await expect(service.archive(task.id)).rejects.toBeInstanceOf(ConflictError);
    await expect(service.update(task.id, { titulo: 'x' })).rejects.toThrow(/archivada/);
    await expect(service.transition(task.id, 'lista')).rejects.toThrow(/archivada/);
    await expect(service.unarchive(pendiente.id)).rejects.toThrow(/no está archivada/);
  });

  it('archiveAllDone archiva todas las hechas del tablero de una vez', async () => {
    await hecha('a');
    await hecha('b');
    await create({ titulo: 'en backlog' });
    expect(await service.archiveAllDone()).toEqual({ archivadas: 2 });
    expect((await service.archiveList({ limit: 10, offset: 0 })).total).toBe(2);
    expect((await service.board()).map((c) => c.titulo)).toEqual(['en backlog']);
  });

  it('archiveList separa por dominio y por proyecto, cuenta por proyecto y trae el último run para abrir la consola', async () => {
    const otroDominio = await h.uow.repos.domains.create({ nombre: 'Otro', color: '#445566' });
    const otroProyecto = await h.uow.repos.projects.create({ domainId: otroDominio.id, nombre: 'taller' });
    const propia = await hecha('propia');
    const ajena = await h.uow.repos.tasks.create({ projectId: otroProyecto.id, titulo: 'ajena', descripcion: '' });
    for (const to of ['lista', 'encolada', 'ejecutando', 'hecha'] as const) await h.uow.repos.tasks.transition(ajena.id, to);
    const run = await h.uow.repos.runs.create({ taskId: propia.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    await h.uow.repos.runs.finish(run.id, 'ok', { costoUsd: 0.3 });
    await service.archiveAllDone();

    const all = await service.archiveList({ limit: 10, offset: 0 });
    expect(all.proyectos.map((p) => [p.nombre, p.total, p.dominio?.nombre])).toEqual([
      ['proyecto', 1, 'Dominio'],
      ['taller', 1, 'Otro'],
    ]);
    expect(all.items.find((i) => i.id === propia.id)?.ultimoRun).toMatchObject({ id: run.id, estado: 'ok', costoUsd: 0.3 });
    expect(all.items.find((i) => i.id === ajena.id)?.ultimoRun).toBeNull(); // sin ejecuciones: sin enlace a la consola

    const delOtro = await service.archiveList({ dominioId: otroDominio.id, limit: 10, offset: 0 });
    expect(delOtro.items.map((i) => i.titulo)).toEqual(['ajena']);
    expect(delOtro.total).toBe(1);
    expect(delOtro.proyectos.map((p) => p.nombre)).toEqual(['taller']);
    // Elegir un proyecto no achica la lista de proyectos: se puede cambiar de uno a otro sin volver a «todos».
    const unProyecto = await service.archiveList({ projectId: otroProyecto.id, limit: 10, offset: 0 });
    expect(unProyecto.total).toBe(1);
    expect(unProyecto.proyectos).toHaveLength(2);
    expect((await service.archiveList({ dominioId: 'no-existe', limit: 10, offset: 0 })).total).toBe(0);
  });
});

describe('TaskService.board', () => {
  it('arma tarjetas con proyecto, dominio, primer paso y último run', async () => {
    const task = await create({ paso: { ...paso, esfuerzo: 'high', budgetUsd: 0.5 } });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    await h.uow.repos.runs.finish(run.id, 'ok', { costoUsd: 0.12 });

    const [card] = await service.board();
    expect(card).toMatchObject({
      id: task.id,
      estado: 'backlog',
      proyecto: { id: h.projectId, nombre: 'proyecto' },
      dominio: { nombre: 'Dominio', color: '#112233' },
      paso: { agentId: 'fake', rol: 'implementar', esfuerzo: 'high', budgetUsd: 0.5 },
      totalPasos: 1,
      ultimoRun: { id: run.id, estado: 'ok', costoUsd: 0.12 },
    });
  });

  it('una tarea sin pasos ni runs trae null en ambos', async () => {
    await create({ paso: undefined });
    const [card] = await service.board();
    expect(card).toMatchObject({ paso: null, totalPasos: 0, ultimoRun: null });
  });

  it('filtra por proyecto', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const other = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'otro' });
    await create();
    await service.create({ projectId: other.id, titulo: 'ajena', descripcion: '' });
    expect(await service.board()).toHaveLength(2);
    expect((await service.board({ projectId: other.id })).map((c) => c.titulo)).toEqual(['ajena']);
  });

  it('el último run es el más reciente cuando hubo varios', async () => {
    const task = await create();
    const mk = () => h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    const old = await mk();
    await h.uow.repos.runs.finish(old.id, 'fallo');
    h.db.clock.advance(100);
    const recent = await mk();
    expect((await service.board())[0]?.ultimoRun?.id).toBe(recent.id);
  });
});

describe('tareas recurrentes', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake', esfuerzo: 'high', permisos: 'edicion' as const };

  async function runToEnd(h: Harness, id: string): Promise<void> {
    await h.taskService.transition(id, 'lista');
    await h.taskService.transition(id, 'encolada');
    // Un pipeline vuelve a la cola entre pasos: se avanza hasta que la tarea termina.
    for (let i = 0; i < 5 && ['encolada', 'ejecutando'].includes((await h.uow.repos.tasks.get(id))!.estado); i += 1) {
      await h.worker.tick();
      await h.runtime.executor.drain();
    }
    // La próxima ocurrencia se crea al terminar el run, fuera de su transacción.
    await waitFor(async () => (await h.uow.repos.tasks.get(id))!.repetida);
  }

  it('al terminar deja programada la próxima: una tarea nueva en Lista, con la misma configuración y su hora', async () => {
    const h = await createHarness();
    try {
      const inicio = h.db.clock.now();
      const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Actualizar dependencias', descripcion: 'pnpm up', criterios: '- Los tests pasan.', revisarCambios: true, repetirCadaDias: 7, pasos: [paso, { tipo: 'verificacion', agentId: 'x', rol: 'x', modelo: 'x' }] });
      const [component] = await h.uow.repos.components.listByProject(h.projectId);
      await h.uow.repos.components.update(component!.id, { verificacion: 'true' });
      await runToEnd(h, task.id);

      const todas = await h.uow.repos.tasks.list({ projectId: h.projectId });
      const next = todas.find((t) => t.id !== task.id)!;
      expect(todas).toHaveLength(2);
      expect(next).toMatchObject({ titulo: 'Actualizar dependencias', descripcion: 'pnpm up', estado: 'lista', criterios: '- Los tests pasan.', revisarCambios: true, repetirCadaDias: 7, repetida: false });
      expect(next.programadaAt! - inicio).toBeGreaterThan(6 * DAY);
      expect(next.programadaAt! - inicio).toBeLessThan(8 * DAY);
      expect((await h.uow.repos.steps.listByTask(next.id)).map((s) => [s.tipo, s.agentId, s.esfuerzo, s.permisos, s.estado])).toEqual([['agente', 'fake', 'high', 'edicion', 'pendiente'], ['verificacion', 'verificacion', null, null, 'pendiente']]);

      // Una sola por tarea: volver a preguntarlo no crea otra.
      expect(await h.taskService.createNextOccurrence(task.id)).toBeNull();
      expect(await h.uow.repos.tasks.list({ projectId: h.projectId })).toHaveLength(2);
    } finally {
      await h.close();
    }
  });

  it('una que termina mal no corta la serie; una que no es recurrente o sigue en la cola no genera nada', async () => {
    const h = await createHarness();
    try {
      h.adapter.script = async function* () {
        yield { tipo: 'inicio', sessionRef: 's-1', modelo: 'fake' };
        yield { tipo: 'fin', ok: false, error: 'se rompió' };
      };
      const fallida = await h.taskService.create({ projectId: h.projectId, titulo: 'Respaldo', descripcion: '', repetirCadaDias: 1, paso });
      await runToEnd(h, fallida.id);
      expect((await h.uow.repos.tasks.get(fallida.id))!.estado).toBe('fallida');
      expect((await h.uow.repos.tasks.list({ projectId: h.projectId })).filter((t) => t.titulo === 'Respaldo')).toHaveLength(2);

      const comun = await h.taskService.create({ projectId: h.projectId, titulo: 'Común', descripcion: '', paso });
      expect(await h.taskService.createNextOccurrence(comun.id)).toBeNull();
      const enBacklog = await h.taskService.create({ projectId: h.projectId, titulo: 'Sin correr', descripcion: '', repetirCadaDias: 3, paso });
      expect(await h.taskService.createNextOccurrence(enBacklog.id)).toBeNull();
    } finally {
      await h.close();
    }
  });

  it('la próxima cae a la misma hora que la programada, y la recurrencia se valida y se puede quitar', async () => {
    const h = await createHarness();
    try {
      const programada = h.db.clock.now() - 60_000; // ya le tocaba
      const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Lunes 9', descripcion: '', repetirCadaDias: 7, programadaAt: programada, paso });
      await runToEnd(h, task.id);
      const next = (await h.uow.repos.tasks.list({ projectId: h.projectId })).find((t) => t.id !== task.id)!;
      expect(next.programadaAt).toBe(programada + 7 * DAY);

      await expect(h.taskService.create({ projectId: h.projectId, titulo: 'x', descripcion: '', repetirCadaDias: 0 })).rejects.toThrow(/1 a 365/);
      await expect(h.taskService.create({ projectId: h.projectId, titulo: 'x', descripcion: '', repetirCadaDias: 1.5 })).rejects.toThrow(/1 a 365/);
      expect((await h.taskService.update(next.id, { repetirCadaDias: null })).repetirCadaDias).toBeNull();
    } finally {
      await h.close();
    }
  });
});
