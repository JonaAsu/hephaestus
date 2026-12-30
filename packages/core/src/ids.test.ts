import { describe, expect, it } from 'vitest';
import { uuidv7 } from './ids';

describe('uuidv7', () => {
  it('tiene formato UUID con versión 7 y variante RFC', () => {
    const id = uuidv7();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('embebe el timestamp en los primeros 48 bits', () => {
    const now = 1_789_000_000_000; // > 2^32: verifica que no se trunque a 32 bits
    const id = uuidv7(now);
    const hex = id.replace(/-/g, '').slice(0, 12);
    expect(parseInt(hex, 16)).toBe(now);
  });

  it('ordena lexicográficamente por tiempo', () => {
    const a = uuidv7(1_789_000_000_000);
    const b = uuidv7(1_789_000_000_001);
    expect(a < b).toBe(true);
  });

  it('no repite ids dentro del mismo milisegundo', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => uuidv7(1_789_000_000_000)));
    expect(ids.size).toBe(1000);
  });
});
