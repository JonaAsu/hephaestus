import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret } from './db-settings';

describe('cifrado AES-256-GCM', () => {
  const key = randomBytes(32);

  it('ida y vuelta', () => {
    expect(decryptSecret(key, encryptSecret(key, 'contraseña-de-prueba'))).toBe('contraseña-de-prueba');
  });

  it('rechaza un tag truncado (sin largo fijo, GCM lo aceptaría con una autenticación más débil)', () => {
    const value = encryptSecret(key, 'contraseña-de-prueba');
    const truncated = { ...value, tag: Buffer.from(value.tag, 'base64').subarray(0, 4).toString('base64') };
    expect(() => decryptSecret(key, truncated)).toThrow(/Tag de autenticación inválido/);
  });

  it('rechaza datos alterados', () => {
    const value = encryptSecret(key, 'contraseña-de-prueba');
    const data = Buffer.from(value.data, 'base64');
    data[0] = (data[0] ?? 0) ^ 1;
    expect(() => decryptSecret(key, { ...value, data: data.toString('base64') })).toThrow();
  });
});
