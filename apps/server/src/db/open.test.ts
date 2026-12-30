import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UnsupportedDriverError, openDatabase } from './open';

const REAL_MIGRATIONS = resolve(import.meta.dirname, '../../drizzle');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aisd-open-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('openDatabase', () => {
  it('rechaza drivers no implementados con un mensaje claro', () => {
    expect(() => openDatabase({ driver: 'postgres', url: 'postgres://x' })).toThrow(UnsupportedDriverError);
    expect(() => openDatabase({ driver: 'postgres', url: 'postgres://x' })).toThrow(/diseñado para portar/);
  });

  it('crea el archivo (y las carpetas), migra y registra schemaVersion, sin backup en una base nueva', async () => {
    const url = join(dir, 'nested', 'dashboard.db');
    const db = openDatabase({ driver: 'sqlite', url });
    try {
      expect(existsSync(url)).toBe(true);
      expect(db.migration.applied).toBe(db.migration.total);
      expect(db.migration.backupPath).toBeNull();
      expect(await db.uow.repos.settings.get('schemaVersion')).toBe(String(db.migration.total));
    } finally {
      db.close();
    }
  });

  it('reabrir una base ya migrada no aplica nada ni hace backup', () => {
    const url = join(dir, 'dashboard.db');
    openDatabase({ driver: 'sqlite', url }).close();
    const again = openDatabase({ driver: 'sqlite', url });
    try {
      expect(again.migration.applied).toBe(0);
      expect(again.migration.backupPath).toBeNull();
    } finally {
      again.close();
    }
  });

  it('usa WAL y activa las claves foráneas en bases de archivo', () => {
    const url = join(dir, 'dashboard.db');
    const db = openDatabase({ driver: 'sqlite', url });
    try {
      expect(db.context.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
      expect(db.context.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
    } finally {
      db.close();
    }
  });

  it('exige que run_events no repita (run, seq) a nivel de base', async () => {
    const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
    try {
      const { uow, context } = db;
      const domain = await uow.repos.domains.create({ nombre: 'D', color: '#000000' });
      const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'p' });
      const task = await uow.repos.tasks.create({ projectId: project.id, titulo: 't', descripcion: '' });
      const run = await uow.repos.runs.create({ taskId: task.id, agentId: 'a', cwd: '/', modelo: 'm', claveSerializacion: 'k' });
      await uow.repos.runEvents.append(run.id, [{ tipo: 'texto', payload: 1 }]);
      const insertDuplicate = () =>
        context.sqlite
          .prepare('INSERT INTO run_events (id, run_id, seq, ts, tipo, payload) VALUES (?, ?, 1, 0, ?, NULL)')
          .run('otro-id', run.id, 'texto');
      expect(insertDuplicate).toThrow(/UNIQUE/);
    } finally {
      db.close();
    }
  });

  it('exige a nivel de base un único binding activo por (agente, proyecto)', async () => {
    const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
    try {
      const { uow, context } = db;
      const domain = await uow.repos.domains.create({ nombre: 'D', color: '#000000' });
      const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'p' });
      await uow.repos.bindings.bind({ agentId: 'claude', projectId: project.id, sessionRef: 's1', cwd: '/' });
      // Saltándose el repo: la propia base debe impedir el segundo activo.
      const insertSecondActive = () =>
        context.sqlite
          .prepare(
            'INSERT INTO session_bindings (id, agent_id, project_id, session_ref, cwd, activo, updated_at) VALUES (?, ?, ?, ?, ?, 1, 0)',
          )
          .run('x', 'claude', project.id, 's2', '/');
      expect(insertSecondActive).toThrow(/UNIQUE/);
    } finally {
      db.close();
    }
  });
});

describe('migraciones: upgrade con backup', () => {
  type Journal = { entries: Array<{ idx: number; version: string; when: number; tag: string; breakpoints: boolean }> };

  /** Copia las migraciones reales y permite simular una instalación "vieja" recortando el journal. */
  function makeMigrationsFolder() {
    const folder = join(dir, 'migrations');
    cpSync(REAL_MIGRATIONS, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const full = JSON.parse(readFileSync(journalPath, 'utf8')) as Journal;
    const writeJournal = (entries: Journal['entries']) => writeFileSync(journalPath, JSON.stringify({ ...full, entries }, null, 2));
    return {
      folder,
      total: full.entries.length,
      /** El journal queda con solo las primeras `count` migraciones: como una instalación de esa versión. */
      installOnlyFirst: (count: number) => writeJournal(full.entries.slice(0, count)),
      restoreFull: () => writeJournal(full.entries),
      /** Agrega una migración sintética para probar saltos de más de una versión. */
      addSynthetic(tag: string, sql: string) {
        writeFileSync(join(folder, `${tag}.sql`), sql);
        const last = full.entries.at(-1)!;
        const entry = { idx: full.entries.length, version: last.version, when: last.when + 60_000, tag, breakpoints: true };
        writeJournal([...full.entries, entry]);
      },
    };
  }

  it('actualizar desde la versión anterior aplica la migración REAL, con backup consistente previo', async () => {
    const m = makeMigrationsFolder();
    expect(m.total).toBeGreaterThanOrEqual(2); // hay al menos una migración posterior a la inicial
    const url = join(dir, 'dashboard.db');

    // Instalación en la versión N-1 con datos del usuario.
    m.installOnlyFirst(m.total - 1);
    const old = openDatabase({ driver: 'sqlite', url, migrationsFolder: m.folder });
    expect(old.migration).toMatchObject({ total: m.total - 1, backupPath: null });
    await old.uow.repos.domains.create({ nombre: 'DatosDelUsuario', color: '#123456' });
    old.close();

    // Actualización a la versión N.
    m.restoreFull();
    const upgraded = openDatabase({ driver: 'sqlite', url, migrationsFolder: m.folder });
    try {
      expect(upgraded.migration).toMatchObject({ total: m.total, applied: 1, backupPath: `${url}.bak` });
      expect(await upgraded.uow.repos.settings.get('schemaVersion')).toBe(String(m.total));
      expect(await upgraded.uow.repos.domains.findByNombre('DatosDelUsuario')).not.toBeNull();
    } finally {
      upgraded.close();
    }

    // El backup es la base ANTERIOR a migrar: tiene los datos y todavía figura en la versión vieja.
    const backup = new Database(`${url}.bak`, { readonly: true });
    try {
      expect(backup.prepare('SELECT nombre FROM domains').all()).toEqual([{ nombre: 'DatosDelUsuario' }]);
      expect(backup.prepare("SELECT value FROM settings WHERE key = 'schemaVersion'").get()).toEqual({ value: String(m.total - 1) });
    } finally {
      backup.close();
    }
  });

  it('las tareas existentes sobreviven a la migración que agrega componentIds, con valor por defecto', async () => {
    const m = makeMigrationsFolder();
    const url = join(dir, 'dashboard.db');
    m.installOnlyFirst(1); // esquema inicial: tasks todavía no tiene component_ids
    const old = openDatabase({ driver: 'sqlite', url, migrationsFolder: m.folder });
    old.context.sqlite.exec("INSERT INTO domains (id, nombre, color, orden) VALUES ('d', 'D', '#000000', 0)");
    old.context.sqlite.exec("INSERT INTO projects (id, domain_id, nombre, created_at) VALUES ('p', 'd', 'p', 1)");
    old.context.sqlite.exec("INSERT INTO tasks (id, project_id, titulo, descripcion, estado, orden, created_at, updated_at) VALUES ('t', 'p', 'vieja', '', 'lista', 0, 1, 1)");
    old.close();

    m.restoreFull();
    const upgraded = openDatabase({ driver: 'sqlite', url, migrationsFolder: m.folder });
    try {
      const task = await upgraded.uow.repos.tasks.get('t');
      expect(task).toMatchObject({ titulo: 'vieja', estado: 'lista', componentIds: [] });
    } finally {
      upgraded.close();
    }
  });

  it('un salto de varias versiones aplica todas en orden con un único backup', () => {
    const m = makeMigrationsFolder();
    const url = join(dir, 'dashboard.db');
    m.installOnlyFirst(1);
    openDatabase({ driver: 'sqlite', url, migrationsFolder: m.folder }).close();

    m.addSynthetic('9999_sintetica', 'CREATE TABLE `extra_table` (`id` text PRIMARY KEY NOT NULL);\n');
    const db = openDatabase({ driver: 'sqlite', url, migrationsFolder: m.folder });
    try {
      expect(db.migration.applied).toBe(m.total); // las reales pendientes + la sintética
      expect(existsSync(`${url}.bak`)).toBe(true);
      expect(db.context.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'extra_table'").get()).toBeDefined();
    } finally {
      db.close();
    }
  });

  it('falla con un mensaje claro si no hay carpeta de migraciones', () => {
    expect(() => openDatabase({ driver: 'sqlite', url: ':memory:', migrationsFolder: join(dir, 'vacia') })).toThrow(/No se encontraron migraciones/);
  });
});
