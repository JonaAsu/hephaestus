import type { RunEvent } from '@aisd/core';
import { describe, expect, it } from 'vitest';
import { ClaudeAdapter, ClaudeSdkMissingError, classifySdkLoadError, SDK_PACKAGE } from './claude-adapter';

const notFound = Object.assign(new Error(`Cannot find package '${SDK_PACKAGE}' imported from /x`), { code: 'ERR_MODULE_NOT_FOUND' });

describe('SDK de Claude Code no instalado', () => {
  it('«no está instalado» se distingue de otros fallos de carga', () => {
    expect(classifySdkLoadError(notFound)).toBeInstanceOf(ClaudeSdkMissingError);
    const otro = Object.assign(new Error("Cannot find package 'otra-cosa'"), { code: 'ERR_MODULE_NOT_FOUND' });
    expect(classifySdkLoadError(otro)).toBe(otro);
    const roto = new Error('se rompió por otra cosa');
    expect(classifySdkLoadError(roto)).toBe(roto);
  });

  it('el adaptador se crea igual y el probe explica cómo instalarlo, sin romper nada', async () => {
    const adapter = new ClaudeAdapter({ loadSdk: () => Promise.reject(new ClaudeSdkMissingError()) });
    const probe = await adapter.probe();
    expect(probe.saludable).toBe(false);
    expect(probe.detalle).toContain(`pnpm add -w ${SDK_PACKAGE}`);
    await expect(adapter.listSessions()).rejects.toBeInstanceOf(ClaudeSdkMissingError);
  });

  it('un run sin SDK termina con el aviso en vez de colgarse', async () => {
    const adapter = new ClaudeAdapter({ loadSdk: () => Promise.reject(new ClaudeSdkMissingError()) });
    const events: RunEvent[] = [];
    for await (const e of adapter.dispatch({ cwd: '/proyecto', prompt: 'hacé algo', modelo: 'haiku', timeoutMs: 5_000, autoApprove: [], env: { PATH: '/usr/bin' } }).events) events.push(e);
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: expect.stringContaining(SDK_PACKAGE) });
  });

  it('con las funciones inyectadas (tests) no se toca el SDK', async () => {
    const adapter = new ClaudeAdapter({ deps: { listSessions: async () => [] }, loadSdk: () => Promise.reject(new Error('no debería cargarse')) });
    await expect(adapter.listSessions()).resolves.toEqual([]);
  });
});
