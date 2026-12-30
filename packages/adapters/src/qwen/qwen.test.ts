import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DispatchRequest } from '@aisd/core';
import { assertEventContract, collect, makeFakeCli } from '../cli/fake-cli';
import { buildQwenArgs, qwenProjectDir, QwenAdapter } from './qwen-adapter';
import { QwenEventParser } from './qwen-events';

const request: DispatchRequest = {
  cwd: process.cwd(),
  prompt: '--no-es-un-flag',
  modelo: 'qwen3-coder-plus',
  timeoutMs: 10_000,
  autoApprove: [],
  env: { PATH: process.env['PATH'] ?? '' },
};

const HAPPY = `
emit({ type: 'system', subtype: 'session_start', session_id: 'q-1', model: 'qwen3-coder-plus' });
emit({ type: 'assistant', session_id: 'q-1', message: { content: [{ type: 'text', text: 'Miro el repo' }, { type: 'tool_use', id: 't1', name: 'run_shell_command', input: { command: 'ls' } }] } });
emit({ type: 'user', session_id: 'q-1', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'a b', is_error: false }] } });
emit({ type: 'assistant', session_id: 'q-1', message: { content: [{ type: 'text', text: 'Hecho' }] } });
emit({ type: 'result', subtype: 'success', is_error: false, session_id: 'q-1', result: 'Hecho', usage: { input_tokens: 10, output_tokens: 4 } });
`;

describe('buildQwenArgs', () => {
  it('el prompt va pegado a --prompt= para que un guion inicial no sea un flag', () => {
    expect(buildQwenArgs(request)[0]).toBe('--prompt=--no-es-un-flag');
  });

  it('traduce la política al modo de aprobación', () => {
    const mode = (autoApprove: string[]) => buildQwenArgs({ ...request, autoApprove })[buildQwenArgs({ ...request, autoApprove }).indexOf('--approval-mode') + 1];
    expect(mode([])).toBe('default');
    expect(mode(['Read'])).toBe('default');
    expect(mode(['Edit'])).toBe('auto-edit');
    expect(mode(['Edit', 'Bash'])).toBe('yolo');
  });

  it('continuar agrega --resume', () => {
    expect(buildQwenArgs({ ...request, sessionRef: 'q-9' })).toEqual(expect.arrayContaining(['--resume', 'q-9']));
    expect(buildQwenArgs(request)).not.toContain('--resume');
  });
});

describe('QwenEventParser', () => {
  it('traduce el flujo estilo Claude a la secuencia del contrato', () => {
    const parser = new QwenEventParser('m');
    const lines = HAPPY.split('\n').filter((l) => l.startsWith('emit')).map((l) => Function(`return ${l.slice(5, -2)}`)());
    const events = lines.flatMap((line) => parser.parse(line));
    expect(events.map((e) => e.tipo)).toEqual(['inicio', 'texto', 'herramienta', 'herramienta_fin', 'texto', 'uso', 'fin']);
    expect(events[3]).toMatchObject({ nombre: 'run_shell_command', ok: true, resumen: 'a b' });
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: true, resumen: 'Hecho' });
  });

  it('un result con error termina en fin ok:false', () => {
    const parser = new QwenEventParser('m');
    expect(parser.parse({ type: 'result', subtype: 'error_max_turns', is_error: true, result: 'demasiados turnos' })).toEqual([{ tipo: 'fin', ok: false, error: 'demasiados turnos' }]);
  });

  it('un tool_result con is_error marca la herramienta como fallida', () => {
    const parser = new QwenEventParser('m');
    parser.parse({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'x', name: 'edit', input: { file_path: 'a' } }] } });
    expect(parser.parse({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: [{ text: 'falló' }], is_error: true }] } })).toEqual([
      { tipo: 'herramienta_fin', nombre: 'edit', ok: false, resumen: 'falló' },
    ]);
  });

  it('ignora basura sin romperse', () => {
    const parser = new QwenEventParser('m');
    for (const junk of [null, 1, [], {}, { type: 'assistant' }, { type: 'assistant', message: { content: 3 } }]) expect(parser.parse(junk)).toEqual([]);
  });
});

describe('QwenAdapter con un binario simulado', () => {
  it('ejecuta un turno real de proceso y cumple el contrato de eventos', async () => {
    const fake = await makeFakeCli(HAPPY);
    const adapter = new QwenAdapter({ executablePath: fake.path });
    const handle = adapter.dispatch(request);
    const events = await collect(handle);
    assertEventContract(events);
    expect(await handle.sessionRef).toBe('q-1');
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: true });
    expect((await fake.recorded()).argv).toEqual(buildQwenArgs(request));
  });

  it('cancelar y vencer el tiempo terminan con el motivo', async () => {
    const hang = `emit({ type: 'system', subtype: 'session_start', session_id: 'q-h' }); await sleep(60000);`;
    const fake = await makeFakeCli(hang);
    const handle = new QwenAdapter({ executablePath: fake.path }).dispatch(request);
    const collected = collect(handle);
    await handle.sessionRef;
    await handle.cancel('basta');
    expect((await collected).at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'cancelado: basta' });

    const timed = await collect(new QwenAdapter({ executablePath: fake.path }).dispatch({ ...request, timeoutMs: 150 }));
    expect(timed.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'tiempo excedido' });
  });

  it('un CLI que muere con stderr lo informa en el error', async () => {
    const fake = await makeFakeCli(`console.error('API key inválida'); process.exit(1);`);
    const events = await collect(new QwenAdapter({ executablePath: fake.path }).dispatch(request));
    assertEventContract(events);
    expect((events.at(-1) as { error: string }).error).toContain('API key inválida');
  });

  it('no permite esfuerzo ni fork', () => {
    const adapter = new QwenAdapter({ executablePath: '/x' });
    expect(adapter.capabilities.esfuerzos).toEqual([]);
    expect(() => adapter.dispatch({ ...request, esfuerzo: 'high' })).toThrow();
    expect(() => adapter.dispatch({ ...request, sessionRef: 's', fork: true })).toThrow();
  });

  it('lista las sesiones de un cwd desde ~/.qwen/projects/<cwd>/chats', async () => {
    const home = await mkdtemp(join(tmpdir(), 'aisd-qwen-'));
    const cwd = '/Users/x/mi proyecto';
    const chats = join(home, 'projects', qwenProjectDir(cwd), 'chats');
    await mkdir(chats, { recursive: true });
    await writeFile(join(chats, 'abc-123.jsonl'), '{}\n');
    await writeFile(join(chats, 'notas.txt'), 'no');
    const adapter = new QwenAdapter({ qwenHome: home });
    expect((await adapter.listSessions(cwd)).map((s) => s.sessionRef)).toEqual(['abc-123']);
    expect(await adapter.listSessions('/otro')).toEqual([]);
    expect(await adapter.listSessions()).toEqual([]); // sin cwd no se puede decodificar la carpeta
  });
});

describe('Qwen no acepta valores que el CLI leería como opciones', () => {
  it.each([{ modelo: '--yolo' }, { sessionRef: '--approval-mode=yolo' }])('rechaza %j', (over) => {
    expect(() => new QwenAdapter({ executablePath: '/x' }).dispatch({ ...request, ...over })).toThrow(/inválido/);
  });
});
