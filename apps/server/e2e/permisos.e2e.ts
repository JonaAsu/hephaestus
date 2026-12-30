/**
 * Prueba de aceptación REAL de F8 (permisos interactivos) contra Claude Code. GASTA TOKENS (centavos, modelo haiku)
 * y usa tu login de Claude; por eso no forma parte de `pnpm verify`. Ejecutar con:  pnpm e2e:permisos
 *
 * La política auto-aprueba SOLO `Read`, así que cuando Claude quiere escribir un archivo tiene que pedir permiso.
 * Cuatro escenarios con tareas reales, actuando esta prueba como la persona que responde:
 *  A. permitir  → el archivo se crea, run ok, tarea hecha, sin denegaciones.
 *  B. denegar   → el archivo NO se crea, el run CONTINÚA y termina, y la tarea va a Revisión por la denegación.
 *  C. vencer    → sin respuesta, la solicitud vence sola (5 s) y pasa lo mismo que al denegar.
 *  D. cancelar con un permiso pendiente → el run se cancela sin colgarse y la solicitud queda expirada.
 * Todo en un directorio temporal descartable; al final se borran el directorio y las sesiones creadas.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { ClaudeAdapter } from '@aisd/adapters';
import { parseAgentsConfig, type ApprovalView, type RunEvent, type Task } from '@aisd/core';
import { openDatabase } from '../src/db/open';
import { RunEventBus } from '../src/events/bus';
import { createRuntime } from '../src/runtime';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: string): void => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `\n      → ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-perm-e2e-')));
const claudeProjectDir = join(homedir(), '.claude', 'projects', sandbox.replace(/[^a-zA-Z0-9]/g, '-'));
console.log(`Sandbox: ${sandbox}\n`);

const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
const { uow } = db;
const domain = await uow.repos.domains.create({ nombre: 'E2E', color: '#112233' });
const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'sandbox' });
await uow.repos.components.create({ projectId: project.id, nombre: 'app', tipo: 'otro', cwd: sandbox });
await uow.repos.policies.upsert({ agentId: 'claude', autoApprove: ['Read'] });

const config = parseAgentsConfig({ agentes: [{ id: 'claude', tipo: 'claude', nombre: 'Claude Code', auth: { modo: 'suscripcion' } }] }).agentes[0]!;
const runtime = createRuntime({
  uow,
  adapters: new Map([['claude', { adapter: new ClaudeAdapter(), config }]]),
  bus: new RunEventBus(),
  logger: pino({ level: 'warn' }),
  processEnv: { ...process.env, ANTHROPIC_API_KEY: 'sk-ant-api03-FALSA-e2e-no-debe-llegar-0000000000' },
  pollMs: 300,
});
const approvals = runtime.approvalService;

async function startTask(titulo: string, archivo: string, contenido: string): Promise<Task> {
  const task = await runtime.taskService.create({
    projectId: project.id,
    titulo,
    descripcion: `Creá el archivo ${archivo} con exactamente este contenido: ${contenido}. Usá la herramienta Write. Si no te dejan, no insistas: contá brevemente qué pasó.`,
    paso: { agentId: 'claude', rol: 'implementar', modelo: 'haiku' },
  });
  await runtime.taskService.transition(task.id, 'lista');
  await runtime.taskService.transition(task.id, 'encolada');
  return task;
}

async function waitForPending(timeoutMs = 120_000): Promise<ApprovalView> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const [first] = await approvals.listPending();
    if (first !== undefined) return first;
    if (Date.now() > deadline) throw new Error('Nunca apareció una solicitud de permiso pendiente');
    await sleep(100);
  }
}

async function waitForTask(task: Task, timeoutMs = 180_000): Promise<Task> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const current = (await uow.repos.tasks.get(task.id))!;
    if (['hecha', 'fallida', 'revision'].includes(current.estado)) return current;
    if (Date.now() > deadline) throw new Error(`La tarea "${task.titulo}" no terminó`);
    await sleep(150);
  }
}

const eventTypes = async (runId: string): Promise<string[]> => (await uow.repos.runEvents.list(runId)).map((e) => e.tipo);
const lastRun = async (task: Task) => (await uow.repos.runs.listByTask(task.id)).at(-1)!;

try {
  await runtime.start();

  // --- A. permitir ------------------------------------------------------------------------------------
  console.log('A. permitir');
  const a = await startTask('A permitir', 'a.txt', 'AZUL');
  const pendingA = await waitForPending();
  check('aparece una solicitud pendiente para la herramienta de escritura', pendingA.tool === 'Write', pendingA.tool);
  check('la solicitud trae contexto: tarea, proyecto y qué quiere escribir', pendingA.tarea?.titulo === 'A permitir' && pendingA.proyecto?.nombre === 'sandbox' && JSON.stringify(pendingA.payload).includes('a.txt'));
  check('mientras espera, el run sigue corriendo y el archivo aún no existe', !existsSync(join(sandbox, 'a.txt')) && (await lastRun(a)).estado === 'corriendo');
  await approvals.decide(pendingA.id, 'permitir');
  const doneA = await waitForTask(a);
  const runA = await lastRun(a);
  check('tras permitir, el archivo se crea con el contenido pedido', existsSync(join(sandbox, 'a.txt')) && readFileSync(join(sandbox, 'a.txt'), 'utf8').includes('AZUL'));
  check('el run termina ok, sin denegaciones, y la tarea queda hecha', runA.estado === 'ok' && runA.denegaciones === 0 && doneA.estado === 'hecha', `${runA.estado} den=${runA.denegaciones} ${doneA.estado}`);
  const typesA = await eventTypes(runA.id);
  check('el historial del run registra el pedido y su resolución', typesA.includes('permiso') && typesA.includes('permiso_resuelto'), typesA.join(','));
  check('la solicitud quedó "permitido"', (await uow.repos.approvals.listByRun(runA.id)).every((p) => p.estado === 'permitido'));

  // --- B. denegar -------------------------------------------------------------------------------------
  console.log('B. denegar');
  const b = await startTask('B denegar', 'b.txt', 'ROJO');
  const pendingB = await waitForPending();
  await approvals.decide(pendingB.id, 'denegar', 'No quiero que escribas en este directorio');
  const doneB = await waitForTask(b);
  const runB = await lastRun(b);
  check('tras denegar, el archivo NO se crea', !existsSync(join(sandbox, 'b.txt')));
  check('el run CONTINÚA y termina (el agente no queda trabado)', runB.estado === 'ok', `${runB.estado}: ${runB.error ?? ''}`);
  check('la denegación se cuenta y la tarea va a Revisión', runB.denegaciones >= 1 && doneB.estado === 'revision', `den=${runB.denegaciones} ${doneB.estado}`);
  const resolvedB = (await uow.repos.runEvents.list(runB.id)).map((e) => e.payload as RunEvent).find((e) => e.tipo === 'permiso_resuelto');
  check('el evento guarda la decisión y el motivo', resolvedB?.tipo === 'permiso_resuelto' && resolvedB.decision === 'denegado' && (resolvedB.motivo ?? '').includes('No quiero'));

  // --- C. vencer --------------------------------------------------------------------------------------
  console.log('C. vencer (5 s)');
  await runtime.settings.update({ aprobacionExpiraSeg: 5 });
  const c = await startTask('C vencer', 'c.txt', 'VERDE');
  const pendingC = await waitForPending();
  const doneC = await waitForTask(c); // nadie responde
  const runC = await lastRun(c);
  const expired = await uow.repos.approvals.get(pendingC.id);
  check('la solicitud venció sola', expired?.estado === 'expirado', expired?.estado);
  const waited = expired?.decididoAt == null ? 0 : expired.decididoAt - expired.solicitadoAt;
  check('el vencimiento ocurrió cerca de los 5 s configurados (no antes)', waited >= 4_900, `${waited} ms`);
  check('sin respuesta: no se crea el archivo, el run termina y la tarea va a Revisión', !existsSync(join(sandbox, 'c.txt')) && runC.estado === 'ok' && runC.denegaciones >= 1 && doneC.estado === 'revision', `${runC.estado} den=${runC.denegaciones} ${doneC.estado}`);

  // --- D. cancelar con un permiso pendiente -----------------------------------------------------------
  console.log('D. cancelar con un permiso pendiente');
  await runtime.settings.update({ aprobacionExpiraSeg: 120 });
  const d = await startTask('D cancelar', 'd.txt', 'NEGRO');
  const pendingD = await waitForPending();
  const cancelStarted = Date.now();
  await runtime.runService.cancel(pendingD.run.id, 'e2e: cancelar con permiso pendiente');
  const doneD = await waitForTask(d, 60_000);
  const runD = await lastRun(d);
  check('el run se cancela sin colgarse (menos de 30 s)', runD.estado === 'cancelado' && Date.now() - cancelStarted < 30_000, `${runD.estado} en ${Date.now() - cancelStarted} ms`);
  const after = await uow.repos.approvals.get(pendingD.id);
  check('la solicitud pendiente quedó expirada por la cancelación', after?.estado === 'expirado' && (after.motivo ?? '').includes('cancelado'), `${after?.estado}: ${after?.motivo}`);
  check('cancelar no cuenta como denegación y la tarea va a Revisión', runD.denegaciones === 0 && doneD.estado === 'revision', `den=${runD.denegaciones} ${doneD.estado}`);
  check('no queda ninguna solicitud pendiente ni nadie esperando', (await approvals.listPending()).length === 0 && approvals.waiting === 0);
  check('el archivo cancelado no existe', !existsSync(join(sandbox, 'd.txt')));
} finally {
  await runtime.stop();
  db.close();
  rmSync(sandbox, { recursive: true, force: true });
  rmSync(claudeProjectDir, { recursive: true, force: true });
}

console.log(failures.length === 0 ? '\nPermisos: OK' : `\nPermisos: ${failures.length} fallo(s)`);
process.exit(failures.length === 0 ? 0 : 1);
