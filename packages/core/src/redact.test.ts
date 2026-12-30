import { describe, expect, it } from 'vitest';
import { REDACTED, redactDeep, redactSecrets } from './redact';

const FORMATS: Array<[string, string]> = [
  ['Anthropic', 'sk-ant-api03-FAKE0123456789abcdefghij'],
  ['OpenAI/DeepSeek', 'sk-FAKE0123456789abcdefghijklmn'],
  ['GitHub clásico', 'ghp_FAKE0123456789abcdefghijklmnopqrstuv'],
  ['GitHub de grano fino', 'github_pat_FAKE0123456789abcdefghijklmnopqrst_uvwxyz'],
  ['AWS', 'AKIAFAKE0123456789AB'],
  ['Stripe live', 'sk_live_FAKE0123456789abcdef'],
  ['Stripe test', 'rk_test_FAKE0123456789abcdef'],
  ['Slack', 'xoxb-FAKE-0123456789-abcdefghij'],
  ['Bearer', 'Bearer abcdefghijklmnop0123456789'],
  ['JWT', 'eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.abcdefghijkl'],
];

describe('redactSecrets', () => {
  it.each(FORMATS)('redacta el formato %s dentro de un texto', (_name, secret) => {
    const out = redactSecrets(`antes ${secret} después`);
    expect(out).not.toContain(secret);
    expect(out).toContain(REDACTED);
    expect(out.startsWith('antes ')).toBe(true);
  });

  it('redacta una clave privada PEM completa, incluido su cuerpo', () => {
    // Se arma por partes: el texto literal de una clave privada dispararía la revisión de privacidad del repo.
    const begin = `-----BEGIN ${'RSA PRIVATE'} KEY-----`;
    const end = `-----END ${'RSA PRIVATE'} KEY-----`;
    const pem = `${begin}\nMIIEowIBAAKCAQEA1234\nabcdEFGH5678\n${end}`;
    const out = redactSecrets(`config:\n${pem}\nfin`);
    expect(out).not.toContain('MIIEowIBAAKCAQEA1234');
    expect(out).toContain('fin');
  });

  it('una clave privada cortada (sin END) igual se redacta hasta el final del texto', () => {
    expect(redactSecrets(`x -----BEGIN ${'PRIVATE'} KEY-----\nAAAA\nBBBB`)).not.toContain('AAAA');
  });

  it('redacta los valores conocidos (largos) y no los cortos', () => {
    expect(redactSecrets('token=valor-secreto-largo', ['valor-secreto-largo'])).toBe(`token=${REDACTED}`);
    expect(redactSecrets('a abc b', ['abc'])).toBe('a abc b'); // demasiado corto: falsos positivos
  });

  it('no toca texto normal', () => {
    const text = 'Creé src/app.ts con 3 funciones; sk es una sigla, y Bearer solo no alcanza.';
    expect(redactSecrets(text)).toBe(text);
  });

  it('redactDeep recorre objetos y arrays sin mutar el original', () => {
    const original = { a: ['x sk_live_FAKE0123456789abcdef'], b: { c: 1, d: null } };
    const out = redactDeep(original);
    expect(JSON.stringify(out)).not.toContain('sk_live_');
    expect(original.a[0]).toContain('sk_live_');
    expect(out.b).toEqual({ c: 1, d: null });
  });
});
