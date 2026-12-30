import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createHarness, type Harness } from '../test/harness';
import { openPgDatabase } from './pg/open';
import { transferData, TransferTargetNotEmptyError, TRANSFER_TABLES, type DbEnd } from './transfer';

/** Ida y vuelta REAL SQLite ↔ Postgres. Necesita PG_TEST_URL (ver pg.repos.test.ts); sin ella se omite. */
const PG_TEST_URL = process.env['PG_TEST_URL'];

describe.skipIf(PG_TEST_URL === undefined)('traslado de datos SQLite ↔ Postgres', () => {
  let h: Harness;
  let admin: pg.Client;
  let dbName: string;
  let pgDb: Awaited<ReturnType<typeof openPgDatabase>>;

  beforeEach(async () => {
    h = await createHarness();
    admin = new pg.Client({ connectionString: `${PG_TEST_URL}/postgres` });
    await admin.connect();
    dbName = `aisd_transfer_${randomUUID().replaceAll('-', '')}`;
    await admin.query(`CREATE DATABASE ${dbName}`);
    pgDb = await openPgDatabase({ url: `${PG_TEST_URL}/${dbName}` });
  });

  afterEach(async () => {
    await pgDb.context.close();
    await admin.query(`DROP DATABASE ${dbName}`);
    await admin.end();
    await h.close();
  });

  const sqliteEnd = (): DbEnd => ({ driver: 'sqlite', ctx: h.db.context });
  const pgEnd = (): DbEnd => ({ driver: 'postgres', ctx: pgDb.context });

  /** Datos con TODAS las formas problemáticas: JSON, booleanos, null, epoch-ms grandes, texto con acentos. */
  async function seedSqlite() {
    const repos = h.uow.repos;
    const [component] = await repos.components.listByProject(h.projectId);
    const task = await h.taskService.create({
      projectId: h.projectId,
      titulo: 'Tarea con acentos y ñ',
      descripcion: 'detalle\ncon saltos',
      componentIds: [component!.id],
      programadaAt: 1_900_000_000_000,
      paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake', esfuerzo: 'high', budgetUsd: 1.5, fork: true, permisos: 'automatico' },
    });
    await repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'sess-1', cwd: '/x', titulo: 'Sesión' });
    await repos.sessionArchive.setArchived('fake', 'vieja', true);
    await repos.policies.upsert({ agentId: 'fake', autoApprove: ['Read', 'Bash(npm test:*)'] });
    await repos.roleTemplates.upsert({ rol: 'implementar', titulo: '', descripcion: '', plantilla: 'HACER: {{titulo}}' });
    await repos.settings.set('paralelismo', '5');
    await repos.agentStates.record('fake', { saludable: true, version: '1.0', modelosDetectados: ['a', 'b'], detalle: null });

    const run = await repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'fake', claveSerializacion: 'p:x' });
    await repos.runEvents.append(run.id, [
      { tipo: 'inicio', payload: { tipo: 'inicio', sessionRef: 'abc', modelo: 'fake' } },
      { tipo: 'texto', payload: { tipo: 'texto', texto: 'hola «mundo»', parcial: false } },
    ]);
    const approval = await repos.approvals.create({ runId: run.id, tool: 'Bash', payload: { command: 'ls' }, expiraAt: 2_000_000_000_000 });
    await repos.approvals.decide(approval.id, 'permitido');
    await repos.runs.finish(run.id, 'ok', { costoUsd: 0.25, tokensIn: 10, tokensOut: 20, resumen: 'listo' });
    return { task, run };
  }

  it('SQLite → Postgres: copia todo, verifica conteos, y la base queda operable por los repos de PG', async () => {
    const { task, run } = await seedSqlite();

    const report = await transferData(sqliteEnd(), pgEnd(), { reemplazar: false });
    expect(report.total).toBeGreaterThan(10);
    expect(report.tablas['tasks']).toBe(1);
    expect(report.tablas['runEvents']).toBe(2);

    // La copia es utilizable con la capa PG real (no solo filas sueltas).
    const copied = await pgDb.uow.repos.tasks.get(task.id);
    expect(copied).toMatchObject({
      titulo: 'Tarea con acentos y ñ',
      componentIds: task.componentIds,
      programadaAt: 1_900_000_000_000,
    });
    const steps = await pgDb.uow.repos.steps.listByTask(task.id);
    expect(steps[0]).toMatchObject({ esfuerzo: 'high', budgetUsd: 1.5, fork: true, permisos: 'automatico' });
    const copiedRun = await pgDb.uow.repos.runs.get(run.id);
    expect(copiedRun).toMatchObject({ estado: 'ok', costoUsd: 0.25, resumen: 'listo' });
    expect((await pgDb.uow.repos.runEvents.list(run.id))[1]!.payload).toEqual({ tipo: 'texto', texto: 'hola «mundo»', parcial: false });
    expect(await pgDb.uow.repos.policies.resolve('fake', 'cualquier-proyecto')).toEqual(['Read', 'Bash(npm test:*)']);
    // El schemaVersion del origen NO viaja (es del journal de SQLite, no del de PG).
    expect(await pgDb.uow.repos.settings.get('paralelismo')).toBe('5');
    expect(await pgDb.uow.repos.settings.get('schemaVersion')).not.toBe('8');
  });

  it('y la VUELTA Postgres → SQLite deja una base equivalente (ida y vuelta sin pérdidas)', async () => {
    await seedSqlite();
    await transferData(sqliteEnd(), pgEnd(), { reemplazar: false });

    // Vuelta sobre una SQLite nueva (otro harness, vacío salvo seeds de contrato... acá: wipe).
    const back = await createHarness();
    try {
      const report = await transferData(pgEnd(), { driver: 'sqlite', ctx: back.db.context }, { reemplazar: true });
      for (const name of TRANSFER_TABLES) {
        if (name === 'settings') continue; // schemaVersion difiere por diseño
        const ida = report.tablas[name];
        expect(ida, name).toBeDefined();
      }
      const tareas = await back.uow.repos.tasks.list();
      expect(tareas.map((t) => t.titulo)).toContain('Tarea con acentos y ñ');
      const originales = await h.uow.repos.runs.listBetween({});
      const vueltos = await back.uow.repos.runs.listBetween({});
      expect(vueltos).toEqual(originales); // filas idénticas, campo por campo
    } finally {
      await back.close();
    }
  });

  it('con el destino ocupado exige "reemplazar"; con él, pisa lo que había', async () => {
    await seedSqlite();
    await transferData(sqliteEnd(), pgEnd(), { reemplazar: false });

    await expect(transferData(sqliteEnd(), pgEnd(), { reemplazar: false })).rejects.toBeInstanceOf(TransferTargetNotEmptyError);

    const again = await transferData(sqliteEnd(), pgEnd(), { reemplazar: true });
    expect(again.tablas['tasks']).toBe(1); // no duplicó
  });
});
