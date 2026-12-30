/**
 * Proceso hijo del test de recuperación tras `kill -9` (ver crash.test.ts). NO es parte de la aplicación.
 *
 * Levanta el motor completo sobre una base en archivo, encola dos tareas del mismo proyecto con un agente
 * cuyo run NUNCA termina, imprime RUNNING cuando el primero ya está en curso y se queda esperando a que
 * lo maten de golpe.
 */
import type { AgentAdapter, RunEvent } from '@aisd/core';
import { silentLogger } from '@aisd/core';
import { openDatabase } from '../db/open';
import { RunEventBus } from '../events/bus';
import { createRuntime } from '../runtime';
import { agentConfig } from './harness';

const dbPath = process.argv[2];
if (dbPath === undefined) throw new Error('Falta la ruta de la base');

const neverEnding: AgentAdapter = {
  id: 'fake',
  capabilities: { resume: 'confirmado', fork: true, modeloPorRun: true, esfuerzos: [], aprobacionInteractiva: false, reporteCosto: true, presupuestoNativo: false },
  probe: async () => ({ saludable: true }),
  listSessions: async () => [],
  dispatch: () => ({
    sessionRef: Promise.resolve('sesion-colgada'),
    cancel: async () => undefined,
    events: (async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 'sesion-colgada', modelo: 'fake' };
      yield { tipo: 'texto', texto: 'trabajando…', parcial: false };
      await new Promise(() => undefined); // nunca termina
    })(),
  }),
};

const db = openDatabase({ driver: 'sqlite', url: dbPath });
const { uow } = db;
const domain = await uow.repos.domains.create({ nombre: 'Dominio', color: '#112233' });
const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'proyecto' });
await uow.repos.components.create({ projectId: project.id, nombre: 'api', tipo: 'api', cwd: '/tmp/crash' });

const adapters = new Map([['fake', { adapter: neverEnding, config: agentConfig() }]]);
const runtime = createRuntime({ uow, adapters, bus: new RunEventBus(), logger: silentLogger, processEnv: { PATH: '/usr/bin' }, pollMs: 50 });

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
const make = async (titulo: string) => {
  const task = await runtime.taskService.create({ projectId: project.id, titulo, descripcion: titulo, paso });
  await runtime.taskService.transition(task.id, 'lista');
  await runtime.taskService.transition(task.id, 'encolada');
  return task;
};
const a = await make('A en curso');
const b = await make('B encolada');
await runtime.start();

// Se espera a que el run de A esté en curso Y con eventos persistidos antes de avisar.
for (;;) {
  const runs = await uow.repos.runs.listByTask(a.id);
  if (runs[0] && (await uow.repos.runEvents.lastSeq(runs[0].id)) >= 2) {
    console.log(`RUNNING ${JSON.stringify({ a: a.id, b: b.id, run: runs[0].id })}`);
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 20));
}
setInterval(() => undefined, 1_000_000); // mantiene vivo el proceso hasta que lo maten
