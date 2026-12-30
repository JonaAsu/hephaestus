import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { isPortFree, parsePort } from './port';

describe('parsePort', () => {
  it('usa el valor por defecto cuando no hay PORT', () => {
    expect(parsePort(undefined)).toBe(8040);
    expect(parsePort('')).toBe(8040);
  });

  it('acepta un puerto válido', () => {
    expect(parsePort('8123')).toBe(8123);
  });

  it.each(['abc', '0', '70000', '80.5', '-1'])('rechaza "%s"', (raw) => {
    expect(() => parsePort(raw)).toThrow(/PORT inválido/);
  });
});

describe('isPortFree', () => {
  it('detecta un puerto ocupado y luego libre', async () => {
    const holder = createServer();
    await new Promise<void>((resolve) => holder.listen(0, '127.0.0.1', resolve));
    const address = holder.address();
    if (address === null || typeof address === 'string') throw new Error('sin puerto asignado');

    expect(await isPortFree(address.port)).toBe(false);

    await new Promise<void>((resolve) => holder.close(() => resolve()));
    expect(await isPortFree(address.port)).toBe(true);
  });
});
