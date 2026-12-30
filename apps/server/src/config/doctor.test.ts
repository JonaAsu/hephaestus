import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAgentsConfig, type AgentConfig } from '@aisd/core';
import { buildDoctorReport, formatReport, runDoctor, setupHints, type DoctorInput } from './doctor';

const agent = (over: Record<string, unknown>): AgentConfig => parseAgentsConfig({ agentes: [{ id: 'a', nombre: 'A', tipo: 'claude', ...over }] }).agentes[0]!;

const input = (over: Partial<DoctorInput> = {}): DoctorInput => ({
  nodeVersion: 'v22.5.0',
  files: { env: true, agents: true, seeds: true, opencode: false },
  agentsError: null,
  agents: [],
  portFree: true,
  port: 8040,
  uiBuilt: true,
  ...over,
});

describe('setupHints', () => {
  it.each([
    ['claude', /claude.*\/login|ANTHROPIC_API_KEY/s],
    ['codex', /npm install -g @openai\/codex.*codex login/s],
    ['qwen', /npm install -g @qwen-code\/qwen-code.*\/auth/s],
    ['opencode', /npm install -g opencode-ai/],
  ] as const)('%s trae el comando de instalación y de inicio de sesión', (tipo, pattern) => {
    const extra = tipo === 'opencode' ? { runner: { provider: 'deepseek' } } : {};
    expect(setupHints({ tipo, auth: {}, ...extra }).join('\n')).toMatch(pattern);
  });

  it('un proveedor local de OpenCode (Ollama) indica cómo levantarlo; uno remoto, cómo autenticarlo', () => {
    expect(setupHints({ tipo: 'opencode', auth: {}, runner: { provider: 'ollama', baseURL: 'http://localhost:11434/v1' } }).join('\n')).toMatch(/ollama serve.*ollama pull/s);
    expect(setupHints({ tipo: 'opencode', auth: {}, runner: { provider: 'deepseek' } }).join('\n')).toMatch(/opencode auth login/);
  });

  it('lo no confirmado contra el CLI real lo dice, en vez de afirmarlo', () => {
    expect(setupHints({ tipo: 'codex', auth: {} }).join('\n')).toMatch(/no confirmado/);
    expect(setupHints({ tipo: 'qwen', auth: {} }).join('\n')).toMatch(/varía según la versión/);
  });
});

describe('buildDoctorReport', () => {
  it('con todo en orden: ok, sin errores ni pistas', () => {
    const report = buildDoctorReport(input({ agents: [{ config: agent({}), probe: { saludable: true, version: '1.2.3' }, keyPresent: null }] }));
    expect(report).toMatchObject({ ok: true, errores: [], avisos: [] });
    expect(report.agentes[0]).toMatchObject({ listo: true, version: '1.2.3', pistas: [] });
  });

  it('un agente que no responde trae sus pasos de instalación; la clave faltante se nombra primero', () => {
    const cfg = agent({ id: 'ds', tipo: 'opencode', runner: { provider: 'deepseek' }, auth: { modo: 'api-key', envKey: 'DEEPSEEK_API_KEY' } });
    const [check] = buildDoctorReport(input({ agents: [{ config: cfg, probe: { saludable: false, detalle: 'spawn opencode ENOENT' }, keyPresent: false }] })).agentes;
    expect(check).toMatchObject({ listo: false, claveFaltante: 'DEEPSEEK_API_KEY', detalle: 'spawn opencode ENOENT' });
    expect(check!.pistas[0]).toContain('DEEPSEEK_API_KEY');
    expect(check!.pistas.join('\n')).toContain('opencode-ai');
  });

  it('un binario sano pero sin su clave NO está listo', () => {
    const cfg = agent({ auth: { modo: 'api-key', envKey: 'X_KEY' } });
    expect(buildDoctorReport(input({ agents: [{ config: cfg, probe: { saludable: true }, keyPresent: false }] })).agentes[0]!.listo).toBe(false);
  });

  it.each([
    [{ nodeVersion: 'v20.1.0' }, /Node 22/],
    [{ files: { env: true, agents: false, seeds: true, opencode: false } }, /Falta agents\.json/],
    [{ agentsError: 'id duplicado' }, /agents\.json inválido: id duplicado/],
  ])('%j es un ERROR', (over, pattern) => {
    const report = buildDoctorReport(input(over as Partial<DoctorInput>));
    expect(report.ok).toBe(false);
    expect(report.errores.join('\n')).toMatch(pattern);
  });

  it.each([
    [{ files: { env: false, agents: true, seeds: true, opencode: false } }, /No hay \.env/],
    [{ files: { env: true, agents: true, seeds: false, opencode: false } }, /No hay seeds\.json/],
    [{ portFree: false }, /puerto 8040 está ocupado/],
    [{ uiBuilt: false }, /UI no está compilada/],
  ])('%j es solo un AVISO (arranca igual)', (over, pattern) => {
    const report = buildDoctorReport(input(over as Partial<DoctorInput>));
    expect(report.ok).toBe(true);
    expect(report.avisos.join('\n')).toMatch(pattern);
  });

  it('sin ningún agente listo avisa, pero no impide arrancar', () => {
    const report = buildDoctorReport(input({ agents: [{ config: agent({}), probe: { saludable: false }, keyPresent: null }] }));
    expect(report.ok).toBe(true);
    expect(report.avisos.join('\n')).toMatch(/Ningún agente está listo/);
  });
});

describe('formatReport', () => {
  it('marca ✓/✗, muestra el detalle y las pistas, y cierra con el veredicto', () => {
    const text = formatReport(buildDoctorReport(input({ agents: [{ config: agent({ nombre: 'Claude Code' }), probe: { saludable: false, detalle: 'no responde' }, keyPresent: null }] })));
    expect(text).toContain('✗ Claude Code (a, claude)');
    expect(text).toContain('no responde');
    expect(text).toContain('→ Iniciá sesión UNA vez');
    expect(text).toMatch(/Listo para arrancar/);
    expect(formatReport(buildDoctorReport(input({ nodeVersion: 'v18.0.0' })))).toMatch(/Hay errores que corregir/);
  });
});

describe('runDoctor sobre una carpeta real', () => {
  const repoRoot = resolve(import.meta.dirname, '../../../..');

  it('con los ejemplos del repo: los 8 agentes se diagnostican sin romperse y traen pistas si faltan', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aisd-doctor-'));
    const { copyFileSync } = await import('node:fs');
    for (const [from, to] of [['agents.example.json', 'agents.json'], ['seeds.example.json', 'seeds.json']]) copyFileSync(join(repoRoot, from!), join(dir, to!));
    // PATH vacío: ningún binario se encuentra, el resultado es determinista aunque la máquina tenga CLIs instalados.
    const report = await runDoctor(dir, { PATH: '/nonexistent', HOME: dir, PORT: '58321' });
    expect(report.agentes.map((a) => a.id)).toEqual(['claude', 'codex', 'qwen', 'deepseek', 'gemini', 'grok', 'ollama']);
    expect(report.agentes.find((a) => a.id === 'deepseek')!.claveFaltante).toBe('DEEPSEEK_API_KEY');
    expect(report.agentes.find((a) => a.id === 'gemini')!.claveFaltante).toBe('GEMINI_API_KEY');
    expect(report.agentes.find((a) => a.id === 'grok')!.claveFaltante).toBe('XAI_API_KEY');
    expect(report.agentes.filter((a) => !a.listo).every((a) => a.pistas.length > 0)).toBe(true);
    expect(report.errores).toEqual([]); // los ejemplos son un agents.json válido
    // Los ejemplos con `baseURL` consultan su `/models` por la red (tope de 5 s cada uno): con la red lenta, 5 s no alcanzan.
  }, 20_000);

  it('sin agents.json es un error con el remedio; con uno roto, el motivo', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aisd-doctor-'));
    expect((await runDoctor(dir, { PATH: '/x', PORT: '58321' })).errores.join('\n')).toMatch(/pnpm configurar/);
    mkdirSync(join(dir, 'x'));
    writeFileSync(join(dir, 'agents.json'), '{ "agentes": [] }');
    expect((await runDoctor(dir, { PATH: '/x', PORT: '58321' })).errores.join('\n')).toMatch(/agents\.json inválido/);
  });
});
