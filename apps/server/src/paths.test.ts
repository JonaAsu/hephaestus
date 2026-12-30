import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { appDir, homeDir, pgMigrationsDir, sqliteMigrationsDir } from './paths';

const repo = resolve(import.meta.dirname, '../../..');

describe('paths', () => {
  afterEach(() => {
    delete process.env['AISD_APP_DIR'];
    delete process.env['AISD_HOME'];
  });

  it('en el repo, app y datos comparten la raíz y las migraciones son las del código', () => {
    expect(appDir()).toBe(repo);
    expect(homeDir()).toBe(repo);
    expect(sqliteMigrationsDir()).toBe(join(repo, 'apps/server/drizzle'));
    expect(pgMigrationsDir()).toBe(join(repo, 'apps/server/drizzle-pg'));
  });

  it('en una versión compilada, la app y los datos se separan', () => {
    process.env['AISD_APP_DIR'] = '/opt/tablero-1.6.0';
    process.env['AISD_HOME'] = '/datos/tablero';
    expect(appDir()).toBe('/opt/tablero-1.6.0');
    expect(homeDir()).toBe('/datos/tablero');
    expect(sqliteMigrationsDir()).toBe('/opt/tablero-1.6.0/migrations/sqlite');
    expect(pgMigrationsDir()).toBe('/opt/tablero-1.6.0/migrations/pg');
  });

  it('sin AISD_HOME, los datos van junto a la app; vacío cuenta como no definido', () => {
    process.env['AISD_APP_DIR'] = '/opt/tablero';
    process.env['AISD_HOME'] = '';
    expect(homeDir()).toBe('/opt/tablero');
  });
});
