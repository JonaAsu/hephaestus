import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeFakeCliForTests } from '@aisd/adapters/testing';
import { ConfigError, parseAgentsConfig, silentLogger } from '@aisd/core';
import { createAdapters, resolveProviderBlock } from './adapters';
import { parseOpenCodeProviders } from './config/files';
import { openMemoryDatabase } from './db/test-helpers';
import { RunEventBus } from './events/bus';
import { createRuntime, type Runtime } from './runtime';

const agentFor = (extra: Record<string, unknown>) =>
  parseAgentsConfig({ agentes: [{ id: 'x', tipo: 'opencode', nombre: 'X', runner: { provider: 'x' }, ...extra }] }).agentes[0] as Parameters<typeof resolveProviderBlock>[0];

describe('parseOpenCodeProviders', () => {
  it('acepta bloques con claves por referencia y un archivo sin provider', () => {
    expect(parseOpenCodeProviders({})).toEqual({});
    const ok = { provider: { dashscope: { options: { apiKey: '{env:DASHSCOPE_API_KEY}' } } } };
    expect(parseOpenCodeProviders(ok)).toEqual(ok.provider);
  });

  it('rechaza una clave de API escrita en el archivo', () => {
    expect(() => parseOpenCodeProviders({ provider: { p: { options: { apiKey: 'sk-1234' } } } })).toThrow(ConfigError);
    expect(() => parseOpenCodeProviders({ provider: { p: { options: { apiKey: 'sk-1234' } } } })).toThrow(/referencia/);
    expect(() => parseOpenCodeProviders({ providers: { p: { settings: { apiKey: 'sk-1234' } } } })).toThrow(/referencia/);
    // El formato de OpenCode 2 (`providers` + `settings`) se acepta igual que el de la 1.
    expect(parseOpenCodeProviders({ providers: { p: { settings: { apiKey: '{env:K}' } } } })).toEqual({ p: { settings: { apiKey: '{env:K}' } } });
  });

  it.each([[null], [[]], [{ provider: 3 }], [{ provider: { p: 'x' } }], [{ provider: { p: { options: 'x' } } }]])('rechaza la forma inválida %j', (raw) => {
    expect(() => parseOpenCodeProviders(raw)).toThrow(ConfigError);
  });
});

describe('resolveProviderBlock', () => {
  it('proveedor de fábrica (sin bloque ni baseURL): no se inyecta nada', () => {
    expect(resolveProviderBlock(agentFor({ runner: { provider: 'deepseek' } }), {})).toBeUndefined();
  });

  it('sintetiza un bloque OpenAI-compatible desde baseURL, modelos y envKey', () => {
    const block = resolveProviderBlock(agentFor({ runner: { provider: 'mistral', baseURL: 'https://api.mistral.ai/v1' }, modelos: ['codestral'], auth: { modo: 'api-key', envKey: 'MISTRAL_API_KEY' } }), {});
    expect(block).toEqual({
      package: '@opencode/ai/providers/openai-compatible',
      name: 'X',
      settings: { baseURL: 'https://api.mistral.ai/v1', apiKey: '{env:MISTRAL_API_KEY}' },
      models: { codestral: { name: 'codestral' } },
    });
  });

  it('completa un bloque existente sin pisar lo que el usuario definió', () => {
    const declared = { npm: 'x', options: { baseURL: 'http://a/v1', apiKey: '{env:K}' }, models: { m1: { name: 'Mío', limit: { context: 5 } } } };
    const block = resolveProviderBlock(agentFor({ runner: { provider: 'p' }, modelos: ['m1', 'm2'], auth: { modo: 'api-key', envKey: 'OTRA' } }), { p: declared })!;
    expect(block['models']).toEqual({ m1: { name: 'Mío', limit: { context: 5 } }, m2: { name: 'm2' } });
    expect((block['settings'] as Record<string, unknown>)['apiKey']).toBe('{env:K}');
    expect(block).not.toHaveProperty('options'); // el formato de la versión 1 se convierte // no pisa la clave declarada
    expect(declared.models).not.toHaveProperty('m2'); // no muta la entrada
  });

  it('los esfuerzos del agente viajan como variantes de cada modelo sintetizado', () => {
    const block = resolveProviderBlock(agentFor({ runner: { provider: 'p', baseURL: 'http://x/v1' }, modelos: ['m'], esfuerzos: ['low', 'high'] }), {})!;
    expect(block['models']).toEqual({ m: { name: 'm', variants: [{ id: 'low', settings: { reasoningEffort: 'low' } }, { id: 'high', settings: { reasoningEffort: 'high' } }] } });
  });

  it('runner.baseURL pisa el del bloque', () => {
    const block = resolveProviderBlock(agentFor({ runner: { provider: 'p', baseURL: 'http://nuevo/v1' } }), { p: { options: { baseURL: 'http://viejo/v1' } } })!;
    expect((block['settings'] as Record<string, unknown>)['baseURL']).toBe('http://nuevo/v1');
  });
});

describe('createAdapters', () => {
  it('instancia los cuatro tipos', () => {
    const config = parseAgentsConfig({
      agentes: [
        { id: 'c', tipo: 'claude', nombre: 'C' },
        { id: 'x', tipo: 'codex', nombre: 'X' },
        { id: 'q', tipo: 'qwen', nombre: 'Q' },
        { id: 'o', tipo: 'opencode', nombre: 'O', runner: { provider: 'deepseek' } },
      ],
    });
    expect([...createAdapters(config, silentLogger).keys()]).toEqual(['c', 'x', 'q', 'o']);
  });
});

describe('criterio F6: un proveedor OpenAI-compatible nuevo se suma SIN tocar código', () => {
  let runtime: Runtime;
  let db: ReturnType<typeof openMemoryDatabase>;
  let seenConfig: string;
  let projectId: string;

  beforeEach(async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'aisd-oc-'));
    const fake = await makeFakeCliForTests(`
      emit({ type: 'step_start', sessionID: 'ses_oc' });
      emit({ type: 'text', sessionID: 'ses_oc', part: { text: 'hecho con mistral' } });
      emit({ type: 'step_finish', sessionID: 'ses_oc', part: { tokens: { input: 3, output: 1 } } });
      (await import('node:fs')).writeFileSync(${JSON.stringify(join(cwd, 'config.seen'))}, process.env.OPENCODE_CONFIG_CONTENT ?? '');
      (await import('node:fs')).writeFileSync(${JSON.stringify(join(cwd, 'key.seen'))}, process.env.MISTRAL_API_KEY ?? '(ausente)');
    `);
    seenConfig = join(cwd, 'config.seen');

    // Lo único que se "escribe" es configuración: un agente en agents.json y, opcionalmente, opencode.json.
    const config = parseAgentsConfig({
      agentes: [{
        id: 'mistral', tipo: 'opencode', nombre: 'Mistral', ejecutable: fake.path,
        runner: { provider: 'mistral', baseURL: 'https://api.mistral.ai/v1' },
        modelos: ['codestral-latest'], auth: { modo: 'api-key', envKey: 'MISTRAL_API_KEY' },
      }],
    });
    db = openMemoryDatabase();
    const domain = await db.uow.repos.domains.create({ nombre: 'D', color: '#112233' });
    const project = await db.uow.repos.projects.create({ domainId: domain.id, nombre: 'p' });
    projectId = project.id;
    await db.uow.repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd });
    runtime = createRuntime({
      uow: db.uow,
      adapters: createAdapters(config, silentLogger),
      bus: new RunEventBus(),
      logger: silentLogger,
      processEnv: { PATH: process.env['PATH'] ?? '', MISTRAL_API_KEY: 'valor-secreto-123', OTRA_CLAVE: 'no-debe-pasar' }, // gitleaks:allow (valor ficticio)
      pollMs: 3_600_000,
    });
  });
  afterEach(async () => {
    await runtime.stop();
    db.close();
  });

  it('despacha con el proveedor nuevo, le inyecta el bloque y solo le pasa SU clave', async () => {
    const { runId } = await runtime.runService.startDirect({ projectId, agentId: 'mistral', prompt: 'hacelo', modelo: 'codestral-latest' });
    await runtime.runService.drain();

    expect(await db.uow.repos.runs.get(runId)).toMatchObject({ estado: 'ok', sessionRef: 'ses_oc', resumen: 'hecho con mistral' });
    const injected = JSON.parse(await readFile(seenConfig, 'utf8')) as { providers: Record<string, any> };
    expect(injected.providers['mistral'].settings).toEqual({ baseURL: 'https://api.mistral.ai/v1', apiKey: '{env:MISTRAL_API_KEY}' });
    expect(injected.providers['mistral'].models).toHaveProperty('codestral-latest');
    // La clave del agente llega por variable de entorno (OpenCode la resuelve), nunca escrita en la configuración.
    expect(JSON.stringify(injected)).not.toContain('valor-secreto-123');
    expect(await readFile(join(seenConfig, '..', 'key.seen'), 'utf8')).toBe('valor-secreto-123');
  });
});
