import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createHarness, type Harness } from '../test/harness';

const PORT = 8040;
const HOST = { host: `127.0.0.1:${PORT}` };

let h: Harness;
let app: FastifyInstance;
beforeEach(async () => {
  h = await createHarness();
  app = await buildApp(h.appDeps(PORT));
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const call = (method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) =>
  app.inject({ method, url, headers: HOST, ...(payload === undefined ? {} : { payload: payload as object }) });

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
const newTask = async (overrides: Record<string, unknown> = {}) =>
  (await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'Tarea', descripcion: 'x', paso, ...overrides })).json();

describe('POST /tasks', () => {
  it('crea la tarea (201) con su paso, y aparece en el tablero', async () => {
    const response = await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'Nueva', descripcion: 'detalle', paso });
    expect(response.statusCode).toBe(201);

    const [card] = (await call('GET', '/api/v1/board')).json();
    expect(card).toMatchObject({ titulo: 'Nueva', estado: 'backlog', paso: { agentId: 'fake', rol: 'implementar' }, totalPasos: 1 });
  });

  it('un paso de verificación viaja como { tipo } y se guarda sin agente; con algo más se rechaza', async () => {
    const response = await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'Con verificación', pasos: [paso, { tipo: 'verificacion' }] });
    expect(response.statusCode).toBe(201);
    const [card] = (await call('GET', '/api/v1/board')).json();
    expect(card.pasos.map((p: { tipo: string; agentId: string; modelo: string }) => [p.tipo, p.agentId, p.modelo])).toEqual([['agente', 'fake', 'fake'], ['verificacion', 'verificacion', '-']]);
    expect(card.pasos[1]).toMatchObject({ vueltas: 0, corrigiendo: false });
    // Sola también vale (comprobar algo ya hecho), y no admite campos de agente.
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'Solo verificar', paso: { tipo: 'verificacion' } })).statusCode).toBe(201);
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', paso: { tipo: 'verificacion', modelo: 'fake' } })).statusCode).toBe(400);
  });

  it('el comando de verificación de un componente se guarda limpio; varias líneas se rechazan', async () => {
    const [project] = (await call('GET', '/api/v1/projects')).json();
    const componentId = project.componentes[0].id;
    expect((await call('PATCH', `/api/v1/components/${componentId}`, { verificacion: '  pnpm test  ' })).json()).toMatchObject({ verificacion: 'pnpm test' });
    expect((await call('PATCH', `/api/v1/components/${componentId}`, { verificacion: 'pnpm test\nrm -rf x' })).statusCode).toBe(400);
    expect((await call('PATCH', `/api/v1/components/${componentId}`, { verificacion: '' })).json()).toMatchObject({ verificacion: null });
  });

  it('los criterios de aceptación se guardan limpios, se editan y llegan al prompt del agente', async () => {
    const created = (await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'Con criterios', descripcion: 'x', paso, criterios: '  - La masa leva.\n- No se pega.  ' })).json();
    expect(created.criterios).toBe('- La masa leva.\n- No se pega.');
    const [card] = (await call('GET', '/api/v1/board')).json();
    expect(card.criterios).toBe('- La masa leva.\n- No se pega.');
    expect((await call('PATCH', `/api/v1/tasks/${created.id}`, { criterios: '- Solo que leve.' })).json().criterios).toBe('- Solo que leve.');
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', criterios: 'x'.repeat(10_001) })).statusCode).toBe(400);

    await call('POST', '/api/v1/tasks/enqueue', { ids: [created.id] });
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.prompt).toContain('## Criterios de aceptación');
    expect(h.adapter.requests[0]!.prompt).toContain('- Solo que leve.');
  });

  it('valida el cuerpo con detalle por campo y rechaza claves desconocidas', async () => {
    const empty = await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: '' });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().detalles[0]).toMatchObject({ campo: 'titulo' });
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', extra: 1 })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', paso: { ...paso, budgetUsd: -1 } })).statusCode).toBe(400);
  });

  it('errores de dominio → 404 (proyecto) y 400 (agente/esfuerzo inválidos)', async () => {
    expect((await call('POST', '/api/v1/tasks', { projectId: 'nada', titulo: 'x' })).statusCode).toBe(404);
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', paso: { ...paso, agentId: 'nada' } })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', paso: { ...paso, esfuerzo: 'ultra' } })).statusCode).toBe(400);
  });
});

describe('PATCH /tasks/:id y transiciones', () => {
  it('edita la tarea y quita su paso con null', async () => {
    const task = await newTask();
    const patched = await call('PATCH', `/api/v1/tasks/${task.id}`, { titulo: 'Editada', paso: null });
    expect(patched.json()).toMatchObject({ titulo: 'Editada' });
    expect((await call('GET', `/api/v1/tasks/${task.id}`)).json().pasos).toHaveLength(0);
  });

  it('ciclo completo por la API: backlog → lista → encolada, con 409 al editar encolada', async () => {
    const task = await newTask();
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'lista' })).json().estado).toBe('lista');
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'encolada' })).json().estado).toBe('encolada');
    expect((await call('PATCH', `/api/v1/tasks/${task.id}`, { titulo: 'x' })).statusCode).toBe(409);
  });

  it('una persona no puede forzar ejecutando ni hecha (409); estado inexistente = 400', async () => {
    const task = await newTask();
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'ejecutando' })).statusCode).toBe(409);
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'hecha' })).statusCode).toBe(409);
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'volando' })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/tasks/nada/transition', { to: 'lista' })).statusCode).toBe(404);
  });

  it('encolar sin paso configurado da 400 con un mensaje que explica qué falta', async () => {
    const task = await newTask({ paso: undefined });
    await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'lista' });
    const response = await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'encolada' });
    expect(response.statusCode).toBe(400);
    expect(response.json().message).toMatch(/agente configurado/);
  });
});

describe('POST /tasks/enqueue (lote)', () => {
  it('devuelve un resultado por tarea; los fallos parciales no son un error HTTP', async () => {
    const good = await newTask({ titulo: 'buena' });
    const bad = await newTask({ titulo: 'sin paso', paso: undefined });
    for (const t of [good, bad]) await call('POST', `/api/v1/tasks/${t.id}/transition`, { to: 'lista' });

    const response = await call('POST', '/api/v1/tasks/enqueue', { ids: [good.id, bad.id] });
    expect(response.statusCode).toBe(200);
    const { resultados } = response.json();
    expect(resultados).toMatchObject([{ id: good.id, ok: true }, { id: bad.id, ok: false }]);
    expect(resultados[1].error).toMatch(/agente configurado/);
  });

  it('exige al menos un id y un máximo razonable', async () => {
    expect((await call('POST', '/api/v1/tasks/enqueue', { ids: [] })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/tasks/enqueue', { ids: Array.from({ length: 201 }, (_, i) => `t${i}`) })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/tasks/enqueue', {})).statusCode).toBe(400);
  });

  it('la ruta estática /tasks/enqueue no se confunde con /tasks/:id', async () => {
    const response = await call('POST', '/api/v1/tasks/enqueue', { ids: ['x'] });
    expect(response.statusCode).toBe(200); // no 404 de "tarea 'enqueue' no encontrada"
  });
});

describe('GET /board y /tasks', () => {
  it('filtra por proyecto', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const other = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'otro' });
    await newTask();
    await call('POST', '/api/v1/tasks', { projectId: other.id, titulo: 'ajena' });
    expect((await call('GET', '/api/v1/board')).json()).toHaveLength(2);
    expect((await call('GET', `/api/v1/board?projectId=${other.id}`)).json().map((c: { titulo: string }) => c.titulo)).toEqual(['ajena']);
  });

  it('GET /tasks filtra por estado y rechaza estados inexistentes', async () => {
    const task = await newTask();
    await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'lista' });
    expect((await call('GET', '/api/v1/tasks?estado=lista')).json()).toHaveLength(1);
    expect((await call('GET', '/api/v1/tasks?estado=backlog')).json()).toHaveLength(0);
    expect((await call('GET', '/api/v1/tasks?estado=volando')).statusCode).toBe(400);
  });
});

describe('archivo de tareas', () => {
  const hecha = async (titulo: string) => {
    const task = await newTask({ titulo });
    for (const to of ['lista', 'encolada', 'ejecutando', 'hecha']) await h.uow.repos.tasks.transition(task.id, to as never);
    return task;
  };

  it('archive/unarchive por HTTP, el tablero la excluye y GET /archive la lista con filtros', async () => {
    const task = await hecha('terminada');
    expect((await call('POST', `/api/v1/tasks/${task.id}/archive`)).statusCode).toBe(200);
    expect((await call('GET', '/api/v1/board')).json().map((c: { id: string }) => c.id)).not.toContain(task.id);

    const page = (await call('GET', '/api/v1/archive?texto=TERMIN&limit=10&offset=0')).json();
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({ titulo: 'terminada', proyecto: { nombre: 'proyecto' } });
    expect((await call('GET', '/api/v1/archive?texto=otra-cosa')).json().total).toBe(0);

    expect((await call('POST', `/api/v1/tasks/${task.id}/unarchive`)).statusCode).toBe(200);
    expect((await call('GET', '/api/v1/board')).json().map((c: { id: string }) => c.id)).toContain(task.id);
  });

  it('archive-done archiva todas las hechas; una no-hecha da 409 y una inexistente 404', async () => {
    await hecha('a');
    await hecha('b');
    const backlog = await newTask({ titulo: 'c' });
    expect((await call('POST', '/api/v1/tasks/archive-done')).json()).toEqual({ archivadas: 2 });
    expect((await call('POST', `/api/v1/tasks/${backlog.id}/archive`)).statusCode).toBe(409);
    expect((await call('POST', '/api/v1/tasks/nada/archive')).statusCode).toBe(404);
  });
});

describe('relaciones, permisos y programación', () => {
  it('PUT /tasks/relations relaciona; GET /tasks/:id/related lista las otras; DELETE la saca', async () => {
    const [a, b, c] = [await newTask({ titulo: 'a' }), await newTask({ titulo: 'b' }), await newTask({ titulo: 'c' })];
    const related = await call('PUT', '/api/v1/tasks/relations', { ids: [b.id, a.id, c.id] });
    expect(related.statusCode).toBe(200);
    expect(related.json().relacionId).toBeTruthy();

    const board = (await call('GET', '/api/v1/board')).json();
    expect(board.find((x: { id: string }) => x.id === b.id).relacion).toMatchObject({ orden: 1, total: 3 });

    expect((await call('GET', `/api/v1/tasks/${a.id}/related`)).json().map((t: { titulo: string }) => t.titulo)).toEqual(['b', 'c']);
    expect((await call('DELETE', `/api/v1/tasks/${a.id}/relation`)).statusCode).toBe(204);
    expect((await call('GET', `/api/v1/tasks/${b.id}/related`)).json().map((t: { titulo: string }) => t.titulo)).toEqual(['c']);
  });

  it('errores de relaciones: menos de 2 ids = 400, tarea inexistente = 404', async () => {
    const a = await newTask({ titulo: 'a' });
    expect((await call('PUT', '/api/v1/tasks/relations', { ids: [a.id] })).statusCode).toBe(400);
    expect((await call('PUT', '/api/v1/tasks/relations', { ids: [a.id, 'nada'] })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/v1/tasks/nada/relation')).statusCode).toBe(404);
  });

  it('el paso acepta permisos válidos y rechaza los desconocidos; programadaAt viaja y se limpia', async () => {
    const creada = await call('POST', '/api/v1/tasks', {
      projectId: h.projectId,
      titulo: 'Nocturna',
      descripcion: '',
      programadaAt: 1_800_000_000_000,
      paso: { ...paso, permisos: 'automatico' },
    });
    expect(creada.statusCode).toBe(201);
    const card = (await call('GET', '/api/v1/board')).json().find((x: { id: string }) => x.id === creada.json().id);
    expect(card).toMatchObject({ programadaAt: 1_800_000_000_000, paso: { permisos: 'automatico' } });

    expect((await call('PATCH', `/api/v1/tasks/${creada.json().id}`, { programadaAt: null })).statusCode).toBe(200);
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', descripcion: '', paso: { ...paso, permisos: 'sudo' } })).statusCode).toBe(400);
    // segundos-desde-epoch (una fecha de 1970-2020 en ms) se rechaza: casi seguro es un error de unidad
    expect((await call('POST', '/api/v1/tasks', { projectId: h.projectId, titulo: 'x', descripcion: '', programadaAt: 1_800_000_000 })).statusCode).toBe(400);
  });
});

describe('mejora de prompts (modelo local)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('POST /prompt/mejorar llama al servidor local y devuelve el prompt; la tarea guarda ambos textos', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: 'PROMPT MEJORADO' } }] }), { status: 200 })));

    const improved = await call('POST', '/api/v1/prompt/mejorar', { titulo: 'T', descripcion: 'texto crudo', rol: 'implementar' });
    expect(improved.statusCode).toBe(200);
    expect(improved.json()).toEqual({ prompt: 'PROMPT MEJORADO' });

    const task = await newTask({ titulo: 'Con mejora', descripcion: 'texto crudo', promptMejorado: 'PROMPT MEJORADO' });
    const card = (await call('GET', '/api/v1/board')).json().find((x: { id: string }) => x.id === task.id);
    expect(card).toMatchObject({ descripcion: 'texto crudo', promptMejorado: 'PROMPT MEJORADO' });

    // Quitar la mejora: PATCH con null.
    expect((await call('PATCH', `/api/v1/tasks/${task.id}`, { promptMejorado: null })).statusCode).toBe(200);
    expect((await call('GET', '/api/v1/board')).json().find((x: { id: string }) => x.id === task.id).promptMejorado).toBeNull();
  });

  it('errores: sin descripción = 400; servidor local caído = 502 con instrucciones', async () => {
    expect((await call('POST', '/api/v1/prompt/mejorar', { descripcion: '' })).statusCode).toBe(400);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    const down = await call('POST', '/api/v1/prompt/mejorar', { descripcion: 'algo' });
    expect(down.statusCode).toBe(502);
    expect(down.json().message).toMatch(/LM Studio u Ollama/);
  });
});

describe('módulo Proyectos (catálogo)', () => {
  it('GET /catalog lista dominios → proyectos → componentes; el CRUD completo funciona por HTTP', async () => {
    const dom = await call('POST', '/api/v1/domains', { nombre: 'Nuevo', color: '#112233' });
    expect(dom.statusCode).toBe(201);
    const proj = await call('POST', '/api/v1/projects', { domainId: dom.json().id, nombre: 'p1', descripcion: 'd' });
    expect(proj.statusCode).toBe(201);
    const comp = await call('POST', `/api/v1/projects/${proj.json().id}/components`, { nombre: 'api', tipo: 'api', cwd: '/x/api' });
    expect(comp.statusCode).toBe(201);

    const view = (await call('GET', '/api/v1/catalog')).json();
    const nuevo = view.dominios.find((d: { nombre: string }) => d.nombre === 'Nuevo');
    expect(nuevo.proyectos[0]).toMatchObject({ nombre: 'p1', descripcion: 'd', tareas: 0, componentes: [{ nombre: 'api', cwd: '/x/api' }] });

    expect((await call('PATCH', `/api/v1/domains/${dom.json().id}`, { color: '#ffffff' })).json().color).toBe('#ffffff');
    expect((await call('PATCH', `/api/v1/projects/${proj.json().id}`, { nombre: 'p2', descripcion: null })).json()).toMatchObject({ nombre: 'p2', descripcion: null });
    expect((await call('PATCH', `/api/v1/components/${comp.json().id}`, { cwd: '/y' })).json().cwd).toBe('/y');

    expect((await call('DELETE', `/api/v1/components/${comp.json().id}`)).json()).toEqual({ tareasLimpiadas: 0 });
    expect((await call('DELETE', `/api/v1/projects/${proj.json().id}`)).json()).toEqual({ tareas: 0 });
    expect((await call('DELETE', `/api/v1/domains/${dom.json().id}`)).statusCode).toBe(204);
  });

  it('errores: duplicado = 409, ruta relativa / cuerpo inválido = 400, inexistente = 404', async () => {
    expect((await call('POST', '/api/v1/domains', { nombre: 'Dominio', color: '#112233' })).statusCode).toBe(409);
    expect((await call('POST', '/api/v1/domains', { nombre: 'X', color: 'rojo' })).statusCode).toBe(400);
    expect((await call('POST', `/api/v1/projects/${h.projectId}/components`, { nombre: 'z', tipo: 'api', cwd: 'relativa' })).statusCode).toBe(400);
    expect((await call('POST', `/api/v1/projects/${h.projectId}/components`, { nombre: 'z', tipo: 'api' })).statusCode).toBe(400);
    expect((await call('PATCH', '/api/v1/domains/nada', { nombre: 'x' })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/v1/projects/nada')).statusCode).toBe(404);
  });
});

describe('sesiones y vínculos', () => {
  beforeEach(() => {
    h.adapter.sessions = [{ sessionRef: 's1', cwd: '/grupo', titulo: 'Sesión uno', ultimaActividad: 5 }];
  });

  it('GET /sessions incluye los vínculos; POST /bindings vincula (201) y DELETE desvincula (204)', async () => {
    const created = await call('POST', '/api/v1/bindings', { agentId: 'fake', projectId: h.projectId, sessionRef: 's1' });
    expect(created.statusCode).toBe(201);
    const binding = created.json();

    const [session] = (await call('GET', '/api/v1/sessions?agentId=fake')).json();
    expect(session).toMatchObject({ sessionRef: 's1', vinculos: [{ bindingId: binding.id, proyecto: 'proyecto' }] });

    expect((await call('DELETE', `/api/v1/bindings/${binding.id}`)).statusCode).toBe(204);
    expect((await call('GET', '/api/v1/sessions?agentId=fake')).json()[0].vinculos).toEqual([]);
  });

  it('errores: sesión/proyecto/agente inexistentes = 404, cuerpo incompleto = 400', async () => {
    expect((await call('POST', '/api/v1/bindings', { agentId: 'fake', projectId: h.projectId, sessionRef: 'nada' })).statusCode).toBe(404);
    expect((await call('POST', '/api/v1/bindings', { agentId: 'fake', projectId: 'nada', sessionRef: 's1' })).statusCode).toBe(404);
    expect((await call('POST', '/api/v1/bindings', { agentId: 'fake' })).statusCode).toBe(400);
    expect((await call('DELETE', '/api/v1/bindings/nada')).statusCode).toBe(404);
  });

  it('PATCH renombra y archiva; DELETE elimina la sesión y desactiva sus vínculos', async () => {
    expect((await call('PATCH', '/api/v1/sessions/fake/s1', { titulo: 'Renombrada', archivada: true })).statusCode).toBe(204);
    const [session] = (await call('GET', '/api/v1/sessions?agentId=fake')).json();
    expect(session).toMatchObject({ titulo: 'Renombrada', archivada: true });

    const binding = (await call('POST', '/api/v1/bindings', { agentId: 'fake', projectId: h.projectId, sessionRef: 's1' })).json();
    expect((await call('DELETE', '/api/v1/sessions/fake/s1')).statusCode).toBe(204);
    expect((await call('GET', '/api/v1/sessions?agentId=fake')).json()).toEqual([]);
    expect((await h.uow.repos.bindings.get(binding.id))?.activo).toBe(false);
  });

  it('gestión con errores: cuerpo vacío = 400, sesión inexistente = 404, ocupada = 400', async () => {
    expect((await call('PATCH', '/api/v1/sessions/fake/s1', {})).statusCode).toBe(400);
    expect((await call('PATCH', '/api/v1/sessions/fake/nada', { titulo: 'X' })).statusCode).toBe(404);
    expect((await call('DELETE', '/api/v1/sessions/fake/nada')).statusCode).toBe(404);

    h.adapter.busy = new Map([['s1', 'abierta en cli (pid 9, busy)']]);
    expect((await call('DELETE', '/api/v1/sessions/fake/s1')).statusCode).toBe(400);
    expect((await call('GET', '/api/v1/sessions?agentId=fake')).json()).toHaveLength(1);
  });

  it('una sesión vinculada permite encolar una tarea de un proyecto sin componentes', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'sin-componentes' });
    const task = (await call('POST', '/api/v1/tasks', { projectId: bare.id, titulo: 't', paso })).json();
    await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'lista' });
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'encolada' })).statusCode).toBe(400);

    await call('POST', '/api/v1/bindings', { agentId: 'fake', projectId: bare.id, sessionRef: 's1' });
    expect((await call('POST', `/api/v1/tasks/${task.id}/transition`, { to: 'encolada' })).statusCode).toBe(200);
  });
});

describe('políticas', () => {
  it('PUT crea/actualiza sin duplicar, GET lista, DELETE borra', async () => {
    const first = await call('PUT', '/api/v1/policies', { autoApprove: ['Read'] });
    expect(first.statusCode).toBe(200);
    await call('PUT', '/api/v1/policies', { autoApprove: ['Read', 'Edit'] });
    await call('PUT', '/api/v1/policies', { agentId: 'fake', autoApprove: ['Write'] });

    const list = (await call('GET', '/api/v1/policies')).json();
    expect(list).toHaveLength(2);
    expect(list.find((p: { agentId: string | null }) => p.agentId === null).autoApprove).toEqual(['Read', 'Edit']);

    expect((await call('DELETE', `/api/v1/policies/${first.json().id}`)).statusCode).toBe(204);
    expect((await call('GET', '/api/v1/policies')).json()).toHaveLength(1);
    expect((await call('DELETE', '/api/v1/policies/nada')).statusCode).toBe(404);
  });

  it('valida alcance y cuerpo', async () => {
    expect((await call('PUT', '/api/v1/policies', { agentId: 'nada', autoApprove: [] })).statusCode).toBe(404);
    expect((await call('PUT', '/api/v1/policies', { autoApprove: 'Read' })).statusCode).toBe(400);
    expect((await call('PUT', '/api/v1/policies', {})).statusCode).toBe(400);
  });

  it('una política guardada por la API es la que usa el despacho', async () => {
    await call('PUT', '/api/v1/policies', { agentId: 'fake', autoApprove: ['Read', 'Edit'] });
    await call('POST', '/api/v1/dispatch', { projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' });
    await h.service.drain();
    expect(h.adapter.requests[0]?.autoApprove).toEqual(['Read', 'Edit']);
  });
});
