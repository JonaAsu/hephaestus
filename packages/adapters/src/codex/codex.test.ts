import { mkdir, mkdtemp, readFile, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DispatchRequest } from '@aisd/core';
import { assertEventContract, collect, makeFakeCli } from '../cli/fake-cli';
import { buildCodexArgs, codexSandbox, CodexAdapter } from './codex-adapter';
import { CodexEventParser } from './codex-events';
import { listCodexSessions, parseRolloutHead } from './codex-sessions';

const request: DispatchRequest = {
  cwd: process.cwd(),
  prompt: '-- arreglá el bug',
  modelo: 'gpt-x',
  timeoutMs: 10_000,
  autoApprove: [],
  env: { PATH: process.env['PATH'] ?? '' },
};

const HAPPY = `
emit({ type: 'thread.started', thread_id: 'th-1' });
emit({ type: 'turn.started' });
emit({ type: 'item.started', item: { id: 'i1', type: 'command_execution', command: 'ls -la', status: 'in_progress' } });
emit({ type: 'item.completed', item: { id: 'i1', type: 'command_execution', command: 'ls -la', aggregated_output: 'a\\nb', exit_code: 0, status: 'completed' } });
emit({ type: 'item.completed', item: { id: 'i2', type: 'reasoning', text: 'pienso' } });
emit({ type: 'item.completed', item: { id: 'i3', type: 'file_change', changes: [{ path: 'a.ts', kind: 'update' }], status: 'completed' } });
emit({ type: 'item.completed', item: { id: 'i4', type: 'agent_message', text: 'Listo.' } });
emit({ type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 20 } });
`;

describe('buildCodexArgs', () => {
  it('sesión nueva: prompt por stdin, sandbox de solo lectura sin herramientas pre-aprobadas, sin la config del usuario', () => {
    const args = buildCodexArgs({ ...request, esfuerzo: 'high' });
    expect(args).toEqual(['exec', '--ignore-user-config', '--json', '--skip-git-repo-check', '--model', 'gpt-x', '-c', 'model_reasoning_effort="high"', '--sandbox', 'read-only', '--cd', request.cwd, '-']);
  });

  it('con usarConfigUsuario sí se carga el config.toml del usuario', () => {
    expect(buildCodexArgs(request, { usarConfigUsuario: true })).not.toContain('--ignore-user-config');
    expect(buildCodexArgs(request)).toContain('--ignore-user-config');
  });

  it('con herramientas que escriben habilita escritura en el workspace', () => {
    expect(buildCodexArgs({ ...request, autoApprove: ['Edit'] })).toContain('workspace-write');
    expect(buildCodexArgs({ ...request, autoApprove: ['Read', 'Grep'] })).toContain('read-only');
  });

  it('continuar: «exec resume <id>» SIN --sandbox ni --cd (el CLI los rechaza): el sandbox va como -c sandbox_mode', () => {
    const args = buildCodexArgs({ ...request, sessionRef: 'th-9', autoApprove: ['Edit'] });
    expect(args.slice(0, 2)).toEqual(['exec', 'resume']);
    expect(args.slice(-2)).toEqual(['th-9', '-']);
    expect(args).not.toContain('--cd');
    expect(args).not.toContain('--sandbox');
    expect(args.slice(args.indexOf('-c'), args.indexOf('-c') + 2)).toEqual(['-c', 'sandbox_mode="workspace-write"']);
  });

  it('copiar (fork): «exec fork <id>» con las mismas reglas que continuar', () => {
    const args = buildCodexArgs({ ...request, sessionRef: 'th-9', fork: true, permisos: 'planificar' });
    expect(args.slice(0, 2)).toEqual(['exec', 'fork']);
    expect(args).toContain('sandbox_mode="read-only"');
    expect(args).not.toContain('--sandbox');
    expect(args.slice(-2)).toEqual(['th-9', '-']);
  });

  it('fork sin sesión de origen es una sesión nueva', () => {
    expect(buildCodexArgs({ ...request, fork: true }).slice(0, 2)).not.toEqual(['exec', 'fork']);
  });
});

describe('permisos de Codex (se resuelven con el sandbox: `exec` no tiene aprobación interactiva)', () => {
  it.each([
    ['planificar', [], 'read-only'],
    ['planificar', ['Edit', 'Bash'], 'read-only'], // planificar manda sobre la política
    ['edicion', [], 'workspace-write'],
    ['automatico', [], 'danger-full-access'],
    ['manual', [], 'read-only'],
    ['manual', ['Edit'], 'workspace-write'],
    [undefined, ['Bash'], 'workspace-write'], // sin modo = manual
    [undefined, ['Read'], 'read-only'],
  ] as const)('%s con %j → %s', (permisos, autoApprove, esperado) => {
    expect(codexSandbox({ ...(permisos === undefined ? {} : { permisos }), autoApprove })).toBe(esperado);
  });

  it('declara los cuatro modos (para que Agentes y la tarea nueva ofrezcan «permisos») y rechaza uno desconocido', () => {
    const adapter = new CodexAdapter({ executablePath: '/x' });
    expect(adapter.capabilities.modosPermiso).toEqual(['manual', 'planificar', 'edicion', 'automatico']);
    expect(() => adapter.dispatch({ ...request, permisos: 'bypass' as never })).toThrow(/Modo de permisos inválido/);
  });

  it('el modo llega al proceso: automático lanza sin sandbox', async () => {
    const fake = await makeFakeCli(HAPPY);
    await collect(new CodexAdapter({ executablePath: fake.path }).dispatch({ ...request, permisos: 'automatico' }));
    const { argv } = await fake.recorded();
    expect(argv.slice(argv.indexOf('--sandbox'), argv.indexOf('--sandbox') + 2)).toEqual(['--sandbox', 'danger-full-access']);
  });
});

describe('CodexEventParser', () => {
  it('el uso incluye la caché leída y, si hubo, la escrita (formato de codex 0.166)', () => {
    const parser = new CodexEventParser('gpt-x');
    expect(parser.parse({ type: 'turn.completed', usage: { input_tokens: 16787, cached_input_tokens: 13184, cache_write_input_tokens: 0, output_tokens: 6, reasoning_output_tokens: 0 } })[0]).toEqual({ tipo: 'uso', tokensIn: 16787, tokensOut: 6, cacheLectura: 13184 });
    expect(new CodexEventParser('gpt-x').parse({ type: 'turn.completed', usage: { input_tokens: 10, output_tokens: 1, cache_write_input_tokens: 4 } })[0]).toMatchObject({ cacheEscritura: 4 });
  });

  it('traduce un turno completo a la secuencia del contrato', () => {
    const parser = new CodexEventParser('gpt-x');
    const lines: unknown[] = [
      { type: 'thread.started', thread_id: 'th-1' },
      { type: 'item.started', item: { id: 'a', type: 'command_execution', command: 'ls' } },
      { type: 'item.completed', item: { id: 'a', type: 'command_execution', command: 'ls', exit_code: 2, aggregated_output: 'boom' } },
      { type: 'item.completed', item: { id: 'b', type: 'agent_message', text: 'hola' } },
      { type: 'turn.completed', usage: { input_tokens: 5, output_tokens: 6 } },
    ];
    const events = lines.flatMap((line) => parser.parse(line));
    expect(events).toEqual([
      { tipo: 'inicio', sessionRef: 'th-1', modelo: 'gpt-x' },
      { tipo: 'herramienta', nombre: 'shell', detalle: 'ls' },
      { tipo: 'herramienta_fin', nombre: 'shell', ok: false, resumen: 'boom' },
      { tipo: 'texto', texto: 'hola', parcial: false },
      { tipo: 'uso', tokensIn: 5, tokensOut: 6 },
      { tipo: 'fin', ok: true, resumen: 'hola' },
    ]);
  });

  it('un item que llega solo como completed igual abre y cierra la herramienta', () => {
    const events = new CodexEventParser('m').parse({ type: 'item.completed', item: { id: 'z', type: 'mcp_tool_call', server: 's', tool: 't', status: 'completed' } });
    expect(events.map((e) => e.tipo)).toEqual(['herramienta', 'herramienta_fin']);
  });

  it('turn.failed termina en error con su mensaje', () => {
    const parser = new CodexEventParser('m');
    expect(parser.parse({ type: 'turn.failed', error: { message: 'sin cuota' } })).toEqual([{ tipo: 'fin', ok: false, error: 'sin cuota' }]);
    expect(parser.finished).toBe(true);
  });

  it('ignora líneas ajenas o malformadas sin romperse', () => {
    const parser = new CodexEventParser('m');
    for (const junk of [null, 5, 'x', [], {}, { type: 7 }, { type: 'item.completed' }, { type: 'item.completed', item: 3 }]) {
      expect(parser.parse(junk)).toEqual([]);
    }
  });
});

describe('CodexAdapter con un binario simulado', () => {
  it('ejecuta un turno real de proceso y cumple el contrato de eventos', async () => {
    const fake = await makeFakeCli(HAPPY);
    const adapter = new CodexAdapter({ executablePath: fake.path });
    const handle = adapter.dispatch(request);
    const events = await collect(handle);

    assertEventContract(events);
    expect(await handle.sessionRef).toBe('th-1');
    expect(events.map((e) => e.tipo)).toEqual(['inicio', 'herramienta', 'herramienta_fin', 'herramienta', 'herramienta_fin', 'texto', 'uso', 'fin']);
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: true, resumen: 'Listo.' });

    const { argv, stdin } = await fake.recorded();
    expect(stdin).toBe('-- arreglá el bug'); // el prompt viaja intacto por stdin
    expect(argv).toEqual(buildCodexArgs(request));
  });

  it('sale con error y detalle si el CLI muere sin resultado', async () => {
    const fake = await makeFakeCli(`emit({ type: 'error', message: 'no autenticado' }); process.exit(3);`);
    const events = await collect(new CodexAdapter({ executablePath: fake.path }).dispatch(request));
    assertEventContract(events);
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, exitCode: 3 });
    expect((events.at(-1) as { error: string }).error).toContain('no autenticado');
  });

  it('un binario inexistente da un fin con error, no una excepción', async () => {
    const events = await collect(new CodexAdapter({ executablePath: '/no/existe/codex' }).dispatch(request));
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tipo: 'fin', ok: false });
  });

  it('ignora líneas que no son JSON mezcladas con la salida', async () => {
    const fake = await makeFakeCli(`process.stdout.write('aviso: update disponible\\n'); ${HAPPY}`);
    const events = await collect(new CodexAdapter({ executablePath: fake.path }).dispatch(request));
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: true });
  });

  it('cancelar mata el proceso y termina con "cancelado"', async () => {
    const fake = await makeFakeCli(`emit({ type: 'thread.started', thread_id: 'th-c' }); await sleep(60000);`);
    const handle = new CodexAdapter({ executablePath: fake.path, cancelGraceMs: 5_000 }).dispatch(request);
    const collected = collect(handle);
    await handle.sessionRef;
    const started = Date.now();
    await handle.cancel('prueba');
    const events = await collected;
    expect(Date.now() - started).toBeLessThan(5_000); // SIGINT bastó: no esperó a la gracia
    assertEventContract(events);
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'cancelado: prueba' });
  });

  it('si ignora SIGINT, se lo mata con SIGKILL tras la gracia', async () => {
    const fake = await makeFakeCli(`process.on('SIGINT', () => {}); emit({ type: 'thread.started', thread_id: 'th-k' }); await sleep(60000);`);
    const handle = new CodexAdapter({ executablePath: fake.path, cancelGraceMs: 100 }).dispatch(request);
    const collected = collect(handle);
    await handle.sessionRef;
    await handle.cancel('terco');
    const events = await collected;
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'cancelado: terco' });
  });

  it('cancelar también mata a los procesos nietos (las herramientas que lanzó el agente)', async () => {
    const pidFile = join(await mkdtemp(join(tmpdir(), 'aisd-pid-')), 'nieto.pid');
    const fake = await makeFakeCli(`
      const { spawn } = await import('node:child_process');
      const fs = await import('node:fs');
      const nieto = spawn('sleep', ['60'], { stdio: 'ignore' });
      fs.writeFileSync(${JSON.stringify(pidFile)}, String(nieto.pid));
      emit({ type: 'thread.started', thread_id: 'th-n' });
      await sleep(60000);`);
    const handle = new CodexAdapter({ executablePath: fake.path, cancelGraceMs: 2_000 }).dispatch(request);
    const collected = collect(handle);
    await handle.sessionRef;
    const pid = Number(await readFile(pidFile, 'utf8'));
    expect(() => process.kill(pid, 0)).not.toThrow(); // el nieto está vivo
    await handle.cancel('limpieza');
    await collected;
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(() => process.kill(pid, 0)).toThrow(); // y ya no
  });

  it('el tiempo máximo corta el run', async () => {
    const fake = await makeFakeCli(`emit({ type: 'thread.started', thread_id: 'th-t' }); await sleep(60000);`);
    const events = await collect(new CodexAdapter({ executablePath: fake.path, cancelGraceMs: 100 }).dispatch({ ...request, timeoutMs: 150 }));
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'tiempo excedido' });
  });

  it('cancelar antes de arrancar no lanza ningún proceso', async () => {
    const fake = await makeFakeCli(HAPPY);
    const handle = new CodexAdapter({ executablePath: fake.path }).dispatch(request);
    await handle.cancel('antes');
    const events = await collect(handle);
    expect(events).toEqual([{ tipo: 'fin', ok: false, error: 'cancelado: antes' }]);
    await expect(fake.recorded()).rejects.toThrow(); // nunca escribió su registro: no corrió
  });

  it('rechaza esfuerzo inválido; continuar y copiar están confirmados', () => {
    const adapter = new CodexAdapter({ executablePath: '/x' });
    expect(() => adapter.dispatch({ ...request, esfuerzo: 'ultra-mega' })).toThrow(/Esfuerzo inválido/);
    expect(adapter.capabilities).toMatchObject({ fork: true, resume: 'confirmado' });
  });

  it('copiar una sesión lanza «exec fork» y devuelve la sesión NUEVA', async () => {
    const fake = await makeFakeCli(`emit({ type: 'thread.started', thread_id: 'th-copia' }); emit({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } });`);
    const handle = new CodexAdapter({ executablePath: fake.path }).dispatch({ ...request, sessionRef: 'th-origen', fork: true });
    await collect(handle);
    expect(await handle.sessionRef).toBe('th-copia');
    expect((await fake.recorded()).argv.slice(0, 2)).toEqual(['exec', 'fork']);
  });

  it('probe: saludable con un binario que responde, no saludable si no existe', async () => {
    const fake = await makeFakeCli('');
    expect((await new CodexAdapter({ executablePath: '/no/existe' }).probe()).saludable).toBe(false);
    const ok = await new CodexAdapter({ executablePath: fake.path }).probe();
    expect(ok).toMatchObject({ saludable: true, version: 'fake-cli 9.9.9' });
  });
});

describe('sesiones de Codex en disco', () => {
  async function home() {
    const dir = await mkdtemp(join(tmpdir(), 'aisd-codex-'));
    const day = join(dir, 'sessions', '2026', '10', '16');
    await mkdir(day, { recursive: true });
    return { dir, day };
  }
  const rollout = (id: string, cwd: string, message?: string): string =>
    [
      JSON.stringify({ type: 'session_meta', payload: { id, session_id: id, cwd, base_instructions: { text: 'x'.repeat(20_000) } } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message' } }),
      ...(message === undefined ? [] : [JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message } })]),
    ].join('\n') + '\n';

  it('lee id, cwd y título del comienzo del archivo (aunque la primera línea pese 20 KB)', async () => {
    const { dir, day } = await home();
    await writeFile(join(day, 'rollout-2026-10-16T10-00-00-aaa.jsonl'), rollout('aaa', '/proy/uno', 'Arreglá el login\ny más'));
    const sessions = await listCodexSessions(dir);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ sessionRef: 'aaa', cwd: '/proy/uno', titulo: 'Arreglá el login' });
    expect(Number.isInteger(sessions[0]!.ultimaActividad)).toBe(true);
  });

  it('filtra por cwd y ordena por actividad reciente', async () => {
    const { dir, day } = await home();
    const viejo = join(day, 'rollout-a.jsonl');
    const nuevo = join(day, 'rollout-b.jsonl');
    await writeFile(viejo, rollout('viejo', '/p'));
    await writeFile(nuevo, rollout('nuevo', '/p'));
    await writeFile(join(day, 'rollout-c.jsonl'), rollout('otro', '/q'));
    await utimes(viejo, new Date('2026-01-01'), new Date('2026-01-01'));
    await utimes(nuevo, new Date('2026-06-01'), new Date('2026-06-01'));
    expect((await listCodexSessions(dir, '/p')).map((s) => s.sessionRef)).toEqual(['nuevo', 'viejo']);
  });

  it('ignora archivos corruptos o sin session_meta, y un home inexistente', async () => {
    const { dir, day } = await home();
    await writeFile(join(day, 'rollout-x.jsonl'), 'no es json\n');
    await writeFile(join(day, 'rollout-y.jsonl'), JSON.stringify({ type: 'event_msg', payload: {} }) + '\n');
    expect(await listCodexSessions(dir)).toEqual([]);
    expect(await listCodexSessions('/no/existe/jamas')).toEqual([]);
  });

  it('lee el título del formato actual de Codex (item_completed de un UserMessage)', async () => {
    const { dir, day } = await home();
    const lines = [
      JSON.stringify({ type: 'session_meta', payload: { id: 'nuevo', cwd: '/p' } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>…' }] } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text: 'Revisá el login\ny más' }] } } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'AgentMessage', content: [{ type: 'Text', text: 'listo' }] } } }),
    ];
    await writeFile(join(day, 'rollout-nuevo.jsonl'), lines.join('\n') + '\n');
    expect((await listCodexSessions(dir))[0]).toMatchObject({ sessionRef: 'nuevo', titulo: 'Revisá el login' });
  });

  it('parseRolloutHead tolera la última línea cortada', () => {
    const text = rollout('id1', '/c') + '{"type":"event_msg","payl';
    expect(parseRolloutHead(text)).toEqual({ id: 'id1', cwd: '/c' });
  });
});

describe('los adaptadores no aceptan valores que el CLI leería como opciones', () => {
  it.each([{ modelo: '--yolo' }, { sessionRef: '--full-auto' }, { esfuerzo: '--x' }])('Codex rechaza %j', (over) => {
    expect(() => new CodexAdapter({ executablePath: '/x', esfuerzos: ['--x'] }).dispatch({ ...request, ...over })).toThrow(/inválido/);
  });
});
