import { randomUUID } from 'node:crypto';
import { describe } from 'vitest';
import pg from 'pg';
import { uuidv7 } from '@aisd/core';
import { describeRepoContract } from './repos.contract';
import { openPgDatabase } from './pg/open';

/**
 * La MISMA suite de contratos que valida SQLite, contra un PostgreSQL real.
 *
 * Necesita un servidor accesible vía PG_TEST_URL (sin base al final: cada corrida crea una base
 * efímera y la tira al terminar). Sin la variable, se omite —CI y máquinas sin Postgres no lo corren—:
 *   docker run -d --name aisd-pg-test -e POSTGRES_PASSWORD=test -p 5433:5432 postgres:16-alpine
 *   PG_TEST_URL=postgres://postgres:test@127.0.0.1:5433 pnpm --filter @aisd/server test:pg
 */
const PG_TEST_URL = process.env['PG_TEST_URL'];

describe.skipIf(PG_TEST_URL === undefined)('repos sobre PostgreSQL', () => {
  describeRepoContract('postgres', async () => {
    const admin = new pg.Client({ connectionString: `${PG_TEST_URL}/postgres` });
    await admin.connect();
    const dbName = `aisd_test_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);

    // Reloj controlable, igual que el de los tests de SQLite: avanza solo cuando se pide.
    let current = 1_800_000_000_000;
    const opened = await openPgDatabase({
      url: `${PG_TEST_URL}/${dbName}`,
      clock: { now: () => current, newId: () => uuidv7(current) },
    });

    return {
      uow: opened.uow,
      advanceTime: (ms: number) => {
        current += ms;
      },
      close: async () => {
        await opened.context.close();
        await admin.query(`DROP DATABASE ${dbName}`);
        await admin.end();
      },
    };
  });
});
