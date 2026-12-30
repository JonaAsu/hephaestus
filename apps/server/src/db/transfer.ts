import { sql } from 'drizzle-orm';
import type { SqliteContext } from './context';
import type { PgContext } from './pg/context';
import * as sqliteSchema from './schema';
import * as pgSchema from './pg/schema';

/**
 * Traslado de datos entre motores (SQLite ↔ PostgreSQL), tabla por tabla y en orden de claves
 * foráneas, con verificación de conteos. Los dos esquemas son espejo (mismas columnas lógicas),
 * así que las filas viajan tal cual: drizzle ya entrega JSON parseado, booleanos y números en
 * ambos dialectos.
 */

/** Orden de copia: padres antes que hijos (las FK del destino se respetan); se vacía en orden inverso. */
export const TRANSFER_TABLES = [
  'domains',
  'projects',
  'components',
  'projectMaps',
  'sessionBindings',
  'sessionArchive',
  'sessionMemory',
  'plans',
  'planVersions',
  'planMessages',
  'tasks',
  'taskSteps',
  'taskCommits',
  'runs',
  'runEvents',
  'approvals',
  'policies',
  'roleTemplates',
  'settings',
  'agentState',
] as const;

export type TransferTable = (typeof TRANSFER_TABLES)[number];

export type DbEnd = { driver: 'sqlite'; ctx: SqliteContext } | { driver: 'postgres'; ctx: PgContext };

const BATCH = 500;

async function readAll(end: DbEnd, name: TransferTable): Promise<Record<string, unknown>[]> {
  if (end.driver === 'sqlite') return end.ctx.exec((db) => db.select().from(sqliteSchema[name]).all() as Record<string, unknown>[]);
  return end.ctx.exec(async (db) => (await db.select().from(pgSchema[name])) as Record<string, unknown>[]);
}

async function countRows(end: DbEnd, name: TransferTable): Promise<number> {
  if (end.driver === 'sqlite') {
    return end.ctx.exec((db) => db.select({ n: sql<number>`count(*)` }).from(sqliteSchema[name]).get()?.n ?? 0);
  }
  return end.ctx.exec(async (db) => (await db.select({ n: sql<number>`count(*)::int` }).from(pgSchema[name]))[0]?.n ?? 0);
}

async function insertRows(end: DbEnd, name: TransferTable, rows: Record<string, unknown>[]): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    if (end.driver === 'sqlite') {
      await end.ctx.exec((db) => db.insert(sqliteSchema[name]).values(batch as never).run());
    } else {
      await end.ctx.exec(async (db) => {
        await db.insert(pgSchema[name]).values(batch as never);
      });
    }
  }
}

async function wipeEnd(end: DbEnd): Promise<void> {
  for (const name of [...TRANSFER_TABLES].reverse()) {
    if (end.driver === 'sqlite') await end.ctx.exec((db) => db.delete(sqliteSchema[name]).run());
    else
      await end.ctx.exec(async (db) => {
        await db.delete(pgSchema[name]);
      });
  }
}

export interface TransferReport {
  tablas: Record<string, number>;
  total: number;
  ms: number;
}

export class TransferTargetNotEmptyError extends Error {
  constructor(readonly filas: number) {
    super(`La base destino ya tiene datos (${filas} filas). Elegí "reemplazar" para pisarla (se borra TODO lo que tenga).`);
    this.name = 'TransferTargetNotEmptyError';
  }
}

/**
 * Copia TODO del origen al destino. El destino debe estar vacío, o pedirse `reemplazar` (se vacía
 * primero, en una transacción del destino: un fallo a medias no deja una base mitad y mitad).
 * `settings` también viaja (el destino recalcula su `schemaVersion` en el próximo arranque).
 */
export async function transferData(source: DbEnd, target: DbEnd, options: { reemplazar: boolean }): Promise<TransferReport> {
  const started = Date.now();

  // El schemaVersion que corresponde al journal del DESTINO ya lo escribió su open; el resto debe estar vacío.
  let existing = 0;
  for (const name of TRANSFER_TABLES) {
    const n = await countRows(target, name);
    existing += name === 'settings' ? Math.max(0, n - 1) : n;
  }
  if (existing > 0 && !options.reemplazar) throw new TransferTargetNotEmptyError(existing);

  return target.ctx.transaction(async () => {
    await wipeEnd(target);

    const tablas: Record<string, number> = {};
    let total = 0;
    for (const name of TRANSFER_TABLES) {
      const rows = await readAll(source, name);
      // El schemaVersion del origen no viaja: es del journal de SU motor, no del destino.
      const filtered = name === 'settings' ? rows.filter((r) => r['key'] !== 'schemaVersion') : rows;
      await insertRows(target, name, filtered);
      const copied = await countRows(target, name);
      if (copied !== filtered.length) {
        throw new Error(`Verificación fallida en "${name}": se copiaron ${copied} de ${filtered.length} filas.`);
      }
      tablas[name] = copied;
      total += copied;
    }
    return { tablas, total, ms: Date.now() - started };
  });
}
