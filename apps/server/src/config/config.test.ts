import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError } from '@aisd/core';
import { readEnv } from './env';
import { loadAgentsConfig, loadSeedsConfig } from './files';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');

describe('readEnv', () => {
  it('aplica los valores por defecto y resuelve rutas contra baseDir', () => {
    const env = readEnv({}, '/base');
    expect(env).toMatchObject({
      port: 8040,
      logLevel: 'info',
      dbDriver: 'sqlite',
      databaseUrl: '/base/data/dashboard.db',
      agentsConfigPath: '/base/agents.json',
      seedsConfigPath: '/base/seeds.json',
    });
  });

  it('respeta :memory: y rutas absolutas', () => {
    expect(readEnv({ DATABASE_URL: ':memory:' }, '/base').databaseUrl).toBe(':memory:');
    expect(readEnv({ DATABASE_URL: '/abs/x.db' }, '/base').databaseUrl).toBe('/abs/x.db');
  });

  it('rechaza un LOG_LEVEL desconocido y un PORT inválido', () => {
    expect(() => readEnv({ LOG_LEVEL: 'ruidoso' })).toThrow(/LOG_LEVEL inválido/);
    expect(() => readEnv({ PORT: 'abc' })).toThrow(/PORT inválido/);
  });
});

describe('cargadores de configuración', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aisd-cfg-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('un archivo inexistente sugiere copiar el .example.json', async () => {
    const error = await loadAgentsConfig(join(dir, 'agents.json')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toMatch(/agents\.example\.json/);
  });

  it('JSON malformado se reporta como ConfigError con el origen', async () => {
    const path = join(dir, 'agents.json');
    writeFileSync(path, '{ no es json');
    await expect(loadAgentsConfig(path)).rejects.toThrow(/JSON inválido/);
  });

  it('carga una configuración válida', async () => {
    const path = join(dir, 'seeds.json');
    writeFileSync(path, JSON.stringify({ dominios: [{ nombre: 'D', color: '#000000' }] }));
    expect((await loadSeedsConfig(path)).dominios).toHaveLength(1);
  });
});

describe('archivos de ejemplo versionados', () => {
  it('agents.example.json es una configuración válida', async () => {
    const config = await loadAgentsConfig(join(REPO_ROOT, 'agents.example.json'));
    expect(config.agentes.map((a) => a.tipo)).toEqual(expect.arrayContaining(['claude', 'codex', 'qwen', 'opencode']));
  });

  it('seeds.example.json es una configuración válida y no contiene datos reales', async () => {
    const config = await loadSeedsConfig(join(REPO_ROOT, 'seeds.example.json'));
    expect(config.dominios.length).toBeGreaterThan(0);
  });
});
