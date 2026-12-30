import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { silentLogger } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { createHarness, waitFor, type Harness } from '../test/harness';
import { ProjectMapService } from './project-map';
import type { DescribeEngine } from './project-map-describe';
import { scanComponent } from './project-map-scan';

let h: Harness;
afterEach(() => h.close());

const tmp = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));
const tiendaFiles = { 'src/main.ts': "import { Carrito } from './carrito';\nexport function arrancar() {}\n", 'src/carrito.ts': 'export class Carrito {}\n' };

async function setup(options: { files?: Record<string, string>; scan?: (input: Parameters<typeof scanComponent>[0]) => ReturnType<typeof scanComponent>; describer?: DescribeEngine } = {}) {
  const repo = makeRepo(options.files ?? tiendaFiles);
  h = await createHarness({ cwd: repo.dir });
  const mapsDir = join(tmp('aisd-mapas-'), 'mapas');
  const scan = vi.fn(options.scan ?? ((input: { cwd: string; nombre: string }) => scanComponent(input)));
  const service = new ProjectMapService({ uow: h.uow, settings: h.settings, logger: silentLogger, mapsDir, scan, ...(options.describer === undefined ? {} : { describer: options.describer }) });
  const [component] = await h.uow.repos.components.listByProject(h.projectId);
  return { repo, service, scan, mapsDir, component: component! };
}

describe('ProjectMapService.generate / status', () => {
  it('guarda el mapa en la base y el mapa completo como archivo; vigente hasta que cambia el commit', async () => {
    const { repo, service, mapsDir, component } = await setup();
    expect((await service.status(h.projectId))[0]).toMatchObject({ componentId: component.id, map: null, vigente: false });

    const map = await service.generate(component.id);
    expect(map.commit).toBe(repo.git('rev-parse', 'HEAD').trim());
    expect(map.archivos).toBe(2);
    expect(readFileSync(join(mapsDir, `${component.id}.md`), 'utf8')).toBe(map.mapa);
    expect((await service.status(h.projectId))[0]).toMatchObject({ vigente: true });

    repo.write('src/otro.ts', 'export const x = 1;\n'); // sin commitear: no cuenta
    expect((await service.status(h.projectId))[0]?.vigente).toBe(true);
    repo.git('add', '-A');
    repo.git('commit', '-q', '-m', 'otro');
    expect((await service.status(h.projectId))[0]?.vigente).toBe(false);
  });

  it('dos pedidos a la vez comparten un único escaneo', async () => {
    const { service, scan, component } = await setup();
    const [a, b] = await Promise.all([service.generate(component.id), service.generate(component.id)]);
    expect(a.id).toBe(b.id);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('una carpeta que no es un repositorio da un error claro y generateProject sigue con los demás', async () => {
    const { service, component } = await setup();
    const roto = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'viejo', tipo: 'otro', cwd: join(tmp('aisd-norepo-'), 'no-existe') });

    const result = await service.generateProject(h.projectId);
    expect(result.maps.map((m) => m.componentId)).toEqual([component.id]);
    expect(result.errores).toHaveLength(1);
    expect(result.errores[0]).toMatchObject({ componentId: roto.id });
    expect(result.errores[0]?.mensaje).toContain('«viejo»');
  });

  it('regenerar un componente que no existe es 404', async () => {
    const { service } = await setup();
    await expect(service.generateProject(h.projectId, 'nada')).rejects.toMatchObject({ name: 'NotFoundError' });
  });
});

describe('ProjectMapService.contextFor', () => {
  it('genera el mapa que falta, entrega el índice con la ruta del completo y no re-escanea si el repo no cambió', async () => {
    const { service, scan, mapsDir, component } = await setup();
    const text = await service.contextFor([component]);

    expect(text).toContain('# Mapa de api');
    expect(text).toContain('- src/: 2 archivos');
    expect(text).toContain(`Mapa completo de api: ${join(mapsDir, `${component.id}.md`)}`);
    expect(text).not.toContain('exporta arrancar'); // eso va solo en el completo
    expect(scan).toHaveBeenCalledTimes(1);

    await service.contextFor([component]);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('vuelve a escribir el archivo si falta aunque el mapa de la base esté vigente', async () => {
    const { service, mapsDir, component } = await setup();
    await service.contextFor([component]);
    const file = join(mapsDir, `${component.id}.md`);
    expect(existsSync(file)).toBe(true);
    const { rmSync } = await import('node:fs');
    rmSync(file);
    await service.contextFor([component]);
    expect(existsSync(file)).toBe(true);
  });

  it('un commit nuevo regenera el mapa', async () => {
    const { repo, service, scan, component } = await setup();
    await service.contextFor([component]);
    repo.write('src/nuevo.ts', 'export const n = 1;\n');
    repo.git('add', '-A');
    repo.git('commit', '-q', '-m', 'nuevo');

    expect(await service.contextFor([component])).toContain('- src/: 3 archivos');
    expect(scan).toHaveBeenCalledTimes(2);
  });

  it('falla abierto: si el escaneo falla usa el mapa viejo, y sin mapa viejo no entrega nada', async () => {
    let fail = false;
    const { repo, service, component } = await setup({ scan: (input) => (fail ? Promise.reject(new Error('boom')) : scanComponent(input)) });
    expect(await service.contextFor([])).toBeNull();

    fail = true;
    expect(await service.contextFor([component])).toBeNull(); // nunca hubo mapa

    fail = false;
    await service.contextFor([component]);
    fail = true;
    repo.write('x.ts', 'export const x = 1;\n');
    repo.git('add', '-A');
    repo.git('commit', '-q', '-m', 'x');
    expect(await service.contextFor([component])).toContain('# Mapa de api'); // el viejo
  });

  it('sin carpeta de mapas solo viaja el índice, sin ruta', async () => {
    const repo = makeRepo(tiendaFiles);
    h = await createHarness({ cwd: repo.dir });
    const service = new ProjectMapService({ uow: h.uow, settings: h.settings, logger: silentLogger });
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    const text = await service.contextFor([component!]);
    expect(text).toContain('# Mapa de api');
    expect(text).not.toContain('Mapa completo de');
  });

  it('el texto total tiene tope', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 40; i++) files[`carpeta-numero-${i}/a.ts`] = 'export const a = 1;\n';
    const { service, component } = await setup({ files });
    const second = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'segundo', tipo: 'otro', cwd: component.cwd });
    const third = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'tercero', tipo: 'otro', cwd: component.cwd });
    const text = await service.contextFor([component, second, third]);
    expect(text!.length).toBeLessThanOrEqual(6_100);
  });
});

describe('ProjectMapService: descripciones', () => {
  const cuerpo = (extra: string) => `${extra}\nexport const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\nexport const e = 5;\n`;
  const files = { 'src/main.ts': cuerpo("import { util } from './util';"), 'src/util.ts': cuerpo('// util') };
  const engine = (): DescribeEngine & { complete: ReturnType<typeof vi.fn> } => ({
    complete: vi.fn(async (_i: string, text: string) => [...text.matchAll(/^=== (.+) ===$/gm)].map((m) => `${m[1]} :: Descripción de ${m[1]}`).join('\n')),
  });

  it('apagado nunca llama al motor; encendido describe, guarda y cuenta lo descripto', async () => {
    const describer = engine();
    const { service, component } = await setup({ files, describer });

    await service.generate(component.id);
    expect(describer.complete).not.toHaveBeenCalled();
    expect((await service.status(h.projectId))[0]?.map?.descritos).toBe(0);

    await h.settings.update({ mapaDescripciones: true });
    const map = await service.generate(component.id);
    expect(describer.complete).toHaveBeenCalledTimes(1);
    expect(Object.keys(map.descripciones).sort()).toEqual(['src/main.ts', 'src/util.ts']);
    expect(map.mapa).toContain('Descripción de src/util.ts');
    expect(map.indice).toContain('src/util.ts (1) — Descripción de src/util.ts');
    expect((await service.status(h.projectId))[0]?.map?.descritos).toBe(2);
  });

  it('un commit nuevo vuelve a describir solo el archivo que cambió', async () => {
    const describer = engine();
    const { repo, service, component } = await setup({ files, describer });
    await h.settings.update({ mapaDescripciones: true });
    await service.generate(component.id);

    repo.write('src/util.ts', cuerpo('// util, ahora distinta'));
    repo.git('add', '-A');
    repo.git('commit', '-q', '-m', 'cambia util');
    await service.generate(component.id);

    expect(describer.complete).toHaveBeenCalledTimes(2);
    const second = describer.complete.mock.calls[1]![1] as string;
    expect(second).toContain('=== src/util.ts ===');
    expect(second).not.toContain('=== src/main.ts ===');
  });

  it('con las descripciones apagadas se conservan las que ya había', async () => {
    const { service, component } = await setup({ files, describer: engine() });
    await h.settings.update({ mapaDescripciones: true });
    await service.generate(component.id);
    await h.settings.update({ mapaDescripciones: false });

    const map = await service.generate(component.id);
    expect(Object.keys(map.descripciones)).toHaveLength(2);
    expect(map.mapa).toContain('Descripción de src/main.ts');
  });

  it('si el motor falla el mapa se guarda igual y el aviso llega por generateProject', async () => {
    const describer: DescribeEngine = { complete: vi.fn().mockRejectedValue(new Error('El motor no respondió.')) };
    const { service, component } = await setup({ files, describer });
    await h.settings.update({ mapaDescripciones: true });

    const result = await service.generateProject(h.projectId);
    expect(result.errores).toEqual([]);
    expect(result.maps).toHaveLength(1);
    expect(result.maps[0]).toMatchObject({ componentId: component.id, descritos: 0 });
    expect(result.avisos).toEqual(['api: No se pudieron describir todos los archivos: El motor no respondió.']);
    expect(await h.uow.repos.projectMaps.get(component.id)).not.toBeNull();
  });

  it('los fragmentos que viajan al motor llevan los secretos tachados', async () => {
    const describer = engine();
    const repo = makeRepo({ 'src/a.ts': cuerpo("const clave = 'sk-secreta-123';") });
    h = await createHarness({ cwd: repo.dir });
    const service = new ProjectMapService({ uow: h.uow, settings: h.settings, logger: silentLogger, describer, secrets: () => ['sk-secreta-123'] });
    await h.settings.update({ mapaDescripciones: true });
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    await service.generate(component!.id);
    expect(describer.complete.mock.calls[0]![1]).not.toContain('sk-secreta-123');
  });
});

describe('ProjectMapService: nota en el vault', () => {
  const vault = () => {
    const dir = tmp('aisd-vault-');
    mkdirSync(join(dir, '.obsidian'));
    return dir;
  };

  it('con «también en el vault» escribe mapa-<proyecto>-<componente>.md; lo que se agrega debajo se conserva', async () => {
    const { service, component } = await setup();
    const dir = vault();
    await h.settings.update({ obsidianVault: dir, mapaVault: true });
    await service.generate(component.id);

    const note = join(dir, 'tablero', 'mapas', 'mapa-proyecto-api.md');
    expect(readFileSync(note, 'utf8')).toContain('aisd_mapa: ' + component.id);
    expect(readFileSync(note, 'utf8')).toContain('# Mapa de api');

    writeFileSync(note, `${readFileSync(note, 'utf8')}\nmi anotación\n`);
    await service.generate(component.id);
    expect(readFileSync(note, 'utf8')).toContain('mi anotación');
  });

  it('apagado no escribe nada, y una nota ajena con el mismo nombre no se pisa', async () => {
    const { service, component } = await setup();
    const dir = vault();
    await h.settings.update({ obsidianVault: dir });
    await service.generate(component.id);
    expect(existsSync(join(dir, 'tablero', 'mapas'))).toBe(false);

    await h.settings.update({ mapaVault: true });
    mkdirSync(join(dir, 'tablero', 'mapas'), { recursive: true });
    const note = join(dir, 'tablero', 'mapas', 'mapa-proyecto-api.md');
    writeFileSync(note, 'nota mía, sin marca\n');
    await service.generate(component.id);
    expect(readFileSync(note, 'utf8')).toBe('nota mía, sin marca\n');
  });
});

describe('ProjectMapService.view / autoGenerate', () => {
  it('view devuelve el índice y el mapa completo guardados con su archivo; null si no hay; rechaza un componente ajeno', async () => {
    const { service, component, mapsDir } = await setup();
    expect(await service.view(h.projectId, component.id)).toBeNull();
    const map = await service.generate(component.id);
    expect(await service.view(h.projectId, component.id)).toMatchObject({ componentId: component.id, nombre: 'api', archivos: 2, descritos: 0, indice: map.indice, mapa: map.mapa, archivo: join(mapsDir, `${component.id}.md`) });
    await expect(service.view(h.projectId, 'no-existe')).rejects.toThrow();
    const other = await h.uow.repos.projects.create({ domainId: (await h.uow.repos.projects.get(h.projectId))!.domainId, nombre: 'otro' });
    await expect(service.view(other.id, component.id)).rejects.toThrow(); // el componente no es de ese proyecto
  });

  it('autoGenerate solo genera con el mapa marcado por defecto, y un fallo no se propaga', async () => {
    const { service, scan, component } = await setup();
    await service.autoGenerate(component.id);
    expect(scan).not.toHaveBeenCalled();

    await h.settings.update({ mapaProyecto: true });
    await service.autoGenerate(component.id);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(await h.uow.repos.projectMaps.get(component.id)).not.toBeNull();

    await expect(service.autoGenerate('no-existe')).resolves.toBeUndefined();
  });
});

describe('mapa en el runtime', () => {
  const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
  async function run(titulo: string, step: Record<string, unknown> = {}, usarMapa?: boolean) {
    const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: titulo, paso: { ...paso, ...step }, ...(usarMapa === undefined ? {} : { usarMapa }) });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await waitFor(async () => (await h.uow.repos.tasks.get(task.id))?.estado === 'hecha');
    await h.runtime.executor.drain();
  }

  async function harnessWithMaps() {
    const repo = makeRepo(tiendaFiles);
    h = await createHarness({ cwd: repo.dir, mapsDir: join(tmp('aisd-mapas-'), 'mapas') });
    await h.settings.update({ memoriaResumen: false });
  }

  it('encendido, una sesión nueva recibe el índice y la ruta del completo, y una que continúa no', async () => {
    await harnessWithMaps();
    await h.settings.update({ mapaProyecto: true });

    await run('Con mapa'); // el primer run abre la sesión del proyecto
    const prompt = h.adapter.requests.at(-1)?.prompt ?? '';
    expect(prompt).toContain('## Mapa del código');
    expect(prompt).toContain('# Mapa de api');
    expect(prompt).toContain('Mapa completo de api:');

    await run('Continúa'); // la sesión ya existe: ese historial ya lo tiene
    expect(h.adapter.requests.at(-1)?.prompt).not.toContain('## Mapa del código');
  });

  it('la tarea manda: marcada recibe el mapa con el ajuste apagado, y sin marca no lo recibe con el ajuste encendido', async () => {
    await harnessWithMaps();
    await run('Marcada', {}, true);
    expect(h.adapter.requests.at(-1)?.prompt).toContain('## Mapa del código');
    // otro proyecto de sesión: se desvincula la sesión para que la siguiente sea nueva
    for (const b of await h.uow.repos.bindings.listActive()) await h.uow.repos.bindings.deactivate(b.id);

    await h.settings.update({ mapaProyecto: true });
    await run('Sin marca', {}, false);
    expect(h.adapter.requests.at(-1)?.prompt).not.toContain('## Mapa del código');
  });

  it('una tarea nueva toma el valor del ajuste y se puede elegir al crearla y editarla', async () => {
    await harnessWithMaps();
    const base = { projectId: h.projectId, titulo: 't', descripcion: 'd', paso };
    expect((await h.taskService.create(base)).usarMapa).toBe(false);
    await h.settings.update({ mapaProyecto: true });
    const withDefault = await h.taskService.create(base);
    expect(withDefault.usarMapa).toBe(true);
    expect((await h.taskService.create({ ...base, usarMapa: false })).usarMapa).toBe(false);
    expect((await h.taskService.update(withDefault.id, { usarMapa: false })).usarMapa).toBe(false);
  });

  it('apagado (el valor por defecto) no agrega nada ni escanea', async () => {
    await harnessWithMaps();
    await run('Sin mapa');
    expect(h.adapter.requests.at(-1)?.prompt).not.toContain('## Mapa del código');
    expect(await h.uow.repos.projectMaps.listByProject(h.projectId)).toEqual([]);
  });
});
