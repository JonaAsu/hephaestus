/**
 * Prueba de aceptación REAL de F2 contra Claude Code. GASTA TOKENS (centavos, modelo haiku) y usa tu
 * login de Claude; por eso no forma parte de `pnpm verify`. Ejecutar con:  pnpm e2e:claude
 *
 * Qué demuestra, de punta a punta por la API HTTP + WebSocket reales:
 *  1. Despacho con edición de archivo auto-aprobada por política, visible en vivo, con costo persistido.
 *  2. Que el entorno saneado funciona: el proceso se ensucia a propósito con una ANTHROPIC_API_KEY falsa;
 *     si llegara al agente, el run fallaría por autenticación (y `credencial` no sería 'none').
 *  3. Continuar la MISMA sesión (resume) y que el agente conserve el contexto.
 *  4. Cancelación real de un run en curso.
 *
 * Todo ocurre en un directorio temporal descartable: no toca tus repos ni tus sesiones reales. Al final
 * se borran el directorio y las sesiones que esta prueba creó.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import WebSocket from 'ws';
import { ClaudeAdapter } from '@aisd/adapters';
import { parseAgentsConfig, type Run, type RunEvent, type RunEventRow } from '@aisd/core';
import { openDatabase } from '../src/db/open';
import { RunEventBus } from '../src/events/bus';
import { buildApp } from '../src/http/app';
import { createRuntime } from '../src/runtime';

type Frame = { type: 'event'; row: RunEventRow } | { type: 'run'; run: Run };

const results: Array<{ ok: boolean; name: string; detail?: string }> = [];
function check(name: string, ok: boolean, detail?: string): void {
  results.push({ ok, name, ...(detail === undefined ? {} : { detail }) });
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `\n      → ${detail}` : ''}`);
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  if (address === null || typeof address === 'string') throw new Error('sin puerto libre');
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return address.port;
}

async function main(): Promise<void> {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-e2e-')));
  const claudeProjectDir = join(homedir(), '.claude', 'projects', sandbox.replace(/[^a-zA-Z0-9]/g, '-'));
  console.log(`Sandbox: ${sandbox}\n`);

  const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
  const { uow } = db;
  const domain = await uow.repos.domains.create({ nombre: 'E2E', color: '#112233' });
  const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'sandbox' });
  await uow.repos.components.create({ projectId: project.id, nombre: 'app', tipo: 'otro', cwd: sandbox });
  await uow.repos.policies.upsert({ agentId: 'claude', autoApprove: ['Read', 'Write', 'Edit'] });

  const config = parseAgentsConfig({ agentes: [{ id: 'claude', tipo: 'claude', nombre: 'Claude Code', auth: { modo: 'suscripcion' } }] }).agentes[0]!;
  const adapter = new ClaudeAdapter();
  const adapters = new Map([['claude', { adapter, config }]]);
  const bus = new RunEventBus();
  const logger = pino({ level: 'warn' });
  const dirtyEnv = { ...process.env, ANTHROPIC_API_KEY: 'sk-ant-api03-FALSA-e2e-no-debe-llegar-al-agente-0000000000' };
  const runtime = createRuntime({ uow, adapters, bus, logger, processEnv: dirtyEnv, pollMs: 500 });
  const service = runtime.runService;
  // Esta prueba verifica el despacho, no los permisos (eso lo hace e2e:permisos): sin nadie que responda, lo no aprobado se deniega de plano.
await runtime.settings.update({ aprobacionInteractiva: false });

  const port = await freePort();
  const app = await buildApp({
    uow,
    adapters,
    runService: service,
    taskService: runtime.taskService,
    sessionService: runtime.sessionService,
    sessionMemory: runtime.sessionMemory,
    projectMaps: runtime.projectMaps,
    componentFiles: runtime.componentFiles,
    connections: runtime.connections,
    taskCommits: runtime.taskCommits,
    policyService: runtime.policyService,
    agentService: runtime.agentService,
    agentUsage: runtime.agentUsage,
    approvalService: runtime.approvalService,
    reportService: runtime.reportService,
    historyService: runtime.historyService,
    openAiPrices: { status: () => runtime.openAiPrices.status(), refresh: () => runtime.refreshOpenAiPrices() },
    settingsService: runtime.settings,
    promptImprover: runtime.promptImprover,    pipelines: runtime.pipelines, lessons: runtime.lessons, worktrees: runtime.worktrees, taskUndo: runtime.taskUndo, budgets: runtime.budgets, attachments: runtime.attachments, competition: runtime.competition, search: runtime.search,
    catalogService: runtime.catalogService,
    dbAdminService: runtime.dbAdminService,
    worker: runtime.worker,
    bus,
    logger,
    port,
    version: 'e2e',
  });
  await app.listen({ port, host: '127.0.0.1' });
  await runtime.start();
  const base = `http://127.0.0.1:${port}`;

  const dispatch = async (body: Record<string, unknown>) => {
    const response = await fetch(`${base}/api/v1/dispatch`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId: project.id, agentId: 'claude', modelo: 'haiku', esfuerzo: 'low', budgetUsd: 0.5, ...body }),
    });
    if (response.status !== 202) throw new Error(`dispatch devolvió ${response.status}: ${await response.text()}`);
    return (await response.json()) as { taskId: string; runId: string };
  };

  /** Escucha el WebSocket hasta que el servidor cierra; `onFrame` permite reaccionar en vivo. */
  const stream = (runId: string, onFrame?: (frame: Frame) => void) =>
    new Promise<Frame[]>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/runs/${runId}`);
      const frames: Frame[] = [];
      socket.on('message', (data) => {
        const frame = JSON.parse(data.toString()) as Frame;
        frames.push(frame);
        onFrame?.(frame);
      });
      socket.on('close', () => resolve(frames));
      socket.on('error', reject);
    });
  const payloads = (frames: Frame[]): RunEvent[] => frames.flatMap((f) => (f.type === 'event' ? [f.row.payload as RunEvent] : []));
  const lastRun = (frames: Frame[]): Run | undefined => frames.findLast((f) => f.type === 'run')?.run as Run | undefined;

  try {
    // --- 1. Despacho con edición auto-aprobada -----------------------------------------------------
    console.log('1. Despacho real con edición de archivo auto-aprobada');
    const first = await dispatch({ prompt: 'Creá en el directorio actual un archivo llamado hola.txt cuyo contenido sea exactamente: hola capataz. Después respondé solamente la palabra: listo.' });
    const frames1 = await stream(first.runId);
    const events1 = payloads(frames1);
    const run1 = lastRun(frames1);
    const inicio1 = events1.find((e): e is Extract<RunEvent, { tipo: 'inicio' }> => e.tipo === 'inicio');
    const fin1 = events1.find((e): e is Extract<RunEvent, { tipo: 'fin' }> => e.tipo === 'fin');

    check('el run terminó ok', run1?.estado === 'ok', `estado=${run1?.estado} error=${run1?.error ?? fin1?.error}`);
    check("la credencial es la suscripción ('none'): la API key falsa del entorno NO llegó al agente", inicio1?.credencial === 'none', `credencial=${inicio1?.credencial}`);
    check('usó una herramienta de escritura', events1.some((e) => e.tipo === 'herramienta' && (e.nombre === 'Write' || e.nombre === 'Edit')));
    check('hola.txt existe con el contenido pedido', existsSync(join(sandbox, 'hola.txt')) && readFileSync(join(sandbox, 'hola.txt'), 'utf8').includes('hola capataz'));
    check('el costo quedó persistido (> 0)', (run1?.costoUsd ?? 0) > 0, `costoUsd=${run1?.costoUsd}`);
    check('los eventos tienen seq contiguo desde 1', frames1.flatMap((f) => (f.type === 'event' ? [f.row.seq] : [])).every((seq, i) => seq === i + 1));
    check('la tarea quedó en hecha', (await uow.repos.tasks.get(first.taskId))?.estado === 'hecha');
    const sessionRef = inicio1?.sessionRef;
    const binding = await uow.repos.bindings.activeFor('claude', project.id);
    check('la sesión nueva quedó vinculada al proyecto', sessionRef !== undefined && binding?.sessionRef === sessionRef, `binding=${binding?.sessionRef}`);
    console.log(`   costo: $${run1?.costoUsd?.toFixed(4)} · sesión ${sessionRef?.slice(0, 8)}\n`);

    // --- 2. Continuar la misma sesión --------------------------------------------------------------
    console.log('2. Continuar la misma sesión (resume)');
    if (sessionRef === undefined) throw new Error('sin sesión del paso 1: no se puede continuar');
    const listed = await adapter.listSessions(sandbox);
    check('listSessions encuentra la sesión creada', listed.some((s) => s.sessionRef === sessionRef), `sesiones=${listed.map((s) => s.sessionRef).join(',')}`);

    const second = await dispatch({ sessionRef, prompt: '¿Qué texto contiene el archivo hola.txt que creaste? Respondé solamente con ese texto, sin comillas.' });
    const frames2 = await stream(second.runId);
    const events2 = payloads(frames2);
    const run2 = lastRun(frames2);
    const answer = events2.filter((e): e is Extract<RunEvent, { tipo: 'texto' }> => e.tipo === 'texto').map((e) => e.texto).join(' ');
    check('el segundo run terminó ok', run2?.estado === 'ok', `estado=${run2?.estado} error=${run2?.error}`);
    check('continuó EXACTAMENTE la misma sesión', events2.find((e) => e.tipo === 'inicio')?.tipo === 'inicio' && (events2.find((e): e is Extract<RunEvent, { tipo: 'inicio' }> => e.tipo === 'inicio'))?.sessionRef === sessionRef);
    check('conserva el contexto de la conversación anterior', /hola capataz/i.test(answer), `respuesta="${answer.slice(0, 120)}"`);
    console.log(`   costo: $${run2?.costoUsd?.toFixed(4)}\n`);

    // --- 3. Cancelación real -----------------------------------------------------------------------
    console.log('3. Cancelación real de un run en curso');
    const third = await dispatch({ prompt: 'Escribí una lista numerada de los 150 países más grandes del mundo, con su capital y una frase sobre cada uno.', sessionRef: undefined });
    let cancelled = false;
    const frames3 = await stream(third.runId, (frame) => {
      if (!cancelled && frame.type === 'event' && frame.row.tipo === 'inicio') {
        cancelled = true;
        void fetch(`${base}/api/v1/runs/${third.runId}/cancel`, { method: 'POST' });
      }
    });
    const run3 = lastRun(frames3);
    const task3 = await uow.repos.tasks.get(third.taskId);
    check('el run quedó cancelado', run3?.estado === 'cancelado', `estado=${run3?.estado} error=${run3?.error}`);
    check('la tarea pasó a Revisión (hay trabajo parcial que mirar)', task3?.estado === 'revision', `estado=${task3?.estado}`);
    check('el proyecto quedó libre (se puede despachar de nuevo)', service.activeRunIds().length === 0);

    // --- 4. Continuar en una COPIA (fork) ------------------------------------------------------------
    console.log('\n4. Ejecutar en una copia (fork) de la sesión, sin tocar la original');
    const fourth = await dispatch({
      sessionRef,
      fork: true,
      prompt: 'Sin crear ni modificar archivos: ¿qué archivo creaste al principio de esta conversación? Respondé solo con su nombre.',
    });
    const frames4 = await stream(fourth.runId);
    const events4 = payloads(frames4);
    const run4 = lastRun(frames4);
    const inicio4 = events4.find((e): e is Extract<RunEvent, { tipo: 'inicio' }> => e.tipo === 'inicio');
    const answer4 = events4.filter((e): e is Extract<RunEvent, { tipo: 'texto' }> => e.tipo === 'texto').map((e) => e.texto).join(' ');
    check('el run en copia terminó ok', run4?.estado === 'ok', `estado=${run4?.estado} error=${run4?.error}`);
    check('usó una sesión DISTINTA de la original (es una copia)', inicio4 !== undefined && inicio4.sessionRef !== sessionRef, `copia=${inicio4?.sessionRef} original=${sessionRef}`);
    check('la copia conserva el contexto de la original', /hola\.txt/i.test(answer4), `respuesta="${answer4.slice(0, 120)}"`);
    check('el vínculo del proyecto sigue apuntando a la sesión ORIGINAL', (await uow.repos.bindings.activeFor('claude', project.id))?.sessionRef === sessionRef);

    // --- 5. Cola real: dos tareas del mismo proyecto, una a la vez ------------------------------------
    console.log('\n5. Cola real: dos tareas encoladas en el mismo proyecto corren de a una, en orden');
    const paso = { agentId: 'claude', rol: 'directo', modelo: 'haiku', esfuerzo: 'low', budgetUsd: 0.5 };
    const post = (path: string, body?: unknown) =>
      fetch(`${base}/api/v1${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const ids: string[] = [];
    for (const [archivo, texto] of [['cola1.txt', 'uno'], ['cola2.txt', 'dos']] as const) {
      const response = await post('/tasks', {
        projectId: project.id,
        titulo: `Crear ${archivo}`,
        descripcion: `Creá en el directorio actual un archivo llamado ${archivo} cuyo contenido sea exactamente: ${texto}. Después respondé solo: listo.`,
        paso: { ...paso, rol: 'implementar' },
      });
      ids.push(((await response.json()) as { id: string }).id);
    }
    await runtime.settings.update({ colaPausada: true }); // se encolan ambas ANTES de que la cola arranque
    for (const id of ids) {
      await post(`/tasks/${id}/transition`, { to: 'lista' });
      await post(`/tasks/${id}/transition`, { to: 'encolada' });
    }
    const queued = (await (await fetch(`${base}/api/v1/queue`)).json()) as { pausada: boolean; esperando: Array<{ razon: string }> };
    check('con la cola pausada ambas quedan esperando', queued.pausada && queued.esperando.length === 2, `esperando=${queued.esperando.length}`);
    await runtime.settings.update({ colaPausada: false });

    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      const states = await Promise.all(ids.map(async (id) => (await uow.repos.tasks.get(id))?.estado));
      if (states.every((e) => e === 'hecha' || e === 'fallida' || e === 'revision')) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const [t1, t2] = await Promise.all(ids.map((id) => uow.repos.tasks.get(id)));
    const [r1, r2] = await Promise.all(ids.map(async (id) => (await uow.repos.runs.listByTask(id))[0]));
    check('las dos tareas terminaron hechas, sin intervención', t1?.estado === 'hecha' && t2?.estado === 'hecha', `estados=${t1?.estado},${t2?.estado} errores=${r1?.error ?? ''}|${r2?.error ?? ''}`);
    check('los archivos existen con su contenido', existsSync(join(sandbox, 'cola1.txt')) && existsSync(join(sandbox, 'cola2.txt')) && readFileSync(join(sandbox, 'cola1.txt'), 'utf8').includes('uno') && readFileSync(join(sandbox, 'cola2.txt'), 'utf8').includes('dos'));
    check('corrieron SECUENCIALMENTE (la segunda arrancó después de que terminó la primera)', r1?.endedAt != null && r2 !== undefined && r2.startedAt >= r1.endedAt, `r1.fin=${r1?.endedAt} r2.inicio=${r2?.startedAt}`);
    check('la primera en encolarse fue la primera en ejecutarse (FIFO)', r1 !== undefined && r2 !== undefined && r1.startedAt < r2.startedAt);
    check('la cola quedó vacía', ((await (await fetch(`${base}/api/v1/queue`)).json()) as { activos: unknown[]; esperando: unknown[] }).activos.length === 0);
    console.log(`   costo: $${((r1?.costoUsd ?? 0) + (r2?.costoUsd ?? 0)).toFixed(4)}`);
  } finally {
    await app.close();
    await runtime.stop();
    db.close();
    rmSync(sandbox, { recursive: true, force: true });
    // Borra las sesiones que esta prueba creó. Solo si la ruta es inequívocamente la del sandbox de esta corrida.
    if (claudeProjectDir.includes('aisd-e2e-') && existsSync(claudeProjectDir)) rmSync(claudeProjectDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length === 0 ? '✔ TODO OK' : `✘ ${failed.length} verificación(es) fallaron`} (${results.length - failed.length}/${results.length})`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error('\nLa prueba E2E abortó:', error);
  process.exit(1);
});
