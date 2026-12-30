import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createHarness, type Harness } from '../test/harness';
import { AccessControl, inNetworks, isLoopback, loadOrCreateAccessToken, parseCidrs, writeAccessToken } from './access';
import { buildApp } from './app';

// Direcciones de la franja 100.64.0.0/10 (la de las VPN tipo WireGuard/Tailscale) y de documentación (RFC 5737).
const VPN = '100.64.0.0/24';
const PEER = '100.64.0.7';
const STRANGER = '198.51.100.20';
const TOKEN = 'a'.repeat(64);

describe('redes y loopback', () => {
  it('reconoce loopback en IPv4, IPv6 y mapeado', () => {
    for (const ip of ['127.0.0.1', '127.9.9.9', '::1', '::ffff:127.0.0.1']) expect(isLoopback(ip)).toBe(true);
    for (const ip of [PEER, '::ffff:100.64.0.7', '0.0.0.0', undefined]) expect(isLoopback(ip)).toBe(false);
  });

  it('una IP cae o no en la subred, también mapeada a IPv6', () => {
    const nets = parseCidrs(`${VPN}, 192.0.2.9/32`);
    expect(inNetworks(PEER, nets)).toBe(true);
    expect(inNetworks(`::ffff:${PEER}`, nets)).toBe(true);
    expect(inNetworks('192.0.2.9', nets)).toBe(true);
    expect(inNetworks('100.64.1.7', nets)).toBe(false);
    expect(inNetworks(STRANGER, nets)).toBe(false);
  });

  it.each(['100.64.0.0', '100.64.0.0/33', '100.64.0.0/4', '999.1.1.1/24', 'fd00::/8', 'todo'])('rechaza la subred inválida %s', (raw) => {
    expect(() => parseCidrs(raw)).toThrow(/REMOTE_ACCESS inválido/);
  });
});

describe('token de acceso en disco', () => {
  it('se crea con 256 bits, permisos 0600, y se reutiliza', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'aisd-acceso-')), 'data', '.access-token');
    const token = loadOrCreateAccessToken(path);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(loadOrCreateAccessToken(path)).toBe(token);
    expect(writeAccessToken(path)).not.toBe(token);
  });

  it('un archivo corrupto no se usa en silencio', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'aisd-acceso-')), '.access-token');
    writeFileSync(path, 'corto\n');
    expect(() => loadOrCreateAccessToken(path)).toThrow(/corrupto/);
    expect(readFileSync(path, 'utf8')).toBe('corto\n');
  });
});

describe('AccessControl', () => {
  const req = (over: Partial<Parameters<AccessControl['check']>[0]> = {}) => ({ method: 'GET', route: '/api/v1/projects', remoteAddress: PEER, authorization: undefined, cookie: undefined, ...over });

  it('bloquea una IP tras 10 intentos fallidos, y la ventana vence', () => {
    let now = 1_000_000;
    const access = new AccessControl(parseCidrs(VPN), TOKEN, () => now);
    for (let i = 0; i < 10; i++) expect(access.check(req({ authorization: 'Bearer malo' }))).toMatchObject({ status: 401 });
    // Bloqueada: ni siquiera el token correcto pasa mientras dure la ventana.
    expect(access.check(req({ authorization: `Bearer ${TOKEN}` }))).toMatchObject({ status: 429 });
    now += 15 * 60 * 1000 + 1;
    expect(access.check(req({ authorization: `Bearer ${TOKEN}` }))).toEqual({ allowed: true });
  });

  it('pedir sin credenciales no cuenta como intento fallido (la UI pregunta primero)', () => {
    const access = new AccessControl(parseCidrs(VPN), TOKEN);
    for (let i = 0; i < 20; i++) access.check(req());
    expect(access.check(req({ authorization: `Bearer ${TOKEN}` }))).toEqual({ allowed: true });
  });
});

describe('acceso remoto en el servidor', () => {
  const PORT = 8040;
  const LOCAL = { host: `127.0.0.1:${PORT}` };
  const REMOTE_HOST = { host: `100.64.0.1:${PORT}` };
  let h: Harness;
  let app: FastifyInstance;

  beforeEach(async () => {
    h = await createHarness();
    app = await buildApp(h.appDeps(PORT, { extraHosts: [`100.64.0.1:${PORT}`], access: new AccessControl(parseCidrs(VPN), TOKEN) }));
  });
  afterEach(async () => {
    await app.close();
    await h.close();
  });

  const inject = (url: string, remoteAddress: string, headers: Record<string, string>, method: 'GET' | 'POST' | 'DELETE' = 'GET', payload?: object) =>
    app.inject({ method, url, remoteAddress, headers, ...(payload === undefined ? {} : { payload }) });

  it('desde esta máquina todo sigue igual, sin token', async () => {
    expect((await inject('/api/v1/projects', '127.0.0.1', LOCAL)).statusCode).toBe(200);
    expect((await inject('/api/v1/acceso', '127.0.0.1', LOCAL)).json()).toEqual({ requerido: false, autenticado: true });
  });

  it('desde una red no declarada: 403, aunque traiga el token', async () => {
    const r = await inject('/api/v1/projects', STRANGER, { ...REMOTE_HOST, authorization: `Bearer ${TOKEN}` });
    expect(r.statusCode).toBe(403);
    expect(r.body).not.toContain('100.64');
  });

  it('desde la VPN sin token: 401 en la API, el MCP y el WebSocket; el acceso responde', async () => {
    expect((await inject('/mcp', PEER, REMOTE_HOST, 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).statusCode).toBe(401);
    for (const url of ['/api/v1/projects', '/api/v1/health', '/mcp', '/%6dcp', '/ws/runs/x']) expect((await inject(url, PEER, REMOTE_HOST)).statusCode).toBe(401);
    expect((await inject('/api/v1/acceso', PEER, REMOTE_HOST)).json()).toEqual({ requerido: true, autenticado: false });
  });

  it('codificar la ruta con % no saltea el token (se decide con la ruta que resolvió Fastify)', async () => {
    for (const url of ['/%61pi/v1/projects', '/%61pi/v1/settings', '/%77s/runs/x', '/%6dcp', '/api/v1/%61cceso/../projects']) {
      expect((await inject(url, PEER, REMOTE_HOST)).statusCode, url).not.toBe(200);
    }
    expect((await inject('/%61pi/v1/projects', PEER, REMOTE_HOST)).statusCode).toBe(401);
  });

  it('desde la VPN con Bearer correcto pasa; con uno incorrecto no', async () => {
    expect((await inject('/api/v1/projects', PEER, { ...REMOTE_HOST, authorization: `Bearer ${TOKEN}` })).statusCode).toBe(200);
    expect((await inject('/api/v1/projects', PEER, { ...REMOTE_HOST, authorization: `Bearer ${'b'.repeat(64)}` })).statusCode).toBe(401);
  });

  it('POST /acceso con el token deja una cookie HttpOnly SameSite=Strict que abre la API', async () => {
    const bad = await inject('/api/v1/acceso', PEER, REMOTE_HOST, 'POST', { token: 'incorrecto' });
    expect(bad.statusCode).toBe(401);
    expect(bad.headers['set-cookie']).toBeUndefined();

    const ok = await inject('/api/v1/acceso', PEER, { ...REMOTE_HOST, origin: `http://100.64.0.1:${PORT}` }, 'POST', { token: TOKEN });
    expect(ok.statusCode).toBe(204);
    const cookie = String(ok.headers['set-cookie']);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    const pair = cookie.split(';')[0] ?? '';
    expect((await inject('/api/v1/projects', PEER, { ...REMOTE_HOST, cookie: pair })).statusCode).toBe(200);
    expect((await inject('/api/v1/acceso', PEER, { ...REMOTE_HOST, cookie: pair })).json()).toEqual({ requerido: true, autenticado: true });

    const out = await inject('/api/v1/acceso', PEER, REMOTE_HOST, 'DELETE');
    expect(String(out.headers['set-cookie'])).toMatch(/Max-Age=0/);
  });

  it('el Host de la VPN tiene que estar declarado (la guarda anti DNS-rebinding sigue firme)', async () => {
    expect((await inject('/api/v1/projects', PEER, { host: 'otra.cosa:8040', authorization: `Bearer ${TOKEN}` })).statusCode).toBe(403);
  });

  it('un POST desde la VPN con Origin ajeno se rechaza aunque traiga cookie válida (CSRF)', async () => {
    const r = await inject('/api/v1/dispatch', PEER, { ...REMOTE_HOST, origin: 'https://evil.example', cookie: `aisd_acceso=${TOKEN}` }, 'POST', { projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' });
    expect(r.statusCode).toBe(403);
    expect(h.adapter.requests).toHaveLength(0);
  });
});

describe('acceso remoto apagado', () => {
  it('POST /acceso explica que no hace falta', async () => {
    const h = await createHarness();
    const app = await buildApp(h.appDeps(8040));
    const r = await app.inject({ method: 'POST', url: '/api/v1/acceso', headers: { host: '127.0.0.1:8040' }, payload: { token: 'x' } });
    expect(r.statusCode).toBe(400);
    expect(r.json()).toMatchObject({ message: expect.stringContaining('apagado') });
    await app.close();
    await h.close();
  });
});
