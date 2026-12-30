import { SqlitePlanRepo } from './repos/plans';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import type { Repos, UnitOfWork } from '@aisd/core';
import { SqliteContext, systemClock, type Clock } from './context';
import { SqliteBindingRepo, SqliteComponentRepo, SqliteDomainRepo, SqliteProjectMapRepo, SqliteProjectRepo, SqliteSessionArchiveRepo, SqliteSessionMemoryRepo } from './repos/catalog';
import { SqliteApprovalRepo } from './repos/approvals';
import { SqliteAgentStateRepo, SqlitePolicyRepo, SqliteRoleTemplateRepo, SqliteSettingsRepo } from './repos/config';
import { SqliteRunEventRepo, SqliteRunRepo, SqliteStepRepo, SqliteTaskCommitRepo, SqliteTaskRepo } from './repos/work';
import { sqliteMigrationsDir } from '../paths';
import { privateFile, restrictFile } from '../private-files';

export class UnsupportedDriverError extends Error {
  constructor(driver: string) {
    super(
      `DB_DRIVER="${driver}" no está implementado. Soportado en esta versión: "sqlite". ` +
        'El acceso a datos está diseñado para portar a PostgreSQL (ver README → "Bases de datos"), pero aún no se portó.',
    );
    this.name = 'UnsupportedDriverError';
  }
}

export interface OpenDatabaseOptions {
  driver: string;
  /** Ruta del archivo SQLite, o ":memory:". */
  url: string;
  clock?: Clock;
  /** Carpeta de migraciones; por defecto la del paquete. */
  migrationsFolder?: string;
}

export interface MigrationReport {
  total: number;
  applied: number;
  backupPath: string | null;
}

/** Lo común a cualquier motor abierto (lo que usan runtime y servicios). */
export interface OpenedDb {
  uow: UnitOfWork;
  migration: MigrationReport;
  close(): void;
}

export interface OpenDatabase extends OpenedDb {
  context: SqliteContext;
}

const DEFAULT_MIGRATIONS = sqliteMigrationsDir();

function countJournalEntries(migrationsFolder: string): number {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as {
    entries: unknown[];
  };
  return journal.entries.length;
}

function countAppliedMigrations(sqlite: Database.Database): number {
  const table = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = '__drizzle_migrations'").get();
  if (table === undefined) return 0;
  const row = sqlite.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get() as { n: number };
  return row.n;
}

/** Copia consistente de la base (VACUUM INTO) antes de migrar datos existentes. */
function backupDatabase(sqlite: Database.Database, dbPath: string): string {
  const backupPath = `${dbPath}.bak`;
  rmSync(backupPath, { force: true });
  sqlite.exec(`VACUUM INTO '${backupPath.replaceAll("'", "''")}'`);
  restrictFile(backupPath);
  return backupPath;
}

function runMigrations(
  sqlite: Database.Database,
  context: SqliteContext,
  migrationsFolder: string,
  dbPath: string | null,
): MigrationReport {
  const total = countJournalEntries(migrationsFolder);
  const alreadyApplied = countAppliedMigrations(sqlite);
  const pending = total - alreadyApplied;

  // Backup solo si hay datos previos que proteger: una base nueva no tiene nada que perder.
  let backupPath: string | null = null;
  if (pending > 0 && alreadyApplied > 0 && dbPath !== null) {
    backupPath = backupDatabase(sqlite, dbPath);
  }

  migrate(context.db, { migrationsFolder });
  sqlite
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run('schemaVersion', String(total));

  return { total, applied: Math.max(pending, 0), backupPath };
}

export function createRepos(context: SqliteContext): Repos {
  return {
    domains: new SqliteDomainRepo(context),
    projects: new SqliteProjectRepo(context),
    components: new SqliteComponentRepo(context),
    bindings: new SqliteBindingRepo(context),
    sessionArchive: new SqliteSessionArchiveRepo(context),
    sessionMemory: new SqliteSessionMemoryRepo(context),
    projectMaps: new SqliteProjectMapRepo(context),
    taskCommits: new SqliteTaskCommitRepo(context),
    plans: new SqlitePlanRepo(context),
    tasks: new SqliteTaskRepo(context),
    steps: new SqliteStepRepo(context),
    runs: new SqliteRunRepo(context),
    runEvents: new SqliteRunEventRepo(context),
    policies: new SqlitePolicyRepo(context),
    roleTemplates: new SqliteRoleTemplateRepo(context),
    settings: new SqliteSettingsRepo(context),
    agentStates: new SqliteAgentStateRepo(context),
    approvals: new SqliteApprovalRepo(context),
  };
}

export function openDatabase(options: OpenDatabaseOptions): OpenDatabase {
  if (options.driver !== 'sqlite') throw new UnsupportedDriverError(options.driver);

  const inMemory = options.url === ':memory:';
  if (!inMemory) {
    const path = resolve(options.url);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 }); // solo si la crea: una que ya estaba puede ser compartida
    privateFile(path);
    for (const suffix of ['-wal', '-shm', '.bak']) restrictFile(`${path}${suffix}`);
  }

  const sqlite = new Database(options.url);
  try {
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('busy_timeout = 5000');
    sqlite.pragma('synchronous = NORMAL');
    // `lower()` y `LIKE` de SQLite solo pliegan mayúsculas ASCII («PÉRDIDA» no matchea «pérdida»): las búsquedas usan
    // esta función para comportarse como el ILIKE de PostgreSQL.
    sqlite.function('aisd_lower', { deterministic: true }, (value: unknown) => (typeof value === 'string' ? value.toLocaleLowerCase('es') : value));

    const context = new SqliteContext(sqlite, options.clock ?? systemClock);
    const migrationsFolder = options.migrationsFolder ?? DEFAULT_MIGRATIONS;
    if (!existsSync(join(migrationsFolder, 'meta', '_journal.json'))) {
      throw new Error(`No se encontraron migraciones en ${migrationsFolder}`);
    }
    const migration = runMigrations(sqlite, context, migrationsFolder, inMemory ? null : resolve(options.url));

    const repos = createRepos(context);
    const uow: UnitOfWork = {
      repos,
      transaction: (work) => context.transaction(() => work(repos)),
    };
    return { uow, context, migration, close: () => sqlite.close() };
  } catch (error) {
    sqlite.close();
    throw error;
  }
}
