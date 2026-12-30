import { AsyncLocalStorage } from 'node:async_hooks';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type pg from 'pg';
import { uuidv7 } from '@aisd/core';
import * as schema from './schema';

export type PgDb = NodePgDatabase<typeof schema>;

/** Cola de ejecución exclusiva: una operación a la vez, en orden de llegada (igual que en SQLite). */
class Gate {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(work: () => T | Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export interface Clock {
  now(): number;
  newId(): string;
}

export const systemClock: Clock = { now: () => Date.now(), newId: () => uuidv7() };

/** Filas afectadas por un UPDATE/DELETE/INSERT de node-postgres (el gemelo de `.run().changes`). */
export const changesOf = (result: unknown): number => (result as { rowCount?: number | null }).rowCount ?? 0;

/**
 * Punto único de acceso a PostgreSQL, con el MISMO contrato que `SqliteContext`:
 *  - toda operación pasa por `exec` y el Gate (una a la vez, en orden);
 *  - `transaction` toma el Gate durante TODA la transacción, sobre UNA conexión dedicada;
 *  - el código dentro de una transacción se reconoce con AsyncLocalStorage y usa ESA conexión
 *    sin volver a pedir el Gate.
 *
 * El Gate hace que el pool se comporte como una conexión única ordenada: es lo que el UnitOfWork
 * promete («ninguna otra operación se intercala dentro de una transacción») y lo que los servicios
 * asumen. Para esta herramienta local el costo es nulo.
 */
export class PgContext {
  readonly db: PgDb;
  private readonly gate = new Gate();
  private readonly inTransaction = new AsyncLocalStorage<PgDb>();

  constructor(
    readonly pool: pg.Pool,
    readonly clock: Clock = systemClock,
  ) {
    this.db = drizzle(pool, { schema });
  }

  now(): number {
    return this.clock.now();
  }

  newId(): string {
    return this.clock.newId();
  }

  exec<T>(work: (db: PgDb) => T | Promise<T>): Promise<T> {
    const txDb = this.inTransaction.getStore();
    if (txDb !== undefined) {
      try {
        return Promise.resolve(work(txDb));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
    return this.gate.run(() => work(this.db));
  }

  async transaction<T>(work: () => Promise<T>): Promise<T> {
    // Una transacción dentro de otra se une a la externa (un solo commit/rollback).
    if (this.inTransaction.getStore() !== undefined) return work();

    return this.gate.run(async () => {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const txDb = drizzle(client, { schema });
        const result = await this.inTransaction.run(txDb, work);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Si el rollback falla (conexión caída), el error original es el relevante.
        }
        throw error;
      } finally {
        client.release();
      }
    });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
