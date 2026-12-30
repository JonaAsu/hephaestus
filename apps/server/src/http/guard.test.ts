import { describe, expect, it } from 'vitest';
import { allowedHosts, checkRequest } from './guard';

const options = { port: 8040 };

describe('checkRequest', () => {
  it.each(['127.0.0.1:8040', 'localhost:8040', '[::1]:8040', 'LOCALHOST:8040'])('acepta el host local %s', (host) => {
    expect(checkRequest({ method: 'GET', host, origin: undefined }, options).allowed).toBe(true);
  });

  it('rechaza un host que no es local (DNS rebinding: evil.com resolviendo a 127.0.0.1)', () => {
    const verdict = checkRequest({ method: 'GET', host: 'evil.com:8040', origin: undefined }, options);
    expect(verdict).toMatchObject({ allowed: false, reason: expect.stringContaining('Host no permitido') });
  });

  it('rechaza un host sin puerto o con otro puerto', () => {
    expect(checkRequest({ method: 'GET', host: '127.0.0.1', origin: undefined }, options).allowed).toBe(false);
    expect(checkRequest({ method: 'GET', host: '127.0.0.1:9999', origin: undefined }, options).allowed).toBe(false);
  });

  it('rechaza la ausencia de Host', () => {
    expect(checkRequest({ method: 'GET', host: undefined, origin: undefined }, options).allowed).toBe(false);
  });

  it('rechaza un Origin ajeno aunque el Host sea válido (CSRF desde otra página)', () => {
    const verdict = checkRequest({ method: 'POST', host: '127.0.0.1:8040', origin: 'https://evil.com' }, options);
    expect(verdict).toMatchObject({ allowed: false, reason: expect.stringContaining('Origin no permitido') });
  });

  it('acepta el origen propio y los orígenes extra configurados', () => {
    expect(checkRequest({ method: 'POST', host: '127.0.0.1:8040', origin: 'http://localhost:8040' }, options).allowed).toBe(true);
    const dev = { port: 8040, extraOrigins: ['http://localhost:5173'] };
    expect(checkRequest({ method: 'POST', host: '127.0.0.1:8040', origin: 'http://localhost:5173' }, dev).allowed).toBe(true);
    expect(checkRequest({ method: 'POST', host: '127.0.0.1:8040', origin: 'http://localhost:5173' }, options).allowed).toBe(false);
  });

  it('permite clientes sin Origin (curl, scripts locales)', () => {
    expect(checkRequest({ method: 'POST', host: '127.0.0.1:8040', origin: undefined }, options).allowed).toBe(true);
  });

  it('allowedHosts depende del puerto', () => {
    expect(allowedHosts(1234)).toEqual(['127.0.0.1:1234', 'localhost:1234', '[::1]:1234']);
  });
});
