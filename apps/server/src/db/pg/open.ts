import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import type { UnitOfWork } from '@aisd/core';
import type { MigrationReport, OpenedDb } from '../open';
import { PgContext, systemClock, type Clock } from './context';
import { createPgRepos } from './repos';
import { pgMigrationsDir } from '../../paths';

const DEFAULT_MIGRATIONS = pgMigrationsDir();

export interface OpenPgOptions {
  /** URL de conexión `postgres://usuario:clave@host:puerto/base`. */
  url: string;
  clock?: Clock;
  migrationsFolder?: string;
  /** Milisegundos para rendirse al conectar (la VPN puede estar caída). */
  connectTimeoutMs?: number;
}

function countJournalEntries(migrationsFolder: string): number {
  const journal = JSON.parse(readFileSync(join(migrationsFolder, 'meta', '_journal.json'), 'utf8')) as { entries: unknown[] };
  return journal.entries.length;
}

/** Cuántas migraciones ya corrió esta base (0 si nunca se migró). */
async function countApplied(pool: pg.Pool): Promise<number> {
  const exists = await pool.query(
    "SELECT 1 FROM information_schema.tables WHERE table_schema = 'drizzle' AND table_name = '__drizzle_migrations'",
  );
  if (exists.rowCount === 0) return 0;
  const row = await pool.query('SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations');
  return (row.rows[0] as { n: number }).n;
}

/**
 * Abre PostgreSQL: conecta (verificando que la base responda), corre las migraciones pendientes y
 * construye los repos. Mismo contrato que el open de SQLite; acá no hay backup automático previo
 * (los backups de un Postgres son del servidor, p. ej. pg_dump) y el esquema vive en `drizzle-pg/`.
 */
export async function openPgDatabase(options: OpenPgOptions): Promise<OpenedDb & { context: PgContext }> {
  const pool = new pg.Pool({
    connectionString: options.url,
    max: 4,
    connectionTimeoutMillis: options.connectTimeoutMs ?? 10_000,
  });
  try {
    await pool.query('SELECT 1'); // conexión y credenciales, antes de tocar nada

    const migrationsFolder = options.migrationsFolder ?? DEFAULT_MIGRATIONS;
    const total = countJournalEntries(migrationsFolder);
    const alreadyApplied = await countApplied(pool);

    const context = new PgContext(pool, options.clock ?? systemClock);
    await migrate(context.db, { migrationsFolder });
    await pool.query(
      'INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      ['schemaVersion', String(total)],
    );
    const migration: MigrationReport = { total, applied: Math.max(total - alreadyApplied, 0), backupPath: null };

    const repos = createPgRepos(context);
    const uow: UnitOfWork = {
      repos,
      transaction: (work) => context.transaction(() => work(repos)),
    };
    return {
      uow,
      context,
      migration,
      close: () => {
        void context.close();
      },
    };
  } catch (error) {
    await pool.end().catch(() => undefined);
    throw error;
  }
}
