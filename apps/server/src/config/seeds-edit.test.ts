import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, parseSeedsConfig, type SeedsConfig } from '@aisd/core';
import { editSeedsFile } from './files';
import { applySeedsEdit, SeedsDriftError } from './seeds-edit';

const base = (): SeedsConfig =>
  parseSeedsConfig({
    dominios: [
      {
        nombre: 'Cocina',
        color: '#7fb5ff',
        proyectos: [
          { nombre: 'horno', componentes: [{ nombre: 'horno', tipo: 'front', cwd: '/x/horno' }, { nombre: 'api-horno', tipo: 'api', cwd: '/x/api-horno' }] },
          { nombre: 'otro', descripcion: 'd', componentes: [] },
        ],
      },
      { nombre: 'Despensa', color: '#aabbcc', proyectos: [] },
    ],
  });

describe('applySeedsEdit (función pura)', () => {
  it('no muta el archivo recibido', () => {
    const original = base();
    const copia = structuredClone(original);
    applySeedsEdit(original, { op: 'addDomain', nombre: 'Nuevo', color: '#000000' });
    expect(original).toEqual(copia);
  });

  it('agrega dominio, proyecto y componente respetando el orden (al final)', () => {
    let s = applySeedsEdit(base(), { op: 'addDomain', nombre: 'Taller', color: '#112233' });
    s = applySeedsEdit(s, { op: 'addProject', dominio: 'Taller', nombre: 'batidora', descripcion: 'core' });
    s = applySeedsEdit(s, { op: 'addComponent', dominio: 'Taller', proyecto: 'batidora', componente: { nombre: 'api', tipo: 'api', cwd: '/h', url: 'http://localhost:8313' } });
    expect(s.dominios.map((d) => d.nombre)).toEqual(['Cocina', 'Despensa', 'Taller']);
    expect(s.dominios[2]!.proyectos[0]).toEqual({ nombre: 'batidora', descripcion: 'core', componentes: [{ nombre: 'api', tipo: 'api', cwd: '/h', url: 'http://localhost:8313' }] });
    // Editar la URL y después quitarla (null borra la clave).
    s = applySeedsEdit(s, { op: 'editComponent', dominio: 'Taller', proyecto: 'batidora', nombre: 'api', nuevo: { url: 'http://localhost:9000' } });
    expect(s.dominios[2]!.proyectos[0]!.componentes[0]!.url).toBe('http://localhost:9000');
    s = applySeedsEdit(s, { op: 'editComponent', dominio: 'Taller', proyecto: 'batidora', nombre: 'api', nuevo: { url: null } });
    expect(s.dominios[2]!.proyectos[0]!.componentes[0]).not.toHaveProperty('url');
  });

  it('agregar lo que ya está es un no-op (idempotente, como el arranque)', () => {
    const s = applySeedsEdit(base(), { op: 'addProject', dominio: 'Cocina', nombre: 'horno' });
    expect(s).toEqual(base());
    expect(applySeedsEdit(base(), { op: 'addComponent', dominio: 'Cocina', proyecto: 'horno', componente: { nombre: 'horno', tipo: 'otro', cwd: '/z' } })).toEqual(base());
  });

  it('edita dominio, proyecto (y su descripción, que null borra) y componente', () => {
    let s = applySeedsEdit(base(), { op: 'editDomain', nombre: 'Cocina', nuevo: { nombre: 'Trabajo', color: '#000001' } });
    expect(s.dominios[0]).toMatchObject({ nombre: 'Trabajo', color: '#000001' });
    s = applySeedsEdit(s, { op: 'editProject', dominio: 'Trabajo', nombre: 'otro', nuevo: { nombre: 'otro2', descripcion: null } });
    expect(s.dominios[0]!.proyectos[1]).toEqual({ nombre: 'otro2', componentes: [] }); // sin descripcion
    s = applySeedsEdit(s, { op: 'editComponent', dominio: 'Trabajo', proyecto: 'horno', nombre: 'api-horno', nuevo: { cwd: '/nuevo', tipo: 'otro' } });
    expect(s.dominios[0]!.proyectos[0]!.componentes[1]).toEqual({ nombre: 'api-horno', tipo: 'otro', cwd: '/nuevo' });
  });

  it('quita componente, proyecto y dominio; quitar lo que ya no está es un no-op', () => {
    let s = applySeedsEdit(base(), { op: 'removeComponent', dominio: 'Cocina', proyecto: 'horno', nombre: 'horno' });
    expect(s.dominios[0]!.proyectos[0]!.componentes.map((c) => c.nombre)).toEqual(['api-horno']);
    s = applySeedsEdit(s, { op: 'removeProject', dominio: 'Cocina', nombre: 'otro' });
    s = applySeedsEdit(s, { op: 'removeDomain', nombre: 'Despensa' });
    expect(s.dominios.map((d) => d.nombre)).toEqual(['Cocina']);
    expect(applySeedsEdit(s, { op: 'removeDomain', nombre: 'Despensa' })).toEqual(s);
    expect(applySeedsEdit(s, { op: 'removeComponent', dominio: 'Cocina', proyecto: 'horno', nombre: 'fantasma' })).toEqual(s);
  });

  it('editar o agregar dentro de algo que falta lanza SeedsDriftError (el archivo se desfasó)', () => {
    expect(() => applySeedsEdit(base(), { op: 'editDomain', nombre: 'Nada', nuevo: { color: '#000000' } })).toThrow(SeedsDriftError);
    expect(() => applySeedsEdit(base(), { op: 'addProject', dominio: 'Nada', nombre: 'x' })).toThrow(SeedsDriftError);
    expect(() => applySeedsEdit(base(), { op: 'editComponent', dominio: 'Cocina', proyecto: 'horno', nombre: 'nada', nuevo: { cwd: '/z' } })).toThrow(SeedsDriftError);
  });

  it('mueve un proyecto a otro dominio conservando descripción y componentes (al final del destino)', () => {
    let s = applySeedsEdit(base(), { op: 'moveProject', dominio: 'Cocina', nombre: 'otro', destino: 'Despensa' });
    expect(s.dominios[0]!.proyectos.map((p) => p.nombre)).toEqual(['horno']);
    expect(s.dominios[1]!.proyectos).toEqual([{ nombre: 'otro', descripcion: 'd', componentes: [] }]);
    s = applySeedsEdit(s, { op: 'moveProject', dominio: 'Cocina', nombre: 'horno', destino: 'Despensa' });
    expect(s.dominios[0]!.proyectos).toEqual([]);
    expect(s.dominios[1]!.proyectos.map((p) => p.nombre)).toEqual(['otro', 'horno']);
    expect(s.dominios[1]!.proyectos[1]!.componentes).toEqual(base().dominios[0]!.proyectos[0]!.componentes);
    // Al mismo dominio: no-op.
    expect(applySeedsEdit(base(), { op: 'moveProject', dominio: 'Cocina', nombre: 'horno', destino: 'Cocina' })).toEqual(base());
  });

  it('mover algo que falta, a un dominio que falta o encima de un homónimo lanza SeedsDriftError', () => {
    expect(() => applySeedsEdit(base(), { op: 'moveProject', dominio: 'Cocina', nombre: 'nada', destino: 'Despensa' })).toThrow(SeedsDriftError);
    expect(() => applySeedsEdit(base(), { op: 'moveProject', dominio: 'Cocina', nombre: 'horno', destino: 'Nada' })).toThrow(SeedsDriftError);
    const conHomonimo = applySeedsEdit(base(), { op: 'addProject', dominio: 'Despensa', nombre: 'horno' });
    expect(() => applySeedsEdit(conHomonimo, { op: 'moveProject', dominio: 'Cocina', nombre: 'horno', destino: 'Despensa' })).toThrow(SeedsDriftError);
  });
});

describe('editSeedsFile (escritura atómica)', () => {
  let dir: string;
  let path: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'seeds-'));
    path = join(dir, 'seeds.json');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  const snapshot = (nombre = 'DesdeLaBase') => async () => parseSeedsConfig({ dominios: [{ nombre, color: '#010203', proyectos: [] }] });
  const read = async () => JSON.parse(await readFile(path, 'utf8')) as SeedsConfig;

  it('aplica la edición y escribe el archivo válido, sin dejar temporales', async () => {
    await writeFile(path, JSON.stringify(base()));
    await editSeedsFile(path, { op: 'addDomain', nombre: 'Nuevo', color: '#0a0b0c' }, snapshot());
    expect((await read()).dominios.map((d) => d.nombre)).toEqual(['Cocina', 'Despensa', 'Nuevo']);
    expect(await readdir(dir)).toEqual(['seeds.json']);
  });

  it('un archivo ausente se arma desde la base (snapshot) con la edición aplicada', async () => {
    await editSeedsFile(path, { op: 'addProject', dominio: 'DesdeLaBase', nombre: 'p' }, snapshot());
    expect((await read()).dominios[0]).toMatchObject({ nombre: 'DesdeLaBase', proyectos: [{ nombre: 'p' }] });
  });

  it('un archivo con JSON roto NO se pisa: se informa y queda tal cual', async () => {
    await writeFile(path, '{ esto no es json');
    await expect(editSeedsFile(path, { op: 'addDomain', nombre: 'X', color: '#000000' }, snapshot())).rejects.toBeInstanceOf(ConfigError);
    expect(await readFile(path, 'utf8')).toBe('{ esto no es json');
  });

  it('si el archivo se desfasó (no tiene el objetivo de la edición) se regenera desde la base', async () => {
    await writeFile(path, JSON.stringify(base()));
    await editSeedsFile(path, { op: 'editDomain', nombre: 'NoEstaEnElArchivo', nuevo: { color: '#000000' } }, snapshot('Regenerado'));
    expect((await read()).dominios.map((d) => d.nombre)).toEqual(['Regenerado']);
  });

  it('si el resultado quedaría inválido (sin dominios) no se toca el original', async () => {
    const solo = parseSeedsConfig({ dominios: [{ nombre: 'Unico', color: '#000000', proyectos: [] }] });
    await writeFile(path, JSON.stringify(solo));
    await expect(editSeedsFile(path, { op: 'removeDomain', nombre: 'Unico' }, snapshot())).rejects.toBeInstanceOf(ConfigError);
    expect((await read()).dominios.map((d) => d.nombre)).toEqual(['Unico']);
  });
});
