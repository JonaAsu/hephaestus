import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotFoundError, parseSeedsConfig, type SeedsConfig } from '@aisd/core';
import { applySeeds } from '../db/seed';
import { editSeedsFile } from '../config/files';
import { createHarness, type Harness } from '../test/harness';
import { CatalogService } from './catalog-service';
import { ConflictError, ValidationError } from './errors';

let h: Harness;
let dir: string;
let path: string;
let catalog: CatalogService;
const existing = new Set<string>();

beforeEach(async () => {
  h = await createHarness();
  dir = await mkdtemp(join(tmpdir(), 'catalog-'));
  path = join(dir, 'seeds.json');
  existing.clear();
  catalog = new CatalogService({
    uow: h.uow,
    file: { path, edit: (edit, snapshot) => editSeedsFile(path, edit, snapshot) },
    dirExists: (p) => existing.has(p),
  });
});
afterEach(async () => {
  await h.close();
  await rm(dir, { recursive: true, force: true });
});

const file = async () => JSON.parse(await readFile(path, 'utf8')) as SeedsConfig;
const domainId = async (nombre = 'Dominio') => (await h.uow.repos.domains.findByNombre(nombre))!.id;

describe('CatalogService — altas', () => {
  it('crea dominio, proyecto y componente: quedan en la base Y en seeds.json (que se arma desde la base si no existía)', async () => {
    await catalog.createDomain({ nombre: '  Taller ', color: '#ABCDEF' });
    const domain = (await h.uow.repos.domains.findByNombre('Taller'))!;
    expect(domain.color).toBe('#abcdef'); // normalizado

    const project = await catalog.createProject({ domainId: domain.id, nombre: 'batidora', descripcion: ' el núcleo ' });
    await catalog.createComponent(project.id, { nombre: 'api', tipo: 'api', cwd: '/Users/x/batidora/' });

    expect((await h.uow.repos.components.listByProject(project.id))[0]).toMatchObject({ nombre: 'api', cwd: '/Users/x/batidora' }); // sin "/" final
    const seeds = await file();
    expect(seeds.dominios.find((d) => d.nombre === 'Taller')).toEqual({
      nombre: 'Taller',
      color: '#abcdef',
      proyectos: [{ nombre: 'batidora', descripcion: 'el núcleo', componentes: [{ nombre: 'api', tipo: 'api', cwd: '/Users/x/batidora' }] }],
    });
    expect(seeds.dominios.map((d) => d.nombre)).toContain('Dominio'); // lo que ya había en la base también está
  });

  it('lo que el servicio escribe es EXACTAMENTE lo que el arranque vuelve a sembrar (ida y vuelta)', async () => {
    const domain = await catalog.createDomain({ nombre: 'Nuevo', color: '#112233' });
    const project = await catalog.createProject({ domainId: domain.id, nombre: 'p' });
    await catalog.createComponent(project.id, { nombre: 'c', tipo: 'front', cwd: '/c' });

    const other = await createHarness();
    try {
      const report = await applySeeds(other.uow.repos, parseSeedsConfig(await file()));
      // El otro harness ya tenía "Dominio/proyecto/api" (idempotente: no se duplica); solo siembra lo nuevo.
      expect(report).toMatchObject({ dominios: 1, proyectos: 1, componentes: 1 });
      expect((await other.uow.repos.domains.findByNombre('Nuevo')) !== null).toBe(true);
    } finally {
      await other.close();
    }
  });

  it('al dar de alta un componente avisa (para generar su mapa) y no avisa si el alta falla', async () => {
    const onComponentCreated = vi.fn();
    const withHook = new CatalogService({ uow: h.uow, file: { path, edit: (edit, snapshot) => editSeedsFile(path, edit, snapshot) }, dirExists: (p) => existing.has(p), onComponentCreated });
    const component = await withHook.createComponent(h.projectId, { nombre: 'front-nuevo', tipo: 'front', cwd: '/Users/x/front' });
    expect(onComponentCreated).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: component.id, nombre: 'front-nuevo' }));
    await expect(withHook.createComponent(h.projectId, { nombre: 'front-nuevo', tipo: 'front', cwd: '/otra' })).rejects.toBeInstanceOf(ConflictError);
    expect(onComponentCreated).toHaveBeenCalledTimes(1);
  });

  it('rechaza duplicados (409), nombres vacíos, colores, tipos y rutas no absolutas (400)', async () => {
    await expect(catalog.createDomain({ nombre: 'Dominio', color: '#112233' })).rejects.toBeInstanceOf(ConflictError);
    await expect(catalog.createDomain({ nombre: '   ', color: '#112233' })).rejects.toBeInstanceOf(ValidationError);
    await expect(catalog.createDomain({ nombre: 'X', color: 'rojo' })).rejects.toBeInstanceOf(ValidationError);
    await expect(catalog.createProject({ domainId: await domainId(), nombre: 'proyecto' })).rejects.toBeInstanceOf(ConflictError);
    await expect(catalog.createComponent(h.projectId, { nombre: 'api', tipo: 'api', cwd: '/otra' })).rejects.toBeInstanceOf(ConflictError);
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'raro', cwd: '/z' })).rejects.toBeInstanceOf(ValidationError);
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'api', cwd: 'relativa/ruta' })).rejects.toThrow(/absoluta/);
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'api', cwd: '/' })).rejects.toThrow(/raíz del disco/);
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'api', cwd: '//' })).rejects.toThrow(/raíz del disco/);
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'api', cwd: '/srv/tienda/../../etc' })).rejects.toThrow(/«\.\.»/);
    await expect(catalog.createComponent(h.projectId, { nombre: 'u', tipo: 'api', cwd: '/u', url: 'no-es-url' })).rejects.toThrow(/URL no es válida/);
    const conUrl = await catalog.createComponent(h.projectId, { nombre: 'web', tipo: 'front', cwd: '/web', url: 'http://localhost:8313/' });
    expect(conUrl.url).toBe('http://localhost:8313'); // se normaliza (sin barra final)
    expect((await catalog.updateComponent(conUrl.id, { url: '' })).url).toBeNull(); // vacío = quitar
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'api', cwd: '/a\u0000b' })).rejects.toBeInstanceOf(ValidationError);
    await expect(catalog.createProject({ domainId: 'nada', nombre: 'p' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('un rechazo no deja nada a medias: ni en la base ni en el archivo', async () => {
    await expect(catalog.createComponent(h.projectId, { nombre: 'z', tipo: 'api', cwd: 'mal' })).rejects.toBeInstanceOf(ValidationError);
    expect((await h.uow.repos.components.listByProject(h.projectId)).map((c) => c.nombre)).toEqual(['api']);
  });
});

describe('CatalogService — ediciones', () => {
  it('renombra proyecto y componente conservando su identidad: las tareas y vínculos siguen donde estaban', async () => {
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 't', descripcion: '' });
    await catalog.createDomain({ nombre: 'Aux', color: '#000000' }); // fuerza la creación del archivo
    await catalog.updateProject(h.projectId, { nombre: 'renombrado', descripcion: 'nueva' });

    expect((await h.uow.repos.projects.get(h.projectId))!.nombre).toBe('renombrado');
    expect((await h.uow.repos.tasks.get(task.id))!.projectId).toBe(h.projectId); // misma id: nada se perdió
    const seeds = await file();
    expect(seeds.dominios.find((d) => d.nombre === 'Dominio')!.proyectos[0]).toMatchObject({ nombre: 'renombrado', descripcion: 'nueva' });

    const comp = (await h.uow.repos.components.listByProject(h.projectId))[0]!;
    await catalog.updateComponent(comp.id, { cwd: '/nueva/ruta', tipo: 'otro' });
    expect((await h.uow.repos.components.get(comp.id))).toMatchObject({ cwd: '/nueva/ruta', tipo: 'otro' });
    expect((await file()).dominios.find((d) => d.nombre === 'Dominio')!.proyectos[0]!.componentes[0]).toMatchObject({ cwd: '/nueva/ruta', tipo: 'otro' });
  });

  it('cambiar dominio y color; renombrar a un nombre ya usado es 409; una descripción vacía la borra', async () => {
    await catalog.createDomain({ nombre: 'Otro', color: '#000000' });
    await expect(catalog.updateDomain(await domainId(), { nombre: 'Otro' })).rejects.toBeInstanceOf(ConflictError);
    await catalog.updateDomain(await domainId(), { nombre: 'Cocina', color: '#ff0000' });
    expect((await file()).dominios.find((d) => d.nombre === 'Cocina')).toMatchObject({ color: '#ff0000' });

    await catalog.updateProject(h.projectId, { descripcion: 'algo' });
    await catalog.updateProject(h.projectId, { descripcion: '  ' });
    expect((await h.uow.repos.projects.get(h.projectId))!.descripcion).toBeNull();
    expect((await file()).dominios.find((d) => d.nombre === 'Cocina')!.proyectos[0]).not.toHaveProperty('descripcion');
  });

  it('un seeds.json desfasado (editado a mano) se regenera desde la base en vez de fallar', async () => {
    await catalog.createDomain({ nombre: 'Aux', color: '#000000' });
    // alguien le quitó el dominio "Dominio" al archivo a mano
    const seeds = await file();
    seeds.dominios = seeds.dominios.filter((d) => d.nombre !== 'Dominio');
    await (await import('node:fs/promises')).writeFile(path, JSON.stringify(seeds));

    await catalog.updateProject(h.projectId, { nombre: 'sigue-vivo' });
    expect((await file()).dominios.find((d) => d.nombre === 'Dominio')!.proyectos[0]!.nombre).toBe('sigue-vivo');
  });
});

describe('CatalogService — mover un proyecto de dominio', () => {
  it('lo mueve conservando id, componentes, tareas y vínculos; el archivo lo pasa al destino con su descripción y componentes', async () => {
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 't', descripcion: '' });
    await catalog.updateProject(h.projectId, { descripcion: 'el horno' });
    const destino = await catalog.createDomain({ nombre: 'Despensa', color: '#00ff00' });
    const componentes = await h.uow.repos.components.listByProject(h.projectId);

    const moved = await catalog.updateProject(h.projectId, { domainId: destino.id });
    expect(moved).toMatchObject({ id: h.projectId, domainId: destino.id, nombre: 'proyecto', descripcion: 'el horno' });
    expect(await h.uow.repos.components.listByProject(h.projectId)).toEqual(componentes);
    expect((await h.uow.repos.tasks.get(task.id))!.projectId).toBe(h.projectId);

    const seeds = await file();
    expect(seeds.dominios.find((d) => d.nombre === 'Dominio')!.proyectos).toEqual([]);
    expect(seeds.dominios.find((d) => d.nombre === 'Despensa')!.proyectos).toEqual([
      { nombre: 'proyecto', descripcion: 'el horno', componentes: componentes.map((c) => ({ nombre: c.nombre, tipo: c.tipo, cwd: c.cwd })) },
    ]);
    // Ahora el dominio de origen quedó vacío y se puede borrar.
    await catalog.deleteDomain(await domainId());
    expect(await h.uow.repos.domains.findByNombre('Dominio')).toBeNull();
  });

  it('renombrar y mover a la vez: el archivo y la base quedan con el nombre nuevo en el destino', async () => {
    const destino = await catalog.createDomain({ nombre: 'Taller', color: '#0000ff' });
    await catalog.updateProject(h.projectId, { nombre: 'horno', domainId: destino.id });
    expect((await h.uow.repos.projects.findByNombre(destino.id, 'horno'))!.id).toBe(h.projectId);
    const seeds = await file();
    expect(seeds.dominios.find((d) => d.nombre === 'Taller')!.proyectos.map((p) => p.nombre)).toEqual(['horno']);
    expect(seeds.dominios.find((d) => d.nombre === 'Dominio')!.proyectos).toEqual([]);
  });

  it('rechaza un destino inexistente (404) y un nombre que ya existe en el destino (409) sin tocar nada', async () => {
    const destino = await catalog.createDomain({ nombre: 'Despensa', color: '#00ff00' });
    await catalog.createProject({ domainId: destino.id, nombre: 'proyecto' });
    const antes = await file();

    await expect(catalog.updateProject(h.projectId, { domainId: 'nada' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(catalog.updateProject(h.projectId, { domainId: destino.id })).rejects.toBeInstanceOf(ConflictError);
    await expect(catalog.updateProject(h.projectId, { nombre: 'otro', domainId: destino.id })).resolves.toMatchObject({ nombre: 'otro', domainId: destino.id });
    expect((await h.uow.repos.projects.list(destino.id)).map((p) => p.nombre).sort()).toEqual(['otro', 'proyecto']);
    expect(antes.dominios.find((d) => d.nombre === 'Dominio')!.proyectos.map((p) => p.nombre)).toEqual(['proyecto']);
  });

  it('mover al mismo dominio es un no-op', async () => {
    const moved = await catalog.updateProject(h.projectId, { domainId: await domainId() });
    expect(moved.domainId).toBe(await domainId());
  });
});

describe('CatalogService — bajas', () => {
  it('borrar un componente lo saca de las tareas que lo mencionaban y del archivo', async () => {
    const comp = (await h.uow.repos.components.listByProject(h.projectId))[0]!;
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 't', descripcion: '', componentIds: [comp.id] });
    await catalog.createDomain({ nombre: 'Aux', color: '#000000' });

    expect(await catalog.deleteComponent(comp.id)).toEqual({ tareasLimpiadas: 1 });
    expect((await h.uow.repos.tasks.get(task.id))!.componentIds).toEqual([]); // editarla ya no falla con un id fantasma
    expect((await file()).dominios.find((d) => d.nombre === 'Dominio')!.proyectos[0]!.componentes).toEqual([]);
  });

  it('borrar un proyecto se lleva sus tareas y devuelve cuántas eran; el archivo ya no lo tiene', async () => {
    await h.taskService.create({ projectId: h.projectId, titulo: 'a', descripcion: '' });
    await h.taskService.create({ projectId: h.projectId, titulo: 'b', descripcion: '' });
    await catalog.createDomain({ nombre: 'Aux', color: '#000000' });

    expect(await catalog.deleteProject(h.projectId)).toEqual({ tareas: 2 });
    expect(await h.uow.repos.projects.get(h.projectId)).toBeNull();
    expect(await h.uow.repos.tasks.list()).toEqual([]);
    expect((await file()).dominios.find((d) => d.nombre === 'Dominio')!.proyectos).toEqual([]);
  });

  it('NO borra un proyecto con tareas en cola o ejecutándose', async () => {
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'a', descripcion: '', paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake' } });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await expect(catalog.deleteProject(h.projectId)).rejects.toThrow(/en cola o ejecutándose/);
    expect(await h.uow.repos.projects.get(h.projectId)).not.toBeNull();
  });

  it('un dominio solo se borra vacío y nunca el último (seeds.json necesita uno)', async () => {
    await expect(catalog.deleteDomain(await domainId())).rejects.toThrow(/tiene proyectos/);
    const vacio = await catalog.createDomain({ nombre: 'Vacio', color: '#000000' });
    await catalog.deleteDomain(vacio.id);
    expect((await file()).dominios.map((d) => d.nombre)).not.toContain('Vacio');

    await catalog.deleteProject(h.projectId);
    await expect(catalog.deleteDomain(await domainId())).rejects.toThrow(/único dominio/);
  });
});

describe('CatalogService.view', () => {
  it('lista dominios → proyectos → componentes con conteos, y avisa qué carpetas no existen', async () => {
    const comp = (await h.uow.repos.components.listByProject(h.projectId))[0]!;
    await h.taskService.create({ projectId: h.projectId, titulo: 'a', descripcion: '' });
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 's', cwd: '/x' });
    existing.add(comp.cwd);

    const view = await catalog.view();
    expect(view.archivo).toEqual({ ruta: path, existe: false });
    const project = view.dominios[0]!.proyectos[0]!;
    expect(project).toMatchObject({ nombre: 'proyecto', tareas: 1, tareasActivas: 0, vinculos: 1 });
    expect(project.componentes[0]).toMatchObject({ nombre: 'api', cwdExiste: true });

    existing.clear();
    expect((await catalog.view()).dominios[0]!.proyectos[0]!.componentes[0]!.cwdExiste).toBe(false);
  });

  it('sin archivo configurado funciona solo contra la base', async () => {
    const solo = new CatalogService({ uow: h.uow });
    expect((await solo.view()).archivo).toBeNull();
    await solo.createDomain({ nombre: 'SoloBase', color: '#000000' });
    expect((await h.uow.repos.domains.findByNombre('SoloBase')) !== null).toBe(true);
  });
});
