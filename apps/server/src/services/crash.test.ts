import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@aisd/core';
import { openDatabase } from '../db/open';
import { RunEventBus } from '../events/bus';
import { createRuntime } from '../runtime';
import { FakeAdapter, agentConfig, waitFor } from '../test/harness';

const REPO_ROOT = resolve(import.meta.dirname, '../../../..');
const CHILD = resolve(import.meta.dirname, '../test/crash-child.ts');

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aisd-crash-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Levanta el hijo, espera a que tenga un run en curso y lo mata con SIGKILL (sin ninguna oportunidad de limpiar). */
async function crashChild(dbPath: string): Promise<{ a: string; b: string; run: string }> {
  const child = spawn(process.execPath, ['--import', 'tsx', CHILD, dbPath], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'inherit'] });
  const info = await new Promise<{ a: string; b: string; run: string }>((resolveInfo, reject) => {
    let buffer = '';
    const timer = setTimeout(() => reject(new Error('El hijo no llegó a RUNNING a tiempo')), 20_000);
    child.stdout.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const line = buffer.split('\n').find((l) => l.startsWith('RUNNING '));
      if (line !== undefined) {
        clearTimeout(timer);
        resolveInfo(JSON.parse(line.slice('RUNNING '.length)));
      }
    });
    child.on('exit', (code) => reject(new Error(`El hijo terminó antes de tiempo (código ${code})`)));
  });
  const exited = new Promise<NodeJS.Signals | null>((resolveExit) => child.on('exit', (_code, signal) => resolveExit(signal)));
  child.removeAllListeners('exit');
  child.on('exit', () => undefined);
  child.kill('SIGKILL');
  expect(await new Promise((r) => child.once('exit', (_c, signal) => r(signal))).catch(() => null) ?? (await exited)).toBe('SIGKILL');
  return info;
}

describe('recuperación tras kill -9 del servidor (proceso real)', () => {
  it('lo que estaba corriendo queda interrumpido en Revisión, lo encolado se retoma solo y NADA se re-despacha dos veces', async () => {
    const dbPath = join(dir, 'crash.db');
    const { a, b, run } = await crashChild(dbPath);

    // --- Estado del disco tal como lo dejó el proceso muerto: nadie pudo limpiar ---
    const dead = openDatabase({ driver: 'sqlite', url: dbPath });
    try {
      expect((await dead.uow.repos.runs.get(run))?.estado).toBe('corriendo'); //  run huérfano
      expect((await dead.uow.repos.tasks.get(a))?.estado).toBe('ejecutando');
      expect((await dead.uow.repos.tasks.get(b))?.estado).toBe('encolada');
      expect((await dead.uow.repos.runEvents.lastSeq(run))).toBeGreaterThanOrEqual(2); // lo ya persistido sobrevivió
    } finally {
      dead.close();
    }

    // --- Se reinicia el servidor sobre la MISMA base, ahora con un agente que sí termina ---
    const db = openDatabase({ driver: 'sqlite', url: dbPath });
    try {
      const adapter = new FakeAdapter('fake');
      const runtime = createRuntime({
        uow: db.uow,
        adapters: new Map([['fake', { adapter, config: agentConfig() }]]),
        bus: new RunEventBus(),
        logger: silentLogger,
        processEnv: { PATH: '/usr/bin' },
        pollMs: 30,
      });
      await runtime.start();
      await waitFor(async () => (await db.uow.repos.tasks.get(b))?.estado === 'hecha', 5_000, 'que se retome la tarea encolada');

      // La tarea que estaba corriendo: interrumpida y en Revisión para que una persona decida. NUNCA se re-despacha sola.
      expect(await db.uow.repos.runs.get(run)).toMatchObject({ estado: 'interrumpido', error: expect.stringContaining('se detuvo') });
      expect((await db.uow.repos.tasks.get(a))?.estado).toBe('revision');
      expect(await db.uow.repos.runs.listByTask(a)).toHaveLength(1); // no se creó un run nuevo para A

      // La encolada se ejecutó exactamente una vez.
      expect(await db.uow.repos.runs.listByTask(b)).toHaveLength(1);
      expect(adapter.requests).toHaveLength(1);
      expect(adapter.requests[0]!.prompt).toContain('B encolada');

      // Y no quedó ningún run en "corriendo".
      expect(await db.uow.repos.runs.listByEstado('corriendo')).toHaveLength(0);
      await runtime.stop();
    } finally {
      db.close();
    }
  }, 60_000);

  it('la tarea en Revisión tras el crash se puede reanudar a mano y corre normalmente', async () => {
    const dbPath = join(dir, 'crash2.db');
    const { a } = await crashChild(dbPath);

    const db = openDatabase({ driver: 'sqlite', url: dbPath });
    try {
      const adapter = new FakeAdapter('fake');
      const runtime = createRuntime({
        uow: db.uow,
        adapters: new Map([['fake', { adapter, config: agentConfig() }]]),
        bus: new RunEventBus(),
        logger: silentLogger,
        processEnv: { PATH: '/usr/bin' },
        pollMs: 30,
      });
      await runtime.start();
      await waitFor(async () => (await db.uow.repos.tasks.get(a))?.estado === 'revision', 5_000, 'que se recupere el huérfano');

      await runtime.taskService.transition(a, 'encolada'); // "Reanudar" desde Revisión
      await waitFor(async () => (await db.uow.repos.tasks.get(a))?.estado === 'hecha', 5_000, 'que corra la reanudada');
      expect((await db.uow.repos.runs.listByTask(a)).map((r) => r.estado).sort()).toEqual(['interrumpido', 'ok']);
      await runtime.stop();
    } finally {
      db.close();
    }
  }, 60_000);
});
