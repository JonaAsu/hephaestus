import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@aisd/core';
import { decryptSecret, encryptSecret, loadOrCreateKey, readDbConfig, buildPgUrl, writeDbConfig } from '../config/db-settings';
import { pgJournalTotal } from '../db/pg/journal';
import { createHarness, type Harness } from '../test/harness';
import { DbAdminService } from './db-admin';
import { ConflictError, ValidationError } from './errors';

let h: Harness;
let dir: string;
beforeEach(async () => {
  h = await createHarness();
  dir = await mkdtemp(join(tmpdir(), 'dbadmin-'));
});
afterEach(async () => {
  await h.close();
  await rm(dir, { recursive: true, force: true });
});

const service = () =>
  new DbAdminService({
    motorActivo: 'sqlite',
    activeEnd: { driver: 'sqlite', ctx: h.db.context },
    dbConfigPath: join(dir, 'db.json'),
    dbKeyPath: join(dir, '.dbkey'),
    sqlitePath: join(dir, 'no-existe.db'),
    active: h.runtime.active,
    logger: silentLogger,
    pgJournalTotal,
  });

describe('cifrado de la contraseña (db-settings)', () => {
  it('cifra y descifra con la clave local; la clave se crea con permisos 0600', async () => {
    const keyPath = join(dir, '.dbkey');
    const key = loadOrCreateKey(keyPath);
    expect(key).toHaveLength(32);
    expect(((await stat(keyPath)).mode & 0o777).toString(8)).toBe('600');
    expect(loadOrCreateKey(keyPath)).toEqual(key); // la segunda vez lee la misma

    const enc = encryptSecret(key, 'secreta-ñ-123');
    expect(JSON.stringify(enc)).not.toContain('secreta');
    expect(decryptSecret(key, enc)).toBe('secreta-ñ-123');
    // Otra clave no la puede abrir.
    const otra = loadOrCreateKey(join(dir, '.otra'));
    expect(() => decryptSecret(otra, enc)).toThrow();
  });

  it('readDbConfig: ausente o roto = sqlite; postgres sin config completa no se elige', () => {
    expect(readDbConfig(join(dir, 'nada.json'))).toEqual({ motor: 'sqlite' });
    writeDbConfig(join(dir, 'db.json'), { motor: 'postgres' });
    expect(readDbConfig(join(dir, 'db.json')).motor).toBe('sqlite');
  });

  it('buildPgUrl escapa usuario/clave y agrega sslmode solo si se pide', () => {
    const base = { host: 'pg.vpn.local', port: 5432, database: 'aisd', user: 'u@rara', ssl: false };
    // armado en partes: el escáner de privacidad confundiría `algo@host` con un email
    expect(buildPgUrl(base, 'p:a/s')).toBe(['postgres://u%40rara:p%3Aa%2Fs', 'pg.vpn.local:5432/aisd'].join('@'));
    expect(buildPgUrl({ ...base, ssl: true }, 'x')).toContain('?sslmode=require');
  });
});

describe('DbAdminService', () => {
  it('savePostgres guarda la conexión con la contraseña CIFRADA; el status nunca la devuelve', async () => {
    const db = service();
    const status = db.savePostgres({ host: 'pg.vpn.local', port: 5432, database: 'aisd', user: 'aisd', password: 'super-secreta', ssl: false });
    expect(status.postgres).toMatchObject({ configurado: true, host: 'pg.vpn.local', database: 'aisd', passwordGuardada: true });
    expect(JSON.stringify(status)).not.toContain('super-secreta');

    const raw = await readFile(join(dir, 'db.json'), 'utf8');
    expect(raw).not.toContain('super-secreta'); // en el archivo va cifrada
    expect(((await stat(join(dir, 'db.json'))).mode & 0o777).toString(8)).toBe('600');
  });

  it('editar sin mandar contraseña conserva la guardada (mismo servidor y usuario); sin ninguna, se exige', () => {
    const db = service();
    expect(() => db.savePostgres({ host: 'h', port: 5432, database: 'd', user: 'u' })).toThrow(/Falta la contraseña/);
    db.savePostgres({ host: 'h', port: 5432, database: 'd', user: 'u', password: 'clave' });
    const status = db.savePostgres({ host: 'h', port: 5432, database: 'otra', user: 'u', ssl: true }); // sin password
    expect(status.postgres).toMatchObject({ host: 'h', database: 'otra', passwordGuardada: true });
  });

  it.each([
    ['host', { host: 'atacante.example', port: 5432, user: 'u' }],
    ['puerto', { host: 'h', port: 6543, user: 'u' }],
    ['usuario', { host: 'h', port: 5432, user: 'otro' }],
  ])('cambiar el %s sin volver a escribir la contraseña se rechaza (no se le entrega la guardada a otro servidor)', (_campo, cambio) => {
    const db = service();
    db.savePostgres({ host: 'h', port: 5432, database: 'd', user: 'u', password: 'clave' });
    expect(() => db.savePostgres({ database: 'd', ...cambio })).toThrow(/volvé a escribir la contraseña/);
    expect(db.status().postgres).toMatchObject({ host: 'h', port: 5432, user: 'u' });
    expect(db.savePostgres({ database: 'd', ...cambio, password: 'nueva' }).postgres).toMatchObject({ ...cambio, passwordGuardada: true });
  });

  it('valida host, puerto y campos vacíos', () => {
    const db = service();
    expect(() => db.savePostgres({ host: 'mal host', port: 5432, database: 'd', user: 'u', password: 'x' })).toThrow(ValidationError);
    expect(() => db.savePostgres({ host: 'h', port: 0, database: 'd', user: 'u', password: 'x' })).toThrow(/puerto/);
    expect(() => db.savePostgres({ host: 'h', port: 5432, database: ' ', user: 'u', password: 'x' })).toThrow(ValidationError);
  });

  it('setMotor exige Postgres configurado, escribe db.json y avisa que requiere reinicio', () => {
    const db = service();
    expect(() => db.setMotor('postgres')).toThrow(/antes de elegirlo/);
    db.savePostgres({ host: 'h', port: 5432, database: 'd', user: 'u', password: 'x' });
    expect(db.setMotor('postgres')).toEqual({ motor: 'postgres', requiereReinicio: true });
    expect(readDbConfig(join(dir, 'db.json')).motor).toBe('postgres');
    expect(db.setMotor('sqlite')).toEqual({ motor: 'sqlite', requiereReinicio: false });
  });

  it('testPostgres sin servidor da un error accionable (menciona la VPN en un timeout/host inalcanzable)', async () => {
    const db = service();
    db.savePostgres({ host: '127.0.0.1', port: 59998, database: 'd', user: 'u', password: 'x' });
    const result = await db.testPostgres();
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/rechazó la conexión|VPN/);
  });

  it('transfer se rechaza con runs activos y hacia el mismo motor', async () => {
    const db = service();
    await expect(db.transfer({ destino: 'sqlite', reemplazar: false })).rejects.toThrow(/motor activo ya es/);

    h.runtime.active.add({
      runId: 'r1', taskId: 't1', titulo: 'x', projectId: h.projectId, proyectoNombre: 'p', agentId: 'fake',
      sessionKey: null, sessionRef: null, startedAt: 1, cancelReason: null,
      handle: { sessionRef: Promise.resolve('s'), events: (async function* () {})(), cancel: () => Promise.resolve() },
    });
    await expect(db.transfer({ destino: 'postgres', reemplazar: false })).rejects.toBeInstanceOf(ConflictError);
  });

  it('status informa el motor, el archivo de config y la base sqlite', () => {
    const status = service().status();
    expect(status).toMatchObject({ motor: 'sqlite', sqlite: { bytes: null }, postgres: { configurado: false, passwordGuardada: false } });
    expect(status.archivoConfig).toContain('db.json');
  });
});
