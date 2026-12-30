import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it, vi } from 'vitest';
import type { DispatchRequest, RunEvent } from '@aisd/core';
import { ClaudeAdapter, directoryOptions, type ClaudeAdapterDeps } from './claude-adapter';
import { ClaudeMessageMapper, summarizeToolInput } from './map-message';

// --- Mensajes sintéticos con la forma real del SDK ---------------------------

const SESSION = '11111111-2222-7333-8444-555555555555';
const msg = (value: unknown) => value as SDKMessage;

const init = msg({ type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-haiku-5-5', cwd: '/x', apiKeySource: 'none' });
const assistantText = (text: string) =>
  msg({ type: 'assistant', parent_tool_use_id: null, session_id: SESSION, message: { content: [{ type: 'text', text }] } });
const assistantTool = (id: string, name: string, input: unknown) =>
  msg({ type: 'assistant', parent_tool_use_id: null, session_id: SESSION, message: { content: [{ type: 'tool_use', id, name, input }] } });
const toolResult = (id: string, content: unknown, isError = false) =>
  msg({ type: 'user', parent_tool_use_id: null, session_id: SESSION, message: { content: [{ type: 'tool_result', tool_use_id: id, content, is_error: isError }] } });
const resultOk = (text: string) =>
  msg({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.0123, usage: { input_tokens: 100, output_tokens: 50 }, session_id: SESSION });

describe('ClaudeMessageMapper', () => {
  it('traduce una conversación completa a eventos normalizados', () => {
    const mapper = new ClaudeMessageMapper();
    const events = [
      init,
      assistantText('Voy a leer el archivo'),
      assistantTool('t1', 'Read', { file_path: '/x/a.php' }),
      toolResult('t1', [{ type: 'text', text: '<?php echo 1;' }]),
      resultOk('Listo'),
    ].flatMap((m) => mapper.map(m));

    expect(events).toEqual([
      { tipo: 'inicio', sessionRef: SESSION, modelo: 'claude-haiku-5-5', credencial: 'none' },
      { tipo: 'texto', texto: 'Voy a leer el archivo', parcial: false },
      { tipo: 'herramienta', nombre: 'Read', detalle: '/x/a.php' },
      { tipo: 'herramienta_fin', nombre: 'Read', ok: true, resumen: '<?php echo 1;' },
      // Sin uso por mensaje, cuenta el `usage` del resultado cotizado con el modelo del init (Haiku 5.5: 0,10/0,50).
      { tipo: 'uso', tokensIn: 100, tokensOut: 50, cacheLectura: 0, cacheEscritura: 0, contexto: 100, costoUsd: 0.000035 },
      { tipo: 'fin', ok: true, resumen: 'Listo' },
    ]);
    expect(mapper.sessionRef).toBe(SESSION);
  });

  describe('consumo del run', () => {
    const call = (id: string, model: string, usage: Record<string, unknown>, parent: string | null = null) =>
      msg({ type: 'assistant', parent_tool_use_id: parent, session_id: SESSION, message: { id, model, usage, content: [{ type: 'text', text: 'x' }] } });
    // `total_cost_usd` de la CLI al retomar: trae lo acumulado por la sesión (acá, 9,37 de uso previo).
    // Su `usage` es el del hilo principal de ESTE run: acá, la misma salida que informan los mensajes.
    const resultAcumulado = msg({ type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 9.6, usage: { input_tokens: 6, output_tokens: 300 }, session_id: SESSION });
    const resultCon = (salida: number) => msg({ type: 'result', subtype: 'success', is_error: false, result: 'ok', total_cost_usd: 9.6, usage: { input_tokens: 6, output_tokens: salida }, session_id: SESSION });
    const usoDe = (events: RunEvent[]) => events.find((e) => e.tipo === 'uso');

    it('la salida de cada mensaje llega incompleta: el total del hilo principal sale del resultado y se cotiza', () => {
      const mapper = new ClaudeMessageMapper({ resumed: true });
      const events = [
        init,
        call('m1', 'claude-sonnet-5-5', { input_tokens: 2, output_tokens: 9, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 0 }),
        call('s1', 'claude-haiku-5-5', { input_tokens: 90, output_tokens: 4, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 'tool-1'),
        call('m2', 'claude-sonnet-5-5', { input_tokens: 2, output_tokens: 7, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 0 }),
        resultCon(1_576),
      ].flatMap((m) => mapper.map(m));
      // Principal: 1576 (no 16); subagente: lo suyo (4). Costo: 4×2 + 1576×10 + 2000×0,2 en Sonnet + 90×0,1 + 4×0,5 en Haiku.
      expect(usoDe(events)).toMatchObject({ tokensOut: 1_580, costoUsd: expect.closeTo((8 + 15_760 + 400 + 9 + 2) / 1e6, 10) });
    });

    it('si los mensajes ya informan más que el resultado, no se descuenta nada', () => {
      const mapper = new ClaudeMessageMapper({ resumed: true });
      const events = [init, call('m1', 'claude-sonnet-5-5', { input_tokens: 2, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }), resultCon(100)].flatMap((m) => mapper.map(m));
      expect(usoDe(events)).toMatchObject({ tokensOut: 500 });
    });

    it('cotiza cada llamada con la tabla e ignora el total acumulado de la sesión retomada', () => {
      const mapper = new ClaudeMessageMapper({ resumed: true });
      const events = [
        init,
        // Mismo mensaje repetido por bloque: se cuenta una vez.
        call('m1', 'claude-sonnet-5-5', { input_tokens: 2, output_tokens: 100, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 0 }),
        call('m1', 'claude-sonnet-5-5', { input_tokens: 2, output_tokens: 100, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 0 }),
        call('m2', 'claude-sonnet-5-5', { input_tokens: 2, output_tokens: 200, cache_read_input_tokens: 1_000, cache_creation_input_tokens: 500, cache_creation: { ephemeral_1h_input_tokens: 500, ephemeral_5m_input_tokens: 0 } }),
        resultAcumulado,
      ].flatMap((m) => mapper.map(m));
      // 4×2 + 300×10 + 2000×0,2 + 500×(2×2) = 8 + 3000 + 400 + 2000 = 5408 por millón.
      expect(usoDe(events)).toEqual({ tipo: 'uso', tokensIn: 2_504, tokensOut: 300, cacheLectura: 2_000, cacheEscritura: 500, contexto: 1_502, costoUsd: expect.closeTo(0.005408, 10) });
    });

    it('suma el consumo de los subagentes, pero el contexto es el del hilo principal', () => {
      const mapper = new ClaudeMessageMapper({ resumed: true });
      const events = [
        init,
        call('m1', 'claude-haiku-5-5', { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }),
        call('s1', 'claude-haiku-5-5', { input_tokens: 90, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, 'tool-1'),
        resultAcumulado,
      ].flatMap((m) => mapper.map(m));
      expect(usoDe(events)).toMatchObject({ tokensIn: 100, contexto: 10 });
    });

    it('un prompt de más de 100K tokens en Haiku 5.5 se cobra con la tarifa de contexto largo', () => {
      const mapper = new ClaudeMessageMapper({ resumed: true });
      const events = [init, call('m1', 'claude-haiku-5-5', { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 200_000, cache_creation_input_tokens: 0 }), resultCon(0)].flatMap((m) => mapper.map(m));
      expect((usoDe(events) as { costoUsd: number }).costoUsd).toBeCloseTo(0.01, 10); // 200K × 0,05
    });

    it('modelo sin precio: usa el total de la CLI solo si la sesión es nueva', () => {
      const unknown = call('m1', 'modelo-futuro', { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });
      const fresh = new ClaudeMessageMapper();
      const nueva = [init, unknown, resultAcumulado].flatMap((m) => fresh.map(m));
      expect(usoDe(nueva)).toMatchObject({ costoUsd: 9.6 });
      const mapper = new ClaudeMessageMapper({ resumed: true });
      const retomada = [init, unknown, resultAcumulado].flatMap((m) => mapper.map(m));
      expect(usoDe(retomada)).not.toHaveProperty('costoUsd');
    });
  });

  it('marca como fallida la herramienta cuyo resultado es un error', () => {
    const mapper = new ClaudeMessageMapper();
    mapper.map(assistantTool('t1', 'Bash', { command: 'false' }));
    expect(mapper.map(toolResult('t1', 'exit 1', true))).toEqual([{ tipo: 'herramienta_fin', nombre: 'Bash', ok: false, resumen: 'exit 1' }]);
  });

  it('un resultado de error de ejecución se vuelve fin no-ok con el motivo', () => {
    const mapper = new ClaudeMessageMapper();
    const events = mapper.map(
      msg({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, errors: ['presupuesto excedido'], total_cost_usd: 1, usage: { input_tokens: 1, output_tokens: 1 }, session_id: SESSION }),
    );
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'error_max_budget_usd: presupuesto excedido' });
  });

  it('un success con is_error=true no cuenta como éxito', () => {
    const mapper = new ClaudeMessageMapper();
    const events = mapper.map(msg({ type: 'result', subtype: 'success', is_error: true, result: 'API Error', total_cost_usd: 0, usage: { input_tokens: 0, output_tokens: 0 }, session_id: SESSION }));
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'API Error' });
  });

  it('ignora mensajes de subagentes, bloques thinking y tipos desconocidos', () => {
    const mapper = new ClaudeMessageMapper();
    expect(mapper.map(msg({ type: 'assistant', parent_tool_use_id: 'sub1', session_id: SESSION, message: { content: [{ type: 'text', text: 'interno' }] } }))).toEqual([]);
    expect(mapper.map(msg({ type: 'assistant', parent_tool_use_id: null, session_id: SESSION, message: { content: [{ type: 'thinking', thinking: 'hmm' }] } }))).toEqual([]);
    expect(mapper.map(msg({ type: 'stream_event', session_id: SESSION }))).toEqual([]);
    expect(mapper.map(msg({ type: 'system', subtype: 'status', session_id: SESSION }))).toEqual([]);
  });

  it('ignora texto vacío o solo espacios', () => {
    expect(new ClaudeMessageMapper().map(assistantText('   \n'))).toEqual([]);
  });

  it('nombra "desconocida" a una herramienta cuyo tool_use nunca vio', () => {
    expect(new ClaudeMessageMapper().map(toolResult('huérfano', 'x'))[0]).toMatchObject({ nombre: 'desconocida' });
  });

  it('trunca detalles y resultados muy largos', () => {
    const long = 'x'.repeat(2000);
    expect(summarizeToolInput({ command: long }).length).toBeLessThan(400);
    const mapper = new ClaudeMessageMapper();
    mapper.map(assistantTool('t', 'Bash', {}));
    const [event] = mapper.map(toolResult('t', long));
    expect(event?.tipo === 'herramienta_fin' && (event.resumen?.length ?? 0) < 600).toBe(true);
  });

  it('summarizeToolInput elige el campo más identificador y cae a JSON', () => {
    expect(summarizeToolInput({ pattern: 'foo*', path: '/a' })).toBe('/a'); // path precede a pattern en la lista
    expect(summarizeToolInput({ otra: 1 })).toBe('{"otra":1}');
    expect(summarizeToolInput(null)).toBe('');
  });
});

// --- Adaptador con un `query` falso ------------------------------------------

type FakeScript = (ctx: { options: Record<string, unknown>; interrupted: Promise<void>; aborted: Promise<void> }) => AsyncGenerator<SDKMessage, void>;

function fakeQuery(script: FakeScript) {
  const calls: Array<{ prompt: unknown; options: Record<string, any> }> = [];
  const interrupt = vi.fn();
  const queryFn = ((params: { prompt: unknown; options: Record<string, any> }) => {
    calls.push(params);
    let signalInterrupt!: () => void;
    const interrupted = new Promise<void>((resolve) => (signalInterrupt = resolve));
    const aborted = new Promise<void>((resolve) => params.options['abortController'].signal.addEventListener('abort', () => resolve()));
    const generator = script({ options: params.options, interrupted, aborted });
    return Object.assign(generator, {
      interrupt: async () => {
        interrupt();
        signalInterrupt();
        return undefined;
      },
    });
  }) as unknown as ClaudeAdapterDeps['query'];
  return { queryFn, calls, interrupt };
}

const baseRequest: DispatchRequest = {
  cwd: '/proyecto',
  prompt: 'hacé algo',
  modelo: 'haiku',
  timeoutMs: 5_000,
  autoApprove: ['Read', 'Edit'],
  env: { PATH: '/usr/bin' },
};

async function collect(events: AsyncIterable<RunEvent>): Promise<RunEvent[]> {
  const out: RunEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
}

describe('ClaudeAdapter.dispatch', () => {
  it('ejecuta un run completo, resuelve la sesión y termina ok', async () => {
    const { queryFn } = fakeQuery(async function* () {
      yield init;
      yield assistantText('hecho');
      yield resultOk('terminé');
    });
    const adapter = new ClaudeAdapter({ deps: { query: queryFn } });
    const handle = adapter.dispatch(baseRequest);

    const events = await collect(handle.events);
    expect(await handle.sessionRef).toBe(SESSION);
    expect(events.map((e) => e.tipo)).toEqual(['inicio', 'texto', 'uso', 'fin']);
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: true });
  });

  it('traduce la solicitud a opciones del SDK (modelo, esfuerzo, presupuesto, resume, cwd, herramientas, env)', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield init;
      yield resultOk('ok');
    });
    const adapter = new ClaudeAdapter({ deps: { query: queryFn } });
    await collect(adapter.dispatch({ ...baseRequest, esfuerzo: 'high', budgetUsd: 0.5, sessionRef: 'sesion-previa' }).events);

    expect(calls[0]?.prompt).toBe('hacé algo');
    expect(calls[0]?.options).toMatchObject({
      cwd: '/proyecto',
      model: 'haiku',
      effort: 'high',
      maxBudgetUsd: 0.5,
      resume: 'sesion-previa',
      allowedTools: ['Read', 'Edit'],
      permissionMode: 'dontAsk',
    });
    // El entorno se reemplaza por completo: solo lo que construyó el worker (más el identificador de la app).
    expect(calls[0]?.options['env']).toEqual({ PATH: '/usr/bin', CLAUDE_AGENT_SDK_CLIENT_APP: 'ai-services-dashboard' });
  });

  it('con fork: resume + forkSession (la copia hereda el contexto sin tocar la original)', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield resultOk('ok');
    });
    await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch({ ...baseRequest, sessionRef: 'origen', fork: true }).events);
    expect(calls[0]?.options).toMatchObject({ resume: 'origen', forkSession: true });
  });

  it('efímera: sin herramientas, un solo turno y sin persistir la sesión; nunca por defecto', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield resultOk('ok');
    });
    const adapter = new ClaudeAdapter({ deps: { query: queryFn } });
    await collect(adapter.dispatch({ ...baseRequest, efimera: true }).events);
    await collect(adapter.dispatch(baseRequest).events);
    expect(calls[0]?.options).toMatchObject({ tools: [], maxTurns: 1, persistSession: false });
    for (const key of ['tools', 'maxTurns', 'persistSession']) expect(calls[1]?.options).not.toHaveProperty(key);
  });

  it('forkSession SOLO si se pide Y hay una sesión de origen; nunca por defecto', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield resultOk('ok');
    });
    const adapter = new ClaudeAdapter({ deps: { query: queryFn } });
    await collect(adapter.dispatch({ ...baseRequest, sessionRef: 'origen' }).events); //   continuar normal
    await collect(adapter.dispatch({ ...baseRequest, fork: true }).events); //             fork sin origen
    await collect(adapter.dispatch({ ...baseRequest, sessionRef: 'origen', fork: false }).events);
    for (const call of calls) expect(call.options).not.toHaveProperty('forkSession');
  });

  it('no manda effort/budget/resume cuando no se piden (sesión nueva)', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield resultOk('ok');
    });
    await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest).events);
    expect(calls[0]?.options).not.toHaveProperty('effort');
    expect(calls[0]?.options).not.toHaveProperty('maxBudgetUsd');
    expect(calls[0]?.options).not.toHaveProperty('resume');
  });

  it('rechaza un esfuerzo que Claude no soporta, antes de arrancar nada', () => {
    const { queryFn, calls } = fakeQuery(async function* () {});
    const adapter = new ClaudeAdapter({ deps: { query: queryFn } });
    expect(() => adapter.dispatch({ ...baseRequest, esfuerzo: 'ultra' })).toThrow(/Esfuerzo inválido para Claude/);
    expect(calls).toHaveLength(0);
  });

  it('con onPermissionRequest usa modo default y canUseTool responde según la decisión', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield resultOk('ok');
    });
    const onPermissionRequest = vi
      .fn()
      .mockResolvedValueOnce({ decision: 'permitir' })
      .mockResolvedValueOnce({ decision: 'denegar', motivo: 'no' });
    await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch({ ...baseRequest, onPermissionRequest }).events);

    const options = calls[0]!.options;
    expect(options['permissionMode']).toBe('default');
    const input = { command: 'ls' };
    await expect(options['canUseTool']('Bash', input)).resolves.toEqual({ behavior: 'allow', updatedInput: input });
    await expect(options['canUseTool']('Bash', input)).resolves.toEqual({ behavior: 'deny', message: 'no' });
    expect(onPermissionRequest.mock.calls[0]?.[0]).toMatchObject({ tool: 'Bash', detalle: 'ls' });
  });

  it('si el SDK lanza una excepción, el run termina con fin no-ok y el mensaje', async () => {
    const { queryFn } = fakeQuery(async function* () {
      yield init;
      throw new Error('proceso caído');
    });
    const handle = new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest);
    const events = await collect(handle.events);
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'proceso caído' });
    expect(await handle.sessionRef).toBe(SESSION); // la sesión ya se había informado
  });

  it('si el flujo termina sin resultado, lo informa como fallo', async () => {
    const { queryFn } = fakeQuery(async function* () {
      yield init;
    });
    const events = await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest).events);
    expect(events.at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: expect.stringContaining('sin entregar un resultado') });
  });

  it('si nunca hubo sesión, sessionRef se rechaza (sin unhandled rejection)', async () => {
    const { queryFn } = fakeQuery(async function* () {
      yield* []; // un flujo que falla antes de emitir nada
      throw new Error('falla al arrancar');
    });
    const handle = new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest);
    await collect(handle.events);
    await expect(handle.sessionRef).rejects.toThrow(/sin informar una sesión/);
  });

  it('cancel interrumpe el turno y el fin refleja el motivo', async () => {
    const { queryFn, interrupt } = fakeQuery(async function* ({ interrupted }) {
      yield init;
      await interrupted; // el SDK real termina el turno al recibir la interrupción
    });
    const handle = new ClaudeAdapter({ deps: { query: queryFn }, cancelGraceMs: 5_000 }).dispatch(baseRequest);
    const consuming = collect(handle.events);
    await handle.sessionRef; // el run ya arrancó
    await handle.cancel('usuario');

    const events = await consuming;
    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'cancelado: usuario' });
  });

  it('si el proceso ignora la interrupción, se aborta tras el período de gracia', async () => {
    const { queryFn } = fakeQuery(async function* ({ aborted }) {
      yield init;
      await aborted; // ignora la interrupción: solo muere con abort
      throw new Error('AbortError');
    });
    const handle = new ClaudeAdapter({ deps: { query: queryFn }, cancelGraceMs: 20 }).dispatch(baseRequest);
    const consuming = collect(handle.events);
    await handle.sessionRef;
    await handle.cancel('cuelgue');
    const events = await consuming;
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'cancelado: cuelgue' });
  });

  it('corta por tiempo excedido', async () => {
    const { queryFn } = fakeQuery(async function* ({ interrupted }) {
      yield init;
      await interrupted;
    });
    const handle = new ClaudeAdapter({ deps: { query: queryFn }, cancelGraceMs: 5_000 }).dispatch({ ...baseRequest, timeoutMs: 20 });
    const events = await collect(handle.events);
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'tiempo excedido' });
  });

  describe('subagentes en segundo plano: un resultado cierra un turno, no el run', () => {
    const call = (id: string, salida: number, text: string, parent: string | null = null) =>
      msg({
        type: 'assistant',
        session_id: SESSION,
        parent_tool_use_id: parent,
        message: { id, model: 'claude-haiku-5-5', content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: salida } },
      });
    const result = (text: string, salida: number) =>
      msg({ type: 'result', subtype: 'success', is_error: false, result: text, total_cost_usd: 0.1, usage: { input_tokens: 10, output_tokens: salida }, session_id: SESSION });

    it('la respuesta es la del último turno y el fin llega una sola vez, al terminar', async () => {
      const { queryFn } = fakeQuery(async function* () {
        yield init;
        yield call('m1', 1, 'fase 1 en marcha');
        yield result('fase 1 en marcha', 50);
        yield call('s1', 7, 'interno', 'sub1');
        yield init;
        yield call('m2', 1, 'fase 2 en marcha');
        yield init;
        yield call('m3', 1, 'todo listo');
        // Medido con el SDK real: el resultado de un turno intermedio llega junto con el del siguiente.
        yield result('fase 2 en marcha', 30);
        yield result('todo listo', 20);
      });
      const events = await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest).events);

      expect(events.filter((e) => e.tipo === 'fin')).toEqual([{ tipo: 'fin', ok: true, resumen: 'todo listo' }]);
      expect(events.at(-1)?.tipo).toBe('fin');
      // El último `uso` suma todo el run: 4 llamadas, y la salida de los 3 resultados más la del subagente.
      const usos = events.filter((e) => e.tipo === 'uso');
      expect(usos.at(-1)).toMatchObject({ tokensIn: 40, tokensOut: 107 });
    });

    it('si el stream se acaba sin cerrar el último turno no es un éxito, y conserva lo último dicho y el consumo', async () => {
      const { queryFn } = fakeQuery(async function* () {
        yield init;
        yield call('m1', 1, 'fase 1 en marcha');
        yield result('fase 1 en marcha', 50);
        yield init;
        yield call('m2', 5, 'fase 2 a medias');
      });
      const events = await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest).events);

      expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'el agente terminó sin cerrar su último turno', resumen: 'fase 2 a medias' });
      expect(events.filter((e) => e.tipo === 'uso').at(-1)).toMatchObject({ tokensIn: 20 });
    });

    it('cortar por tiempo después del primer resultado es un corte, no un éxito', async () => {
      const { queryFn } = fakeQuery(async function* ({ interrupted }) {
        yield init;
        yield result('fase 1 en marcha', 50);
        await interrupted;
      });
      const handle = new ClaudeAdapter({ deps: { query: queryFn }, cancelGraceMs: 5_000 }).dispatch({ ...baseRequest, timeoutMs: 20 });
      const events = await collect(handle.events);
      expect(events.at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'tiempo excedido' });
    });

    it('cancelar después del primer resultado es una cancelación', async () => {
      const { queryFn } = fakeQuery(async function* ({ interrupted }) {
        yield init;
        yield result('fase 1 en marcha', 50);
        await interrupted;
      });
      const handle = new ClaudeAdapter({ deps: { query: queryFn }, cancelGraceMs: 5_000 }).dispatch(baseRequest);
      const consuming = collect(handle.events);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await handle.cancel('a pedido');
      expect((await consuming).at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'cancelado: a pedido' });
    });

    it('el proceso que falla mientras seguía trabajando es un fallo; al cerrar, después del último resultado, no', async () => {
      const whileWorking = fakeQuery(async function* () {
        yield init;
        yield result('fase 1 en marcha', 50);
        yield call('s1', 1, 'interno', 'sub1');
        throw new Error('el proceso murió');
      });
      expect((await collect(new ClaudeAdapter({ deps: { query: whileWorking.queryFn } }).dispatch(baseRequest).events)).at(-1)).toEqual({ tipo: 'fin', ok: false, error: 'el proceso murió' });

      const onClose = fakeQuery(async function* () {
        yield init;
        yield result('terminé', 5);
        throw new Error('exit 1 al cerrar');
      });
      expect((await collect(new ClaudeAdapter({ deps: { query: onClose.queryFn } }).dispatch(baseRequest).events)).at(-1)).toEqual({ tipo: 'fin', ok: true, resumen: 'terminé' });
    });

    it('sin timeoutMs no hay tope: el run sigue hasta que termina el stream', async () => {
      const { timeoutMs: _sinTope, ...request } = baseRequest;
      const { queryFn } = fakeQuery(async function* () {
        yield init;
        await new Promise((resolve) => setTimeout(resolve, 30));
        yield result('terminé', 5);
      });
      expect((await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(request).events)).at(-1)).toMatchObject({ ok: true, resumen: 'terminé' });
    });
  });

  describe('MCP que solo se usa con una persona aprobando', () => {
    const PROD = 'mssql-produccion-escritura';
    const request = (extra: Partial<DispatchRequest>): DispatchRequest => ({
      ...baseRequest,
      autoApprove: ['Read', `mcp__${PROD}`, `mcp__${PROD}__confirmar_cambio`, 'mcp__mssql-testing__read_data'],
      mcpConAprobacion: [PROD],
      ...extra,
    });
    const optionsOf = async (req: DispatchRequest) => {
      const { queryFn, calls } = fakeQuery(async function* () {
        yield resultOk('ok');
      });
      await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(req).events);
      return calls[0]!.options;
    };

    it('ninguna política lo pre-aprueba: el resto de las pre-aprobadas queda igual', async () => {
      const options = await optionsOf(request({ permisos: 'manual', onPermissionRequest: async () => ({ decision: 'permitir' }) }));
      expect(options['allowedTools']).toEqual(['Read', 'mcp__mssql-testing__read_data']);
    });

    it('con una persona que aprueba, no se prohíbe: cada llamada pasa por canUseTool', async () => {
      const asks: string[] = [];
      const options = await optionsOf(request({ permisos: 'manual', onPermissionRequest: async (ask) => (asks.push(ask.tool), { decision: 'denegar' }) }));
      expect(options['disallowedTools']).toBeUndefined();
      const answer = await options['canUseTool'](`mcp__${PROD}__confirmar_cambio`, { id: 'x' }, { signal: new AbortController().signal });
      expect(answer.behavior).toBe('deny');
      expect(asks).toEqual([`mcp__${PROD}__confirmar_cambio`]);
    });

    it.each(['automatico', 'edicion', 'planificar', 'manual'] as const)('sin quien apruebe (%s, sin aprobaciones interactivas) queda prohibido', async (permisos) => {
      const options = await optionsOf(request({ permisos }));
      expect(options['disallowedTools']).toEqual([`mcp__${PROD}`]);
    });

    it('en automático queda prohibido aunque haya aprobaciones interactivas: bypassPermissions no consulta canUseTool', async () => {
      const options = await optionsOf(request({ permisos: 'automatico', onPermissionRequest: async () => ({ decision: 'permitir' }) }));
      expect(options['permissionMode']).toBe('bypassPermissions');
      expect(options['disallowedTools']).toEqual([`mcp__${PROD}`]);
      expect(options['allowedTools']).not.toContain(`mcp__${PROD}`);
    });

    it('sin la regla, nada cambia', async () => {
      const options = await optionsOf({ ...baseRequest, permisos: 'automatico' });
      expect(options['disallowedTools']).toBeUndefined();
      expect(options['allowedTools']).toEqual(baseRequest.autoApprove);
    });
  });

  it('cancelar antes de que arranque el iterador NO lanza el agente', async () => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield init;
    });
    const handle = new ClaudeAdapter({ deps: { query: queryFn } }).dispatch(baseRequest);
    await handle.cancel('antes de empezar'); // todavía no se consumió el iterador
    const events = await collect(handle.events);
    expect(calls).toHaveLength(0);
    expect(events).toEqual([{ tipo: 'fin', ok: false, error: 'cancelado: antes de empezar' }]);
    await expect(handle.sessionRef).rejects.toThrow(/sin informar una sesión/);
  });
});

describe('ClaudeAdapter — modos de permiso', () => {
  const run = async (request: Partial<DispatchRequest>) => {
    const { queryFn, calls } = fakeQuery(async function* () {
      yield init;
      yield resultOk('ok');
    });
    await collect(new ClaudeAdapter({ deps: { query: queryFn } }).dispatch({ ...baseRequest, ...request }).events);
    return calls[0]!.options;
  };

  it('declara los cuatro modos como capacidad', () => {
    expect(new ClaudeAdapter().capabilities.modosPermiso).toEqual(['manual', 'automatico', 'planificar', 'edicion']);
  });

  it('automatico = bypassPermissions, sin canUseTool (no hay nada que preguntar)', async () => {
    const options = await run({ permisos: 'automatico', onPermissionRequest: vi.fn() });
    expect(options['permissionMode']).toBe('bypassPermissions');
    expect(options['canUseTool']).toBeUndefined();
  });

  it('planificar = plan y edicion = acceptEdits, con canUseTool que pregunta al dashboard', async () => {
    for (const [permisos, mode] of [['planificar', 'plan'], ['edicion', 'acceptEdits']] as const) {
      const options = await run({ permisos, onPermissionRequest: vi.fn() });
      expect(options['permissionMode']).toBe(mode);
      expect(typeof options['canUseTool']).toBe('function');
    }
  });

  it('sin aprobaciones interactivas: manual = dontAsk; planificar y edicion deniegan lo no pre-aprobado en vez de colgarse', async () => {
    expect((await run({}))['permissionMode']).toBe('dontAsk');

    const options = await run({ permisos: 'edicion' });
    expect(options['permissionMode']).toBe('acceptEdits');
    const reply = await (options['canUseTool'] as (t: string, i: object) => Promise<{ behavior: string }>)('Bash', {});
    expect(reply).toMatchObject({ behavior: 'deny' });
  });

  it('un modo no declarado se rechaza en el despacho', () => {
    const adapter = new ClaudeAdapter();
    expect(() => adapter.dispatch({ ...baseRequest, permisos: 'sudo' as never })).toThrow(/Modo de permisos inválido/);
  });
});

describe('ClaudeAdapter.listSessions / probe', () => {
  const deps = (listSessions: ClaudeAdapterDeps['listSessions']) => ({ listSessions });

  it('mapea la metadata de sesiones del SDK al formato normalizado', async () => {
    const listSessions = vi.fn().mockResolvedValue([
      { sessionId: 'a', summary: 'Resumen', lastModified: 1_700_000_000_000, fileSize: 1234, cwd: '/p/o' },
      { sessionId: 'b', summary: 'Auto', customTitle: 'Mi título', lastModified: 1 },
    ]);
    const adapter = new ClaudeAdapter({ deps: deps(listSessions) });
    expect(await adapter.listSessions('/p/o')).toEqual([
      { sessionRef: 'a', cwd: '/p/o', titulo: 'Resumen', ultimaActividad: 1_700_000_000_000, bytes: 1234 },
      { sessionRef: 'b', cwd: '/p/o', titulo: 'Mi título', ultimaActividad: 1 },
    ]);
    expect(listSessions).toHaveBeenCalledWith({ dir: '/p/o' });
  });

  it('sin cwd lista todas las sesiones', async () => {
    const listSessions = vi.fn().mockResolvedValue([]);
    await new ClaudeAdapter({ deps: deps(listSessions) }).listSessions();
    expect(listSessions).toHaveBeenCalledWith({});
  });

  it('probe informa saludable si puede leer el almacén y no saludable si falla', async () => {
    expect((await new ClaudeAdapter({ deps: deps(vi.fn().mockResolvedValue([])) }).probe()).saludable).toBe(true);
    const broken = await new ClaudeAdapter({ deps: deps(vi.fn().mockRejectedValue(new Error('EACCES'))) }).probe();
    expect(broken).toMatchObject({ saludable: false, detalle: expect.stringContaining('EACCES') });
  });

  it('probe con un ejecutable inexistente informa no saludable', async () => {
    const result = await new ClaudeAdapter({ executablePath: '/no/existe/claude' }).probe();
    expect(result.saludable).toBe(false);
  });

  it('renombrar y eliminar delegan en el SDK y están declarados como capacidad', async () => {
    const renameSession = vi.fn().mockResolvedValue(undefined);
    const deleteSession = vi.fn().mockResolvedValue(undefined);
    const adapter = new ClaudeAdapter({ deps: { renameSession, deleteSession } });

    expect(adapter.capabilities).toMatchObject({ renombrarSesion: true, eliminarSesion: true });
    await adapter.renameSession('abc', 'Nuevo título');
    expect(renameSession).toHaveBeenCalledWith('abc', 'Nuevo título');
    await adapter.deleteSession('abc');
    expect(deleteSession).toHaveBeenCalledWith('abc');
  });
});

describe('ClaudeAdapter.busySessions', () => {
  it('devuelve las sesiones abiertas en otros procesos, indexadas por sessionRef, con una descripción', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aisd-busy-'));
    try {
      writeFileSync(join(dir, '1.json'), JSON.stringify({ pid: 1, sessionId: 'abierta', procStart: 'x', kind: 'interactive', entrypoint: 'cli', status: 'busy' }));
      writeFileSync(join(dir, '2.json'), JSON.stringify({ pid: 2, sessionId: 'cerrada', procStart: 'x', kind: 'interactive' }));
      const adapter = new ClaudeAdapter({ sessionsDir: dir, isProcessAlive: async (pid) => pid === 1 });
      expect(await adapter.busySessions()).toEqual(new Map([['abierta', 'abierta en cli (pid 1, busy)']]));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sin registro de sesiones devuelve un mapa vacío', async () => {
    const adapter = new ClaudeAdapter({ sessionsDir: '/no/existe/jamas' });
    expect((await adapter.busySessions()).size).toBe(0);
  });
});

describe('ClaudeAdapter.readTranscript', () => {
  it('devuelve el texto de la conversación principal, sin herramientas, subagentes ni avisos del CLI', async () => {
    const msg = (type: string, content: unknown, parent: string | null = null) => ({ type, uuid: 'u', session_id: 's', message: { content }, parent_tool_use_id: parent, parent_agent_id: null });
    const getSessionMessages = vi.fn().mockResolvedValue([
      msg('user', 'Arreglá el login<system-reminder>contexto</system-reminder>'),
      msg('assistant', [{ type: 'thinking', thinking: '…' }, { type: 'text', text: 'Reviso.' }, { type: 'tool_use', id: 't', name: 'Read', input: {} }]),
      msg('user', [{ type: 'tool_result', tool_use_id: 't', content: 'archivo' }]),
      msg('assistant', [{ type: 'text', text: 'Hallazgo del subagente' }], 'tool-1'),
      msg('user', '<command-name>/clear</command-name>'),
      msg('system', 'compactado'),
      msg('assistant', [{ type: 'text', text: 'Listo: era el token.' }]),
    ]);
    const adapter = new ClaudeAdapter({ deps: { getSessionMessages } });

    expect(await adapter.readTranscript('s')).toEqual([
      { rol: 'persona', texto: 'Arreglá el login' },
      { rol: 'agente', texto: 'Reviso.' },
      { rol: 'agente', texto: 'Listo: era el token.' },
    ]);
    expect(getSessionMessages).toHaveBeenCalledWith('s');
  });
});

describe('directoryOptions', () => {
  it('sin carpetas extra no toca las opciones', () => {
    expect(directoryOptions({})).toEqual({});
    expect(directoryOptions({ directoriosAdicionales: [], directoriosLectura: [] })).toEqual({});
  });

  it('las de trabajo se abren sin reglas', () => {
    expect(directoryOptions({ directoriosAdicionales: ['/p/front'] })).toEqual({ additionalDirectories: ['/p/front'] });
  });

  it('las de lectura se abren con reglas de deny para editar y para leer secretos, con la ruta absoluta en doble barra', () => {
    const options = directoryOptions({ directoriosAdicionales: ['/p/front'], directoriosLectura: ['/p/docs'] });
    expect(options.additionalDirectories).toEqual(['/p/front', '/p/docs']);
    const deny = (options.settings as { permissions: { deny: string[] } }).permissions.deny;
    expect(deny).toContain('Edit(//p/docs/**)');
    expect(deny).toContain('Read(//p/docs/**/.env)');
    expect(deny).toContain('Read(//p/docs/**/*.pem)');
    expect(deny.some((rule) => rule.includes('/p/front'))).toBe(false);
  });
});
