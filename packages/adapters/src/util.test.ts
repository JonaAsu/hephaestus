import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { assertRequestFlagsSafe, probeCliVersion, probeOptions } from './util';

describe('probeOptions (chequeos de los CLIs)', () => {
  afterEach(() => {
    delete process.env['AISD_SECRETO_DE_PRUEBA'];
  });

  it('no hereda el entorno del dashboard: solo la lista blanca', () => {
    process.env['AISD_SECRETO_DE_PRUEBA'] = 'no-debe-pasar';
    const { env } = probeOptions(1_000);
    expect(env['AISD_SECRETO_DE_PRUEBA']).toBeUndefined();
    expect(env['PATH']).toBe(process.env['PATH']);
  });

  it('corre en la carpeta temporal salvo que se pida lo contrario', () => {
    expect(probeOptions(1_000).cwd).toBe(tmpdir());
    expect(probeOptions(1_000, { neutralCwd: false }).cwd).toBeUndefined();
  });
});

describe('probeCliVersion / assertRequestFlagsSafe', () => {
  it('un binario inexistente no está saludable y el detalle lo nombra', async () => {
    const result = await probeCliVersion('/no/existe/cli');
    expect(result.saludable).toBe(false);
    expect(result.detalle).toMatch(/^No se pudo ejecutar "\/no\/existe\/cli": /);
  });

  it('rechaza modelo, sesión o esfuerzo que empiecen con "-"; lo ausente no se valida', () => {
    const base = { cwd: '/p', prompt: 'x', modelo: 'm', timeoutMs: 1, autoApprove: [], env: {} };
    expect(() => assertRequestFlagsSafe(base)).not.toThrow();
    expect(() => assertRequestFlagsSafe({ ...base, modelo: '-x' })).toThrow(/El modelo/);
    expect(() => assertRequestFlagsSafe({ ...base, sessionRef: '--rm' })).toThrow(/La sesión/);
    expect(() => assertRequestFlagsSafe({ ...base, esfuerzo: '-e' })).toThrow(/El esfuerzo/);
  });
});
