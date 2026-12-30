/**
 * Prueba de aceptación REAL de Codex CLI / Qwen Code / OpenCode. GASTA TOKENS de tu cuenta (salvo un modelo local),
 * por eso no forma parte de `pnpm verify`. Ejecutar con:
 *   E2E_MODEL=<id> pnpm e2e:codex
 *   E2E_MODEL=<id> pnpm e2e:qwen
 *   E2E_MODEL=<id> E2E_PROVIDER=<proveedor> [E2E_BASE_URL=<url>] [E2E_ENV_KEY=<VARIABLE>] pnpm e2e:opencode
 *     p. ej. DeepSeek: E2E_PROVIDER=deepseek E2E_ENV_KEY=DEEPSEEK_API_KEY E2E_MODEL=deepseek-flash
 *          Ollama:   E2E_PROVIDER=ollama E2E_BASE_URL=http://localhost:11434/v1 E2E_MODEL=qwen3-coder:30b
 *
 * Si el CLI no está instalado o no responde, la prueba SE SALTA con un aviso (código 0): no inventa un éxito
 * ni un fallo. Con el CLI presente verifica, en un directorio temporal descartable: despacho con edición de un
 * archivo, continuar la misma sesión (resume) y cancelación de un run en curso.
 */
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pino } from 'pino';
import { CodexAdapter, OPENAI_COMPATIBLE_PACKAGE, OpenCodeAdapter, QwenAdapter } from '@aisd/adapters';
import { buildAgentEnv, parseAgentsConfig, type AgentAdapter } from '@aisd/core';
import { openDatabase } from '../src/db/open';
import { RunEventBus } from '../src/events/bus';
import { createRuntime } from '../src/runtime';

const kind = process.argv[2];
if (kind !== 'codex' && kind !== 'qwen' && kind !== 'opencode') {
  console.error('Uso: tsx e2e/cli-agent.e2e.ts <codex|qwen|opencode>');
  process.exit(2);
}
const modelo = process.env['E2E_MODEL'];
if (modelo === undefined || modelo === '') {
  console.error(`Falta E2E_MODEL (p. ej. E2E_MODEL=<modelo> pnpm e2e:${kind}).`);
  process.exit(2);
}

const failures: string[] = [];
const check = (name: string, ok: boolean, detail?: string): void => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${!ok && detail ? `\n      → ${detail}` : ''}`);
  if (!ok) failures.push(name);
};

const provider = process.env['E2E_PROVIDER'];
const baseURL = process.env['E2E_BASE_URL'];
const envKey = process.env['E2E_ENV_KEY'];
if (kind === 'opencode' && (provider === undefined || provider === '')) {
  console.error('Falta E2E_PROVIDER (p. ej. deepseek u ollama).');
  process.exit(2);
}
const adapter: AgentAdapter =
  kind === 'codex'
    ? new CodexAdapter()
    : kind === 'qwen'
      ? new QwenAdapter()
      : new OpenCodeAdapter({
          provider: provider!,
          ...(baseURL === undefined ? {} : { baseURL, providerBlock: { package: OPENAI_COMPATIBLE_PACKAGE, settings: { baseURL, ...(envKey === undefined ? {} : { apiKey: `{env:${envKey}}` }) }, models: { [modelo]: { name: modelo } } } }),
        });
const health = await adapter.probe();
if (!health.saludable) {
  console.log(`SALTADA: ${kind} no está disponible (${health.detalle ?? 'sin detalle'}). Instalalo e iniciá sesión para correr esta prueba.`);
  process.exit(0);
}
console.log(`${kind} ${health.version ?? ''}  modelo=${modelo}\n`);

const sandbox = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-e2e-')));
const db = openDatabase({ driver: 'sqlite', url: ':memory:' });
const { uow } = db;
const domain = await uow.repos.domains.create({ nombre: 'E2E', color: '#112233' });
const project = await uow.repos.projects.create({ domainId: domain.id, nombre: 'sandbox' });
await uow.repos.components.create({ projectId: project.id, nombre: 'app', tipo: 'otro', cwd: sandbox });
await uow.repos.policies.upsert({ agentId: kind, autoApprove: ['Read', 'Write', 'Edit'] });

const config = parseAgentsConfig({
  agentes: [{ id: kind, tipo: kind, nombre: kind, auth: envKey === undefined ? {} : { modo: 'api-key', envKey }, ...(kind === 'opencode' ? { runner: { provider } } : {}) }],
}).agentes[0]!;
const runtime = createRuntime({
  uow,
  adapters: new Map([[kind, { adapter, config }]]),
  bus: new RunEventBus(),
  logger: pino({ level: 'warn' }),
  processEnv: process.env as Record<string, string>,
  pollMs: 500,
});

try {
  // 1. Despacho con edición de archivo.
  const first = await runtime.runService.startDirect({ projectId: project.id, agentId: kind, prompt: 'Creá un archivo llamado hola.txt que contenga exactamente la palabra: AZUL', modelo });
  await runtime.runService.drain();
  const run1 = (await uow.repos.runs.get(first.runId))!;
  check('el run termina en ok', run1.estado === 'ok', `${run1.estado}: ${run1.error ?? ''}`);
  check('informó la sesión real', typeof run1.sessionRef === 'string' && run1.sessionRef.length > 0);
  const file = join(sandbox, 'hola.txt');
  check('el agente escribió el archivo pedido', existsSync(file) && readFileSync(file, 'utf8').includes('AZUL'));
  const tipos = (await uow.repos.runEvents.list(first.runId)).map((e) => e.tipo);
  check('la secuencia de eventos cumple el contrato', tipos[0] === 'inicio' && tipos.at(-1) === 'fin' && tipos.filter((t) => t === 'fin').length === 1, tipos.join(','));

  // 2. Continuar la misma sesión.
  if (run1.sessionRef !== null) {
    const second = await runtime.runService.startDirect({ projectId: project.id, agentId: kind, prompt: '¿Qué palabra escribiste en hola.txt? Respondé solo la palabra.', modelo, sessionRef: run1.sessionRef });
    await runtime.runService.drain();
    const run2 = (await uow.repos.runs.get(second.runId))!;
    check('resume: termina ok y conserva el contexto', run2.estado === 'ok' && /azul/i.test(run2.resumen ?? ''), `${run2.estado}: ${run2.resumen ?? run2.error ?? ''}`);
    check('resume: sigue en la misma sesión', run2.sessionRef === run1.sessionRef, `${run2.sessionRef} ≠ ${run1.sessionRef}`);
  }

  // 3. Cancelación en curso.
  const third = await runtime.runService.startDirect({ projectId: project.id, agentId: kind, prompt: 'Contá del 1 al 500, un número por línea, ejecutando `sleep 1` entre cada uno.', modelo });
  await new Promise((resolve) => setTimeout(resolve, 8_000));
  await runtime.runService.cancel(third.runId, 'e2e');
  await runtime.runService.drain();
  check('cancelar: el run queda cancelado', (await uow.repos.runs.get(third.runId))!.estado === 'cancelado');

  // 4. Listado de sesiones propias.
  const sessions = await adapter.listSessions(sandbox);
  check('listSessions ve la sesión creada', sessions.some((s) => s.sessionRef === run1.sessionRef), `${sessions.length} sesiones`);

  // 5. Solo Codex: permisos por modo, copiar una sesión (fork) y título de la sesión.
  if (kind === 'codex' && run1.sessionRef !== null) {
    check('listSessions trae el título (la primera línea del pedido)', sessions.find((s) => s.sessionRef === run1.sessionRef)?.titulo?.startsWith('Creá un archivo llamado hola.txt') === true, sessions.find((s) => s.sessionRef === run1.sessionRef)?.titulo);

    const direct = async (extra: Partial<Parameters<typeof adapter.dispatch>[0]>) => {
      const handle = adapter.dispatch({ cwd: sandbox, prompt: '', modelo, timeoutMs: 180_000, autoApprove: [], env: buildAgentEnv(process.env), ...extra });
      const events: Array<{ tipo: string; texto?: string; ok?: boolean; error?: string }> = [];
      for await (const event of handle.events) events.push(event as { tipo: string });
      return { events, sessionRef: await handle.sessionRef, text: events.filter((e) => e.tipo === 'texto').map((e) => e.texto).join(' ') };
    };

    const planned = await direct({ sessionRef: run1.sessionRef, permisos: 'planificar', autoApprove: ['Write', 'Edit'], prompt: 'Creá un archivo llamado bloqueado.txt con la palabra: NO. Si no podés, decilo.' });
    check('planificar (continuando la sesión): termina ok y NO escribe, aunque la política apruebe escribir', planned.events.at(-1)?.ok === true && !existsSync(join(sandbox, 'bloqueado.txt')), planned.text);

    const edited = await direct({ sessionRef: run1.sessionRef, permisos: 'edicion', prompt: 'Creá un archivo llamado editado.txt con la palabra: ROJO.' });
    check('edición (continuando la sesión): escribe dentro de la carpeta', edited.events.at(-1)?.ok === true && existsSync(join(sandbox, 'editado.txt')), edited.text);

    const forked = await direct({ sessionRef: run1.sessionRef, fork: true, permisos: 'planificar', prompt: '¿Qué palabra escribiste en hola.txt? Respondé solo la palabra.' });
    check('fork: termina ok, hereda el contexto y devuelve una sesión NUEVA', forked.events.at(-1)?.ok === true && /azul/i.test(forked.text) && forked.sessionRef !== run1.sessionRef, `${forked.sessionRef} · ${forked.text}`);
  }
} finally {
  await runtime.stop();
  db.close();
  rmSync(sandbox, { recursive: true, force: true });
}

console.log(failures.length === 0 ? `\n${kind}: OK` : `\n${kind}: ${failures.length} fallo(s)`);
process.exit(failures.length === 0 ? 0 : 1);
