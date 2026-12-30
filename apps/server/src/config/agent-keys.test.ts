import { mkdtemp, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { AgentKeyStore } from './agent-keys';

let dir: string;
let base: Record<string, string | undefined>;
let env: Record<string, string | undefined>;
const open = () => new AgentKeyStore(join(dir, 'keys.json'), join(dir, '.key'), base, env);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'aisd-keys-'));
  base = { PATH: '/usr/bin', CLAVE_A: 'de-entorno' };
  env = { ...base };
});

describe('AgentKeyStore', () => {
  it('guarda cifrada (el valor nunca queda en claro en disco), con permisos 0600, y la aplica al entorno vivo', async () => {
    const store = open();
    store.set('CLAVE_B', 'sk-valor-secreto-123');
    expect(env['CLAVE_B']).toBe('sk-valor-secreto-123');
    const file = await readFile(join(dir, 'keys.json'), 'utf8');
    expect(file).not.toContain('sk-valor-secreto-123');
    expect(((await stat(join(dir, 'keys.json'))).mode & 0o777)).toBe(0o600);
    expect(store.source('CLAVE_B')).toBe('guardada');
  });

  it('sobrevive a un reinicio: load() vuelve a aplicar lo guardado', () => {
    open().set('CLAVE_B', 'sk-valor-secreto-123');
    const fresh: Record<string, string | undefined> = { ...base };
    new AgentKeyStore(join(dir, 'keys.json'), join(dir, '.key'), base, fresh).load();
    expect(fresh['CLAVE_B']).toBe('sk-valor-secreto-123');
  });

  it('una guardada pisa a la del entorno y quitarla devuelve la del entorno', () => {
    const store = open();
    store.set('CLAVE_A', 'sk-guardada-1234');
    expect(env['CLAVE_A']).toBe('sk-guardada-1234');
    expect(store.source('CLAVE_A')).toBe('guardada');
    store.clear('CLAVE_A');
    expect(env['CLAVE_A']).toBe('de-entorno');
    expect(store.source('CLAVE_A')).toBe('entorno');
  });

  it('quitar una que no tenía entorno la borra del entorno vivo', () => {
    const store = open();
    store.set('CLAVE_B', 'sk-valor-secreto-123');
    store.clear('CLAVE_B');
    expect(env).not.toHaveProperty('CLAVE_B');
    expect(store.source('CLAVE_B')).toBeNull();
  });

  it('una clave con otra llave local no se descifra: avisa y no rompe', () => {
    open().set('CLAVE_B', 'sk-valor-secreto-123');
    const errors: string[] = [];
    const other = new AgentKeyStore(join(dir, 'keys.json'), join(dir, 'otra.key'), base, { ...base });
    other.load((m) => errors.push(m));
    expect(errors.join()).toMatch(/CLAVE_B/);
  });

  it('rechaza nombres de variable inválidos', () => {
    expect(() => open().set('minuscula', 'sk-valor-secreto-123')).toThrow();
  });
});
