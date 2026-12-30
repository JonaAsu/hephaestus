/**
 * Prueba de aceptación REAL del mapa del proyecto (1.33–1.34) contra Claude Code. GASTA TOKENS (centavos, modelo haiku)
 * y usa tu login de Claude; por eso no forma parte de `pnpm verify`. Ejecutar con:  pnpm e2e:mapa
 *
 * Qué demuestra, de punta a punta por la API HTTP + WebSocket reales:
 *  1. Que escanear un repo git real genera el mapa (con descripciones escritas por un modelo real) y lo guarda
 *     en la base y como archivo.
 *  2. Que una sesión NUEVA recibe en su prompt exacto el índice y la ruta del mapa completo, y que el agente lo usa.
 *  3. Que el agente puede leer el mapa completo (está fuera de su carpeta) cuando la política le aprueba `Read`.
 *  4. Que tras un commit solo se vuelve a describir lo que cambió: lo demás conserva su descripción tal cual.
 *  5. Que una sesión que CONTINÚA no recibe el mapa.
 *
 * Todo ocurre en un directorio temporal descartable (repo git propio, base en memoria, puerto libre): no toca tus repos,
 * tu servidor ni tus sesiones reales. Al final se borran el directorio y las sesiones que esta prueba creó.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pino } from 'pino';
import WebSocket from 'ws';
import { ClaudeAdapter } from '@aisd/adapters';
import { parseAgentsConfig, type Run, type RunEvent, type RunEventRow } from '@aisd/core';
import { openDatabase } from '../src/db/open';
import { RunEventBus } from '../src/events/bus';
import { buildApp } from '../src/http/app';
import { createRuntime } from '../src/runtime';

type Frame = { type: 'event'; row: RunEventRow } | { type: 'run'; run: Run };

const results: Array<{ ok: boolean; name: string }> = [];
function check(name: string, ok: boolean, detail?: string): void {
  results.push({ ok, name });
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

const body = (extra: string) => `${extra}\nexport const uno = 1;\nexport const dos = 2;\nexport const tres = 3;\nexport const cuatro = 4;\n`;
const FILES: Record<string, string> = {
  'src/carrito.ts': body('// Un carrito de compras con líneas de pedido\nexport class Carrito { total(): number { return 0; } }'),
  'src/main.ts': body("import { Carrito } from './carrito';\nimport { cobrar } from './pagos/cobro';\nexport function arrancar() { return cobrar(new Carrito()); }"),
  'src/pagos/cobro.ts': body("import { Carrito } from './../carrito';\n// Cobra un carrito y calcula el impuesto del 21 por ciento\nexport function cobrar(c: Carrito) { return c.total() * 1.21; }"),
  'src/util.ts': body('// Formatea precios con dos decimales y signo de moneda\nexport function precio(n: number) { return `$${n.toFixed(2)}`; }'),
  'db/esquema.sql': 'CREATE TABLE pedidos_tienda (id int);\nCREATE TABLE lineas_pedido (id int);\n',
};

async function main(): Promise<void> {
  const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-e2e-mapa-')));
  const mapsDir = join(sandbox, '.mapas-fuera-del-repo');
  const repoDir = join(sandbox, 'tienda-demo');
  const claudeProjectDir = join(homedir(), '.claude', 'projects', repoDir.replace(/[^a-zA-Z0-9]/g, '-'));
  console.log(`Sandbox: ${sandbox}\n`);

  const git = (...args: string[]): string =>
    execFileSync('git', args, { cwd: repoDir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  const write = (rel: string, content: string): void => {
    mkdirSync(dirname(join(repoDir, rel)), { recursive: true });
    writeFileSync(join(repoDir, rel), content);
  };
  mkdirSync(repoDir, { recursive: true });
  git('init', '-q');
  for (const [rel, content] of Object.entries(FILES)) write(rel, content);
  git('add', '-A');
  git('commit', '-q', '-m', 'base');

  const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
  const { uow } = db;
  const domain = await uow.repos.domains.create({ nombre: 'E2E', color: '#112233' });
  const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'sandbox' });
  const component = await uow.repos.components.create({ projectId: project.id, nombre: 'tienda', tipo: 'api', cwd: repoDir });
  await uow.repos.policies.upsert({ agentId: 'claude', autoApprove: ['Read'] });

  const config = parseAgentsConfig({ agentes: [{ id: 'claude', tipo: 'claude', nombre: 'Claude Code', auth: { modo: 'suscripcion' } }] }).agentes[0]!;
  const adapter = new ClaudeAdapter();
  const adapters = new Map([['claude', { adapter, config }]]);
  const bus = new RunEventBus();
  const logger = pino({ level: 'warn' });
  const runtime = createRuntime({ uow, adapters, bus, logger, processEnv: process.env, pollMs: 500, mapsDir });
  await runtime.settings.update({ aprobacionInteractiva: false, mapaProyecto: true, mapaDescripciones: true, mejoraAgente: 'claude', mejoraAgenteModelo: 'haiku' });

  const port = await freePort();
  const app = await buildApp({
    uow,
    adapters,
    runService: runtime.runService,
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

  // Guarda de seguridad: lo único que existe en este servidor es el sandbox.
  const projects = (await (await fetch(`${base}/api/v1/projects`)).json()) as Array<{ nombre: string; componentes: Array<{ cwd: string }> }>;
  if (projects.length !== 1 || projects[0]!.nombre !== 'sandbox' || projects[0]!.componentes.some((c) => !c.cwd.startsWith(sandbox))) throw new Error('el servidor de la prueba no es el sandbox: abortando antes de ejecutar nada');

  const api = async <T>(method: string, path: string, payload?: unknown): Promise<T> => {
    const response = await fetch(`${base}/api/v1${path}`, { method, headers: { 'content-type': 'application/json' }, body: payload === undefined ? undefined : JSON.stringify(payload) });
    if (!response.ok) throw new Error(`${method} ${path} devolvió ${response.status}: ${await response.text()}`);
    return (await response.json()) as T;
  };
  const dispatch = (extra: Record<string, unknown>) => api<{ taskId: string; runId: string }>('POST', '/dispatch', { projectId: project.id, agentId: 'claude', modelo: 'haiku', esfuerzo: 'low', budgetUsd: 0.5, ...extra });
  const stream = (runId: string) =>
    new Promise<Frame[]>((resolve, reject) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/runs/${runId}`);
      const frames: Frame[] = [];
      socket.on('message', (data) => frames.push(JSON.parse(data.toString()) as Frame));
      socket.on('close', () => resolve(frames));
      socket.on('error', reject);
    });
  const events = (frames: Frame[]): RunEvent[] => frames.flatMap((f) => (f.type === 'event' ? [f.row.payload as RunEvent] : []));
  const textOf = (frames: Frame[]): string => events(frames).filter((e): e is Extract<RunEvent, { tipo: 'texto' }> => e.tipo === 'texto').map((e) => e.texto).join(' ');
  const lastRun = (frames: Frame[]): Run | undefined => frames.findLast((f) => f.type === 'run')?.run as Run | undefined;

  let cost = 0;
  try {
    // --- 1. Mapa con descripciones reales -----------------------------------------------------------
    console.log('1. Escaneo real + descripciones escritas por un modelo real');
    const t0 = Date.now();
    const generated = await api<{ maps: Array<{ componentId: string; archivos: number; descritos: number }>; errores: unknown[]; avisos: string[] }>('POST', `/projects/${project.id}/mapa`, {});
    console.log(`   tardó ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    check('se generó el mapa sin errores ni avisos', generated.maps.length === 1 && generated.errores.length === 0 && generated.avisos.length === 0, JSON.stringify(generated));
    check('el escaneo vio los 5 archivos', generated.maps[0]?.archivos === 5, `archivos=${generated.maps[0]?.archivos}`);
    const stored = await uow.repos.projectMaps.get(component.id);
    const descs = stored?.descripciones ?? {};
    for (const [path, d] of Object.entries(descs)) console.log(`   · ${path}: ${d.d}`);
    check('el modelo describió los 4 archivos de código (el .sql no)', Object.keys(descs).sort().join(',') === 'src/carrito.ts,src/main.ts,src/pagos/cobro.ts,src/util.ts', Object.keys(descs).join(','));
    check('las descripciones son de una línea y de 160 caracteres como máximo', Object.values(descs).every((d) => d.d !== '' && d.d.length <= 160 && !d.d.includes('\n')));
    check('la descripción de cobro.ts habla del cobro o del impuesto (el modelo leyó el archivo)', /cobr|impuesto|21|total/i.test(descs['src/pagos/cobro.ts']?.d ?? ''), descs['src/pagos/cobro.ts']?.d);
    const file = join(mapsDir, `${component.id}.md`);
    check('el mapa completo se escribió como archivo FUERA del repo', existsSync(file) && !file.startsWith(repoDir));
    const full = existsSync(file) ? readFileSync(file, 'utf8') : '';
    check('el mapa completo trae las tablas SQL y lo que importa cada archivo', full.includes('pedidos_tienda') && full.includes('lineas_pedido') && /main\.ts — .*usa src\/carrito\.ts/.test(full));
    check('el repo del usuario quedó intacto (sin archivos nuevos ni cambios)', git('status', '--porcelain').trim() === '');
    const status = await api<{ componentes: Array<{ vigente: boolean; map: { descritos: number } | null }> }>('GET', `/projects/${project.id}/mapa`);
    check('el estado dice «al día» y cuántos están descriptos', status.componentes[0]?.vigente === true && status.componentes[0].map?.descritos === 4);

    // --- 2. Sesión nueva: el prompt exacto lleva el índice y la ruta ---------------------------------
    console.log('\n2. Una sesión NUEVA recibe el índice y la ruta del mapa completo');
    const first = await dispatch({ prompt: 'No uses ninguna herramienta. En este prompt hay una sección «Mapa del código». Respondé en una sola línea: la ruta del archivo que figura como el más importado, y después la ruta del mapa completo.' });
    const frames1 = await stream(first.runId);
    const run1 = lastRun(frames1);
    const answer1 = textOf(frames1);
    cost += run1?.costoUsd ?? 0;
    check('el run terminó ok', run1?.estado === 'ok', `estado=${run1?.estado} error=${run1?.error}`);
    check('el prompt EXACTO que recibió el agente incluye «## Mapa del código» con el índice', (run1?.prompt ?? '').includes('## Mapa del código') && (run1?.prompt ?? '').includes('# Mapa de tienda'));
    check('y la ruta del mapa completo', (run1?.prompt ?? '').includes(`Mapa completo de tienda: ${file}`));
    check('el índice del prompt trae las descripciones de los más importados', /src\/carrito\.ts \(2\) — \S+/.test(run1?.prompt ?? ''));
    check('el prompt NO trae el detalle del mapa completo (eso lo lee el agente si lo necesita)', !(run1?.prompt ?? '').includes('pedidos_tienda'));
    check('el agente usó el índice: nombró carrito.ts como el más importado', /carrito\.ts/.test(answer1), `respuesta="${answer1.slice(0, 160)}"`);
    check('y devolvió la ruta del mapa completo', answer1.includes(file) || answer1.includes('.mapas-fuera-del-repo'), `respuesta="${answer1.slice(0, 160)}"`);
    const sessionRef = events(frames1).find((e): e is Extract<RunEvent, { tipo: 'inicio' }> => e.tipo === 'inicio')?.sessionRef;
    console.log(`   costo: $${run1?.costoUsd?.toFixed(4)}\n`);

    // --- 3. El agente lee el mapa completo ---------------------------------------------------------------
    console.log('3. El agente lee el mapa completo (fuera de su carpeta) cuando le hace falta');
    const third = await dispatch({ sessionRef: undefined, prompt: 'Para esto necesitás el mapa completo: leé el archivo cuya ruta figura en «Mapa completo de tienda» y respondé SOLO los nombres de las tablas SQL que ahí aparecen, separados por coma.' });
    const frames3 = await stream(third.runId);
    const run3 = lastRun(frames3);
    const answer3 = textOf(frames3);
    cost += run3?.costoUsd ?? 0;
    check('el run terminó ok', run3?.estado === 'ok', `estado=${run3?.estado} error=${run3?.error}`);
    check('usó la herramienta Read sobre el mapa', events(frames3).some((e) => e.tipo === 'herramienta' && e.nombre === 'Read' && e.detalle.includes('.mapas-fuera-del-repo')), events(frames3).filter((e) => e.tipo === 'herramienta').map((e) => `${(e as { nombre: string }).nombre}:${(e as { detalle: string }).detalle}`).join(' | '));
    check('respondió con las dos tablas del mapa completo', answer3.includes('pedidos_tienda') && answer3.includes('lineas_pedido'), `respuesta="${answer3.slice(0, 160)}"`);
    console.log(`   costo: $${run3?.costoUsd?.toFixed(4)}\n`);

    // --- 4. Un commit: solo se vuelve a describir lo que cambió -----------------------------------------
    console.log('4. Tras un commit solo se vuelve a describir lo que cambió');
    const before = { ...(await uow.repos.projectMaps.get(component.id))!.descripciones };
    write('src/util.ts', body('// Formatea fechas en formato corto día/mes/año\nexport function fecha(d: Date) { return d.toLocaleDateString(); }'));
    git('add', '-A');
    git('commit', '-q', '-m', 'util pasa a fechas');
    const stale = await api<{ componentes: Array<{ vigente: boolean }> }>('GET', `/projects/${project.id}/mapa`);
    check('tras el commit el mapa figura «desactualizado»', stale.componentes[0]?.vigente === false);
    const regenerated = await api<{ errores: unknown[]; avisos: string[] }>('POST', `/projects/${project.id}/mapa`, {});
    const after = (await uow.repos.projectMaps.get(component.id))!.descripciones;
    check('se regeneró sin errores', regenerated.errores.length === 0 && regenerated.avisos.length === 0, JSON.stringify(regenerated));
    check('los archivos sin cambios conservan su descripción EXACTA (no se volvieron a pedir)', ['src/carrito.ts', 'src/main.ts', 'src/pagos/cobro.ts'].every((p) => after[p]?.d === before[p]?.d));
    check('el archivo que cambió tiene una descripción NUEVA, que habla de fechas', after['src/util.ts']?.d !== before['src/util.ts']?.d && /fecha|d[ií]a|formato/i.test(after['src/util.ts']?.d ?? ''), after['src/util.ts']?.d);
    console.log(`   util.ts antes: ${before['src/util.ts']?.d}\n   util.ts ahora: ${after['src/util.ts']?.d}\n`);

    // --- 5. Una sesión que continúa no recibe el mapa ---------------------------------------------------
    console.log('5. Una sesión que CONTINÚA no recibe el mapa');
    if (sessionRef === undefined) throw new Error('sin sesión del paso 2');
    const fifth = await dispatch({ sessionRef, prompt: 'Respondé solamente la palabra: listo.' });
    const frames5 = await stream(fifth.runId);
    const run5 = lastRun(frames5);
    cost += run5?.costoUsd ?? 0;
    check('el run terminó ok', run5?.estado === 'ok', `estado=${run5?.estado} error=${run5?.error}`);
    check('su prompt NO lleva el mapa (esa sesión ya lo tiene)', !(run5?.prompt ?? '').includes('## Mapa del código'));
    console.log(`\n   costo total de los runs del agente: $${cost.toFixed(4)} (más las descripciones, con haiku)`);
  } finally {
    await app.close();
    await runtime.stop();
    db.close();
    rmSync(sandbox, { recursive: true, force: true });
    // Borra las sesiones que esta prueba creó. Solo si la ruta es inequívocamente la del sandbox de esta corrida.
    if (claudeProjectDir.includes('aisd-e2e-mapa-') && existsSync(claudeProjectDir)) rmSync(claudeProjectDir, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${failed.length === 0 ? '✔ TODO OK' : `✘ ${failed.length} verificación(es) fallaron`} (${results.length - failed.length}/${results.length})`);
  process.exit(failed.length === 0 ? 0 : 1);
}

main().catch((error: unknown) => {
  console.error('\nLa prueba E2E abortó:', error);
  process.exit(1);
});
