import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgentsConfig, parseSeedsConfig, silentLogger } from '@aisd/core';
import { createAdapters, resolveProviderBlock } from '../adapters';
import { parseOpenCodeProviders } from './files';

/**
 * Los archivos de ejemplo son lo PRIMERO que copia quien instala el proyecto: tienen que ser válidos con los parsers
 * reales y coherentes entre sí (cada proveedor de OpenCode que usa un agente tiene que existir, cada clave declarada
 * tiene que estar en .env.example). Si alguien cambia un esquema y olvida un ejemplo, esto falla.
 */
const root = resolve(import.meta.dirname, '../../../..');
const json = (file: string): unknown => JSON.parse(readFileSync(resolve(root, file), 'utf8'));
const text = (file: string): string => readFileSync(resolve(root, file), 'utf8');

describe('archivos de ejemplo', () => {
  const agents = parseAgentsConfig(json('agents.example.json'), 'agents.example.json');
  const providers = parseOpenCodeProviders(json('opencode.example.json'), 'opencode.example.json');

  it('agents.example.json es válido y cubre los cinco tipos de agente', () => {
    expect(new Set(agents.agentes.map((a) => a.tipo))).toEqual(new Set(['claude', 'codex', 'qwen', 'opencode']));
  });

  it('seeds.example.json es válido y no apunta a nada real', () => {
    const seeds = parseSeedsConfig(json('seeds.example.json'), 'seeds.example.json');
    const cwds = seeds.dominios.flatMap((d) => d.proyectos.flatMap((p) => p.componentes.map((c) => c.cwd)));
    expect(cwds.length).toBeGreaterThan(0);
    expect(cwds.every((cwd) => cwd.startsWith('/ruta/a/'))).toBe(true);
  });

  it('cada agente se puede instanciar con los ejemplos (incluidos los de OpenCode)', () => {
    expect([...createAdapters(agents, silentLogger, providers).keys()]).toEqual(agents.agentes.map((a) => a.id));
  });

  it('cada agente de OpenCode con baseURL propia genera un bloque de proveedor coherente con opencode.example.json', () => {
    for (const agent of agents.agentes) {
      if (agent.tipo !== 'opencode') continue;
      const block = resolveProviderBlock(agent, providers);
      if (agent.runner.baseURL !== undefined) {
        expect(block, agent.id).toBeDefined();
        expect((block!['settings'] as { baseURL: string }).baseURL).toBe(agent.runner.baseURL);
      }
    }
  });

  it('toda variable de clave que declara un agente está documentada en .env.example', () => {
    const env = text('.env.example');
    for (const agent of agents.agentes) {
      if (agent.auth.envKey !== undefined) expect(env, `${agent.id}: ${agent.auth.envKey}`).toContain(agent.auth.envKey);
    }
  });

  it('los ejemplos de OpenCode nunca llevan una clave en claro', () => {
    for (const block of Object.values(providers)) {
      const key = ((block['settings'] ?? block['options']) as { apiKey?: string } | undefined)?.apiKey;
      if (key !== undefined) expect(key).toMatch(/^\{env:[A-Z_]+\}$/);
    }
  });
});
