import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHarness, type Harness } from '../test/harness';
import { buildApp } from './app';
import { UI_CSP } from './static-ui';

const PORT = 8040;
const HOST = { host: `127.0.0.1:${PORT}` };

let h: Harness;
let app: FastifyInstance;
let dist: string;

beforeEach(async () => {
  dist = mkdtempSync(join(tmpdir(), 'aisd-dist-'));
  mkdirSync(join(dist, 'assets'));
  writeFileSync(join(dist, 'index.html'), '<!doctype html><title>app</title><script src="/assets/app-abc123.js"></script>');
  writeFileSync(join(dist, 'assets', 'app-abc123.js'), 'console.log("app")');
  writeFileSync(join(dist, '.env'), 'SECRETO=1'); // un dotfile dentro de dist no debe servirse
  writeFileSync(join(tmpdir(), 'aisd-fuera-de-dist.txt'), 'FUERA');
  h = await createHarness();
  app = await buildApp(h.appDeps(PORT, { webDist: dist }));
});
afterEach(async () => {
  await app.close();
  await h.close();
});

const get = (url: string, headers: Record<string, string> = HOST) => app.inject({ method: 'GET', url, headers });

describe('UI compilada servida por el propio servidor', () => {
  it('sirve index.html en / con una CSP estricta y sin caché', async () => {
    const res = await get('/');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<title>app</title>');
    expect(res.headers['content-security-policy']).toBe(UI_CSP);
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('los assets con hash son inmutables y tienen su tipo de contenido', async () => {
    const res = await get('/assets/app-abc123.js');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('una ruta de la app (recarga en /tablero) recibe la app, pero un archivo inexistente o una ruta de API desconocida dan 404 JSON', async () => {
    expect((await get('/tablero')).body).toContain('<title>app</title>');
    expect((await get('/ejecuciones?run=abc')).statusCode).toBe(200);
    const missing = await get('/assets/no-existe.js');
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: 'not_found' });
    expect((await get('/api/v1/no-existe')).statusCode).toBe(404);
    expect((await get('/api/v1/no-existe')).headers['content-type']).toContain('application/json');
  });

  it.each(['/../aisd-fuera-de-dist.txt', '/%2e%2e/aisd-fuera-de-dist.txt', '/assets/../../aisd-fuera-de-dist.txt', '/..%2faisd-fuera-de-dist.txt', '/%2e%2e%2faisd-fuera-de-dist.txt'])('no permite salir de la carpeta: %s', async (url) => {
    const res = await get(url);
    expect(res.body).not.toContain('FUERA');
  });

  it('no sirve archivos ocultos', async () => {
    const res = await get('/.env');
    expect(res.body).not.toContain('SECRETO');
  });

  it('la guarda de Host/Origin sigue aplicando a la UI (DNS rebinding)', async () => {
    expect((await get('/', { host: 'atacante.example:8040' })).statusCode).toBe(403);
    expect((await get('/tablero', { host: 'atacante.example:8040' })).statusCode).toBe(403);
  });

  it('TODA respuesta —UI y API— prohíbe ser enmarcada y fija el tipo de contenido', async () => {
    for (const url of ['/', '/assets/app-abc123.js', '/api/v1/health', '/api/v1/no-existe', '/tablero']) {
      const res = await get(url);
      expect(res.headers['x-frame-options'], url).toBe('DENY');
      expect(res.headers['x-content-type-options'], url).toBe('nosniff');
      expect(res.headers['content-security-policy'], url).toContain("frame-ancestors 'none'");
      expect(res.headers['referrer-policy'], url).toBe('no-referrer');
    }
  });

  it('la CSP no permite scripts ajenos ni enmarcado', () => {
    expect(UI_CSP).toContain("script-src 'self'");
    expect(UI_CSP).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(UI_CSP).not.toMatch(/script-src[^;]*unsafe-eval/);
    expect(UI_CSP).toContain("frame-ancestors 'none'");
    expect(UI_CSP).toContain("connect-src 'self'");
  });

  it('sin carpeta compilada el servidor sigue siendo solo API', async () => {
    const api = await buildApp(h.appDeps(PORT, { webDist: join(tmpdir(), 'no-existe-jamas') }));
    expect((await api.inject({ method: 'GET', url: '/', headers: HOST })).statusCode).toBe(404);
    expect((await api.inject({ method: 'GET', url: '/api/v1/health', headers: HOST })).statusCode).toBe(200);
    await api.close();
  });
});
