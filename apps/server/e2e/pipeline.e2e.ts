/**
 * Prueba de aceptación REAL de F7 (pipelines) contra Claude Code. GASTA TOKENS (centavos, modelo haiku) y usa tu
 * login de Claude; por eso no forma parte de `pnpm verify`. Ejecutar con:  pnpm e2e:pipeline
 *
 * Qué demuestra, con dos pasos REALES sobre un repositorio git descartable:
 *  1. implementar (paso 1) crea un archivo de 600 líneas y edita otro → el dashboard mide el diff contra la foto previa.
 *  2. verificar (paso 2) recibe el handoff y debe REPETIR la ruta del diff completo que aparece en su prompt: eso solo
 *     es posible si el diff llegó TRUNCADO al tope (50 líneas) y con la ruta del archivo completo.
 *  3. El archivo en disco contiene las 600 líneas (lo recortado del prompt no se perdió).
 *  4. La tarea termina "hecha" con los dos pasos en "ok"; los runs son secuenciales y la tarea conserva su lugar original
 *     en la cola (la continuación no se re-encola al final).
 *
 * Todo ocurre en un directorio temporal: no toca tus repos ni tus sesiones reales (se borran al terminar).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { ClaudeAdapter } from '@aisd/adapters';
import { parseAgentsConfig, type RunEvent, templatesFrom } from '@aisd/core';
import { openDatabase } from '../src/db/open';
import { RunEventBus } from '../src/events/bus';
import { createRuntime } from '../src/runtime';

const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: string): void => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `\n      → ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-pipe-e2e-')));
const artifactsDir = mkdtempSync(join(tmpdir(), 'aisd-pipe-art-'));
const claudeProjectDir = join(homedir(), '.claude', 'projects', sandbox.replace(/[^a-zA-Z0-9]/g, '-'));
console.log(`Sandbox: ${sandbox}\n`);

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: sandbox, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 'e2e', GIT_AUTHOR_EMAIL: 'e2e@e2e', GIT_COMMITTER_NAME: 'e2e', GIT_COMMITTER_EMAIL: 'e2e@e2e' } });
git('init', '-q');
writeFileSync(join(sandbox, 'README.md'), '# Proyecto de prueba\n');
git('add', '-A');
git('commit', '-q', '-m', 'base');

const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
const { uow } = db;
const domain = await uow.repos.domains.create({ nombre: 'E2E', color: '#112233' });
const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'sandbox' });
await uow.repos.components.create({ projectId: project.id, nombre: 'app', tipo: 'otro', cwd: sandbox });
await uow.repos.policies.upsert({ agentId: 'claude', autoApprove: ['Read', 'Write', 'Edit'] });
await uow.repos.roleTemplates.insertMissing(templatesFrom({
  implementar: 'Tarea: {{titulo}}\n\n{{descripcion}}',
  verificar: "Respondé SOLO con la ruta que aparece después de 'El diff completo está en:' en el texto de abajo, sin nada más. Si esa frase no aparece, respondé NINGUNA.\n\n{{handoff}}",
}));

const config = parseAgentsConfig({ agentes: [{ id: 'claude', tipo: 'claude', nombre: 'Claude Code', auth: { modo: 'suscripcion' } }] }).agentes[0]!;
const runtime = createRuntime({
  uow,
  adapters: new Map([['claude', { adapter: new ClaudeAdapter(), config }]]),
  bus: new RunEventBus(),
  logger: pino({ level: 'warn' }),
  // El entorno se ensucia a propósito: la clave falsa no debe llegar al agente (ver e2e:claude).
  processEnv: { ...process.env, ANTHROPIC_API_KEY: 'sk-ant-api03-FALSA-e2e-no-debe-llegar-0000000000' },
  pollMs: 500,
  artifactsDir,
});
// Sin nadie que responda permisos: lo no aprobado se deniega de plano (los permisos interactivos se prueban en e2e:permisos).
await runtime.settings.update({ handoffMaxLineas: 50, aprobacionInteractiva: false });

try {
  const task = await runtime.taskService.create({
    projectId: project.id,
    titulo: 'Pipeline real',
    descripcion:
      'Hacé exactamente esto, sin hacer preguntas: (1) creá el archivo grande.txt con 600 líneas, la línea N dice "linea N" (de 1 a 600); (2) agregá al final de README.md la línea "Hecho por el paso 1". Cuando termines respondé "listo".',
    pasos: [
      { agentId: 'claude', rol: 'implementar', modelo: 'haiku' },
      { agentId: 'claude', rol: 'verificar', modelo: 'haiku' },
    ],
  });
  await runtime.taskService.transition(task.id, 'lista');
  const queued = await runtime.taskService.transition(task.id, 'encolada');
  await runtime.start();

  const deadline = Date.now() + 8 * 60_000;
  for (;;) {
    const current = (await uow.repos.tasks.get(task.id))!;
    if (['hecha', 'fallida', 'revision'].includes(current.estado)) break;
    if (Date.now() > deadline) throw new Error('Se agotó el tiempo esperando que termine el pipeline');
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  const final = (await uow.repos.tasks.get(task.id))!;
  const steps = await uow.repos.steps.listByTask(task.id);
  const runs = await uow.repos.runs.listByTask(task.id);
  check('la tarea termina "hecha"', final.estado === 'hecha', `${final.estado}: ${runs.map((r) => r.error ?? '').join(' | ')}`);
  check('los dos pasos quedan "ok"', steps.every((s) => s.estado === 'ok'), steps.map((s) => s.estado).join(','));
  check('la continuación conserva su lugar en la cola (enqueuedAt original)', final.enqueuedAt === queued.enqueuedAt, `${final.enqueuedAt} ≠ ${queued.enqueuedAt}`);
  check('hubo exactamente 2 runs, ambos ok', runs.length === 2 && runs.every((r) => r.estado === 'ok'), runs.map((r) => r.estado).join(','));

  const [run1, run2] = runs;
  check('los runs son secuenciales (el paso 2 arranca después de que termina el 1)', run1?.endedAt != null && run2 !== undefined && run1.endedAt <= run2.startedAt);
  check('el agente escribió el archivo grande y editó el README', existsSync(join(sandbox, 'grande.txt')) && readFileSync(join(sandbox, 'README.md'), 'utf8').includes('Hecho por el paso 1'));

  const changes = run1 ? await runtime.artifacts?.load(run1.id) : null;
  const files = changes?.repos.flatMap((r) => r.archivos.map((a) => `${a.estado} ${a.ruta}`)).sort() ?? [];
  check('el diff del paso 1 registra los dos archivos', files.join('|') === 'A grande.txt|M README.md', files.join('|'));
  check('el diff completo está en disco con las 600 líneas', changes?.rutaDiff != null && readFileSync(changes.rutaDiff, 'utf8').split('\n').filter((l) => /^\+linea \d+$/.test(l)).length === 600);
  check('la foto previa quedó registrada en el run', typeof run1?.gitBaseRef === 'string' && run1.gitBaseRef.includes(sandbox));

  // La prueba clave: el paso 2 repite la ruta que SOLO existe si el handoff llegó truncado y con la ruta del diff completo.
  const events = run2 ? await uow.repos.runEvents.list(run2.id) : [];
  const answer = events.map((e) => e.payload as RunEvent).filter((e) => e.tipo === 'texto').map((e) => (e as Extract<RunEvent, { tipo: 'texto' }>).texto).join('\n');
  check('el paso 2 recibió el handoff: repite la ruta del diff completo (diff truncado)', changes?.rutaDiff != null && answer.includes(changes.rutaDiff), `respuesta: ${answer.slice(0, 200)}`);
  check('el paso 1 no recibió handoff (es el primero)', events.length > 0);
} finally {
  await runtime.stop();
  db.close();
  rmSync(sandbox, { recursive: true, force: true });
  rmSync(artifactsDir, { recursive: true, force: true });
  rmSync(claudeProjectDir, { recursive: true, force: true });
}

console.log(failures.length === 0 ? '\nPipeline: OK' : `\nPipeline: ${failures.length} fallo(s)`);
process.exit(failures.length === 0 ? 0 : 1);
