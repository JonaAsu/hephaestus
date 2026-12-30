import { AsyncLocalStorage } from 'node:async_hooks';
import type BetterSqlite3 from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { uuidv7 } from '@aisd/core';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

/** Cola de ejecución exclusiva: una operación a la vez, en orden de llegada. */
class Gate {
  private tail: Promise<unknown> = Promise.resolve();

  run<T>(work: () => T | Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    // La cola avanza aunque `work` falle; el error le llega solo a quien lo pidió.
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

/**
 * Punto único de acceso a SQLite.
 *
 * better-sqlite3 es síncrono y tiene UNA conexión. Una transacción abierta con `await` en el medio
 * dejaría que operaciones ajenas (otro request, el worker) se ejecuten DENTRO de ella. Para evitarlo:
 *  - toda operación pasa por `exec`, que toma el Gate (exclusión mutua);
 *  - `transaction` toma el Gate durante TODA la transacción;
 *  - el código que corre dentro de una transacción se reconoce con AsyncLocalStorage y no vuelve
 *    a pedir el Gate (si no, se bloquearía a sí mismo).
 *
 * Límite conocido: dentro de una transacción no se puede esperar algo que dependa de otra operación
 * de base de datos que NO descienda de ella (deadlock). Es el mismo contrato que con un pool de PG
 * de una sola conexión, y el UnitOfWork lo documenta.
 */
export class SqliteContext {
  readonly db: Db;
  private readonly gate = new Gate();
  private readonly inTransaction = new AsyncLocalStorage<true>();

  constructor(
    readonly sqlite: BetterSqlite3.Database,
    readonly clock: Clock = systemClock,
  ) {
    this.db = drizzle(sqlite, { schema });
  }

  now(): number {
    return this.clock.now();
  }

  newId(): string {
    return this.clock.newId();
  }

  /** Ejecuta trabajo SÍNCRONO sobre la base. Siempre devuelve una promesa (firma portable). */
  exec<T>(work: (db: Db) => T): Promise<T> {
    if (this.inTransaction.getStore() === true) {
      try {
        return Promise.resolve(work(this.db));
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    }
    return this.gate.run(() => work(this.db));
  }

  async transaction<T>(work: () => Promise<T>): Promise<T> {
    // Una transacción dentro de otra se une a la externa (un solo commit/rollback).
    if (this.inTransaction.getStore() === true) return work();

    return this.gate.run(async () => {
      this.sqlite.exec('BEGIN IMMEDIATE');
      try {
        const result = await this.inTransaction.run(true, work);
        this.sqlite.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          this.sqlite.exec('ROLLBACK');
        } catch {
          // Si el rollback falla (conexión cerrada), el error original es el relevante.
        }
        throw error;
      }
    });
  }
}
