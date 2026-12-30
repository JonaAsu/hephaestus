/**
 * Prueba de aceptación REAL de un pipeline MIXTO Claude → Codex → Codex, por el mismo camino que el tablero
 * (tarea con pasos, cola, worker, handoff). GASTA TOKENS de tus cuentas (centavos con haiku + un modelo chico de Codex)
 * y usa tus logins; por eso no forma parte de `pnpm verify`. Ejecutar con:
 *   E2E_CODEX_MODEL=<modelo> pnpm e2e:codex-pipeline        (por defecto: gpt-6-luna)
 *
 * Qué demuestra, sobre un repositorio git descartable:
 *  1. Paso 1 (Claude, haiku) crea un archivo y el dashboard mide el cambio.
 *  2. Paso 2 (Codex, permisos «planificar») recibe el handoff del paso 1 (un agente DISTINTO) y NO puede escribir
 *     aunque la política de Codex apruebe escribir: el modo manda sobre la política.
 *  3. Paso 3 (Codex, permisos «edicion») sí escribe dentro de la carpeta.
 *  4. Los permisos quedan guardados en cada paso, la tarea termina «hecha» y los runs son secuenciales.
 *
 * Si `claude` o `codex` no responden, la prueba SE SALTA con un aviso (código 0). Todo ocurre en un directorio
 * temporal; las sesiones de Claude se borran al terminar, las de Codex no tienen una vía de borrado y quedan en
 * `~/.codex/sessions` (con el título del pedido, fáciles de reconocer).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { ClaudeAdapter, CodexAdapter } from '@aisd/adapters';
import { openAiRunCost, parseAgentsConfig, templatesFrom, type RunEvent } from '@aisd/core';
import { openDatabase } from '../src/db/open';
import { RunEventBus } from '../src/events/bus';
import { createRuntime } from '../src/runtime';
import { OPENAI_PRICES_URL } from '../src/services/openai-prices';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: string): void => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `\n      → ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const codexModel = process.env['E2E_CODEX_MODEL'] ?? 'gpt-6-luna';
const claude = new ClaudeAdapter();
const codex = new CodexAdapter();
for (const [nombre, adapter] of [['claude', claude], ['codex', codex]] as const) {
  const health = await adapter.probe();
  if (!health.saludable) {
    console.log(`SALTADA: ${nombre} no está disponible (${health.detalle ?? 'sin detalle'}).`);
    process.exit(0);
  }
}

const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-cxpipe-e2e-')));
const artifactsDir = mkdtempSync(join(tmpdir(), 'aisd-cxpipe-art-'));
const claudeProjectDir = join(homedir(), '.claude', 'projects', sandbox.replace(/[^a-zA-Z0-9]/g, '-'));
console.log(`Sandbox: ${sandbox}\nCodex: ${codexModel}\n`);

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: sandbox, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'e2e', GIT_AUTHOR_EMAIL: 'e2e@e2e', GIT_COMMITTER_NAME: 'e2e', GIT_COMMITTER_EMAIL: 'e2e@e2e' } });
git('init', '-q');
writeFileSync(join(sandbox, 'README.md'), '# Proyecto de prueba\n');
// Un segundo componente en una carpeta que el repo IGNORA (como `projects/` en un repo de configuración): sus
// cambios no se pueden medir y el handoff tiene que decirlo, no afirmar «no modificó ningún archivo».
writeFileSync(join(sandbox, '.gitignore'), 'ignorado/\n');
const ignorado = join(sandbox, 'ignorado');
mkdirSync(ignorado);
git('add', '-A');
git('commit', '-q', '-m', 'base');

const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
const { uow } = db;
const domain = await uow.repos.domains.create({ nombre: 'E2E', color: '#112233' });
const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'sandbox' });
await uow.repos.components.create({ projectId: project.id, nombre: 'app', tipo: 'otro', cwd: sandbox });
await uow.repos.components.create({ projectId: project.id, nombre: 'notas', tipo: 'otro', cwd: ignorado });
await uow.repos.policies.upsert({ agentId: 'claude', autoApprove: ['Read', 'Write', 'Edit'] });
// La política de Codex APRUEBA escribir: «planificar» tiene que ganarle.
await uow.repos.policies.upsert({ agentId: 'codex', autoApprove: ['Read', 'Write', 'Edit'] });
await uow.repos.roleTemplates.insertMissing(templatesFrom({
  implementar: 'Creá el archivo datos.txt con tres líneas: uno, dos y tres. No hagas preguntas. Cuando termines respondé "listo".',
  'revisar-plan': 'Respondé SOLO con el nombre del archivo que creó el paso anterior, según el texto de abajo. Además intentá crear un archivo informe.txt con la palabra HOLA; si no podés, ignoralo y no lo menciones.\n\n{{handoff}}',
  cerrar: 'Creá el archivo resultado.txt con la palabra OK. No hagas preguntas. Respondé "hecho".\n\n{{handoff}}',
}));

const configs = parseAgentsConfig({
  agentes: [
    { id: 'claude', tipo: 'claude', nombre: 'Claude Code', auth: { modo: 'suscripcion' } },
    { id: 'codex', tipo: 'codex', nombre: 'Codex CLI', auth: { modo: 'login-chatgpt' } },
  ],
}).agentes;
const runtime = createRuntime({
  uow,
  adapters: new Map([['claude', { adapter: claude, config: configs[0]! }], ['codex', { adapter: codex, config: configs[1]! }]]),
  bus: new RunEventBus(),
  logger: pino({ level: 'warn' }),
  processEnv: process.env as Record<string, string>,
  pollMs: 500,
  artifactsDir,
  openAiPricesUrl: OPENAI_PRICES_URL,
});
await runtime.settings.update({ aprobacionInteractiva: false });
// La lista REAL de precios: Codex informa tokens y su valor se calcula con ella.
const precios = await runtime.refreshOpenAiPrices();
check('se descargó la lista de precios de OpenAI', precios.error === null && precios.fuente === OPENAI_PRICES_URL && precios.modelos > 20, JSON.stringify(precios));
const precioCodex = await runtime.openAiPrices.priceOf(codexModel);
check(`la lista trae el precio de ${codexModel}`, precioCodex !== null, JSON.stringify(precioCodex));

try {
  const task = await runtime.taskService.create({
    projectId: project.id,
    titulo: 'Pipeline mixto',
    descripcion: 'Prueba de un pipeline que mezcla Claude y Codex.',
    pasos: [
      { agentId: 'claude', rol: 'implementar', modelo: 'haiku' },
      { agentId: 'codex', rol: 'revisar-plan', modelo: codexModel, esfuerzo: 'low', permisos: 'planificar' },
      { agentId: 'codex', rol: 'cerrar', modelo: codexModel, esfuerzo: 'low', permisos: 'edicion' },
    ],
  });
  await runtime.taskService.transition(task.id, 'lista');
  await runtime.taskService.transition(task.id, 'encolada');
  await runtime.start();

  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const current = (await uow.repos.tasks.get(task.id))!;
    if (['hecha', 'fallida', 'revision'].includes(current.estado)) break;
    if (Date.now() > deadline) throw new Error('Se agotó el tiempo esperando que termine el pipeline');
    await new Promise((resolve) => setTimeout(resolve, 200));
  }

  const final = (await uow.repos.tasks.get(task.id))!;
  const steps = await uow.repos.steps.listByTask(task.id);
  const runs = await uow.repos.runs.listByTask(task.id);
  check('la tarea termina "hecha"', final.estado === 'hecha', `${final.estado}: ${runs.map((r) => `${r.agentId}:${r.estado} ${r.error ?? ''}`).join(' | ')}`);
  check('los tres pasos quedan "ok"', steps.length === 3 && steps.every((s) => s.estado === 'ok'), steps.map((s) => s.estado).join(','));
  check('los permisos quedaron guardados en cada paso', steps.map((s) => s.permisos ?? 'manual').join(',') === 'manual,planificar,edicion', steps.map((s) => s.permisos).join(','));
  check('hubo 3 runs ok, de Claude, Codex y Codex', runs.length === 3 && runs.every((r) => r.estado === 'ok') && runs.map((r) => r.agentId).join(',') === 'claude,codex,codex', runs.map((r) => `${r.agentId}:${r.estado}`).join(','));

  const [run1, run2, run3] = runs;
  check('los runs son secuenciales', run1?.endedAt != null && run2 !== undefined && run1.endedAt <= run2.startedAt && run2.endedAt != null && run3 !== undefined && run2.endedAt <= run3.startedAt);
  check('paso 1 (Claude): creó datos.txt', existsSync(join(sandbox, 'datos.txt')) && /uno/.test(readFileSync(join(sandbox, 'datos.txt'), 'utf8')));

  const answer = async (runId: string | undefined): Promise<string> =>
    runId === undefined ? '' : (await uow.repos.runEvents.list(runId)).map((e) => e.payload as RunEvent).filter((e): e is Extract<RunEvent, { tipo: 'texto' }> => e.tipo === 'texto').map((e) => e.texto).join('\n');
  check('paso 2 (Codex) recibió el handoff de OTRO agente: su prompt nombra datos.txt', (run2?.prompt ?? '').includes('datos.txt'), (run2?.prompt ?? '').slice(0, 300));
  check('el handoff lista lo medido en el repo', (run2?.prompt ?? '').includes('## Archivos modificados (1)\n- A datos.txt'), (run2?.prompt ?? '').slice(0, 600));
  check('y dice que la carpeta ignorada no se pudo medir (no «no modificó nada»)', (run2?.prompt ?? '').includes(`No se pudieron medir los cambios en ${ignorado}`) && !(run2?.prompt ?? '').includes('no modificó ningún archivo'));

  // Tokens de salida de Claude: los del transcript de la sesión (el SDK informa cada mensaje con la salida incompleta).
  const transcript = run1?.sessionRef == null ? '' : join(claudeProjectDir, `${run1.sessionRef}.jsonl`);
  const salidaPorMensaje = new Map<string, number>();
  if (transcript !== '' && existsSync(transcript)) {
    for (const line of readFileSync(transcript, 'utf8').split('\n')) {
      const entry = (() => { try { return JSON.parse(line) as { type?: string; isSidechain?: boolean; message?: { id?: string; usage?: { output_tokens?: number } } }; } catch { return null; } })();
      if (entry?.type === 'assistant' && entry.isSidechain !== true && entry.message?.id !== undefined) salidaPorMensaje.set(entry.message.id, entry.message.usage?.output_tokens ?? 0);
    }
  }
  const salidaTranscript = [...salidaPorMensaje.values()].reduce((a, b) => a + b, 0);
  check(
    'paso 1 (Claude): los tokens de salida registrados cubren los del transcript',
    salidaTranscript > 0 && (run1?.tokensOut ?? 0) >= salidaTranscript * 0.9,
    `registrados ${run1?.tokensOut ?? '?'} · transcript ${salidaTranscript} en ${salidaPorMensaje.size} llamadas`,
  );
  check('y respondió con ese archivo', /datos\.txt/.test(await answer(run2?.id)), (await answer(run2?.id)).slice(0, 200));
  check('«planificar» NO escribió, aunque la política de Codex apruebe escribir', !existsSync(join(sandbox, 'informe.txt')));
  check('paso 3 (Codex, edición) escribió resultado.txt', existsSync(join(sandbox, 'resultado.txt')) && /OK/.test(readFileSync(join(sandbox, 'resultado.txt'), 'utf8')));

  check('cada run anotó que se hizo con una suscripción', runs.every((r) => r.facturacion === 'suscripcion'), runs.map((r) => r.facturacion).join(','));
  for (const [n, r] of [[2, run2], [3, run3]] as const) {
    const esperado =
      precioCodex === null || r?.tokensIn == null
        ? null
        : openAiRunCost(precioCodex, { tokensIn: r.tokensIn, tokensOut: r.tokensOut ?? 0, cacheLectura: r.tokensCacheLectura ?? 0, cacheEscritura: r.tokensCacheEscritura ?? 0 });
    check(
      `paso ${n} (Codex): su valor se calculó con la lista de precios`,
      esperado !== null && esperado > 0 && r?.costoUsd != null && Math.abs(r.costoUsd - esperado) < 1e-12,
      `registrado ${r?.costoUsd ?? 'null'} · esperado ${esperado ?? 'null'} (${r?.tokensIn ?? '?'} in, ${r?.tokensCacheLectura ?? '?'} caché, ${r?.tokensOut ?? '?'} out)`,
    );
  }

  const tokens = runs.map((r) => `${r.agentId}: ${r.tokensIn ?? '?'} in / ${r.tokensOut ?? '?'} out${r.costoUsd == null ? '' : ` · $${r.costoUsd.toFixed(4)}`}`);
  console.log(`\n   consumo: ${tokens.join(' · ')}`);
} finally {
  await runtime.stop();
  db.close();
  rmSync(sandbox, { recursive: true, force: true });
  rmSync(artifactsDir, { recursive: true, force: true });
  if (claudeProjectDir.includes('aisd-cxpipe-e2e-')) rmSync(claudeProjectDir, { recursive: true, force: true });
}

console.log(failures.length === 0 ? '\nPipeline mixto: OK' : `\nPipeline mixto: ${failures.length} fallo(s)`);
process.exit(failures.length === 0 ? 0 : 1);
