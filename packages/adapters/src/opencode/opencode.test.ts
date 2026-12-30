import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { DispatchRequest } from '@aisd/core';
import { assertEventContract, collect, makeFakeCli } from '../cli/fake-cli';
import { buildOpenCodeArgs, buildOpenCodeConfig, normalizeProviderBlock, openCodePermissions, openCodeVersionError, OpenCodeAdapter } from './opencode-adapter';
import { OpenCodeEventParser } from './opencode-events';

const request: DispatchRequest = {
  cwd: process.cwd(),
  prompt: '--arreglá esto',
  modelo: 'deepseek-flash',
  timeoutMs: 10_000,
  autoApprove: [],
  env: { PATH: process.env['PATH'] ?? '' },
};

const HAPPY = `
emit({ type: 'step_start', sessionID: 'ses_1', part: { type: 'step-start' } });
emit({ type: 'tool_use', sessionID: 'ses_1', part: { id: 'p1', callID: 'c1', tool: 'bash', state: { status: 'completed', input: { command: 'ls' }, output: 'a b' } } });
emit({ type: 'text', sessionID: 'ses_1', part: { type: 'text', text: 'Listo.' } });
emit({ type: 'step_finish', sessionID: 'ses_1', part: { reason: 'stop', cost: 0.002, tokens: { input: 100, output: 20 } } });
`;

describe('buildOpenCodeArgs / buildOpenCodeConfig', () => {
  it('modelo como proveedor/modelo y prompt tras "--"', () => {
    const args = buildOpenCodeArgs({ ...request, esfuerzo: 'high', sessionRef: 'ses_9' }, 'deepseek');
    // `--standalone`: sin él, el servicio de fondo de OpenCode 2 ignora los permisos y el proveedor del run. El esfuerzo viaja pegado al modelo.
    expect(args).toEqual(['run', '--standalone', '--format', 'json', '--model', 'deepseek/deepseek-flash#high', '--session', 'ses_9', '--', '--arreglá esto']);
    expect(buildOpenCodeArgs(request, 'deepseek')).toContain('deepseek/deepseek-flash');
  });

  it('la política se traduce a permisos explícitos (lo no aprobado se deniega)', () => {
    // Gana la ÚLTIMA regla que calza: primero se deniega todo y después se habilita lo permitido.
    const efecto = (reglas: ReturnType<typeof openCodePermissions>, accion: string) => reglas.filter((r) => r.action === accion || r.action === '*').at(-1)?.effect;
    const nada = openCodePermissions({ autoApprove: [] });
    expect(nada[0]).toEqual({ action: '*', resource: '*', effect: 'deny' });
    expect(['read', 'grep', 'glob'].map((a) => efecto(nada, a))).toEqual(['allow', 'allow', 'allow']);
    expect(['edit', 'shell', 'webfetch', 'websearch', 'external_directory', 'subagent', 'mcp_algo'].map((a) => efecto(nada, a))).toEqual(Array(7).fill('deny'));
    const politica = openCodePermissions({ autoApprove: ['Edit', 'Bash'] });
    expect(['edit', 'shell', 'webfetch', 'external_directory'].map((a) => efecto(politica, a))).toEqual(['allow', 'allow', 'deny', 'deny']);
    expect(buildOpenCodeConfig({ autoApprove: [] }, 'p', undefined)['permissions']).toEqual(nada);
    expect(buildOpenCodeConfig({ autoApprove: [] }, 'p', undefined)).not.toHaveProperty('permission'); // el nombre de la versión 1: OpenCode 2 lo ignora
  });

  it('el modo de permisos manda sobre la política: planificar solo lee, edición no ejecuta, automático todo', () => {
    const efecto = (modo: 'planificar' | 'edicion' | 'automatico', accion: string) => openCodePermissions({ autoApprove: ['Edit', 'Bash', 'WebFetch'], permisos: modo }).filter((r) => r.action === accion || r.action === '*').at(-1)?.effect;
    expect(['read', 'edit', 'shell', 'webfetch', 'external_directory'].map((a) => efecto('planificar', a))).toEqual(['allow', 'deny', 'deny', 'deny', 'deny']);
    expect(['read', 'edit', 'shell', 'webfetch', 'external_directory'].map((a) => efecto('edicion', a))).toEqual(['allow', 'allow', 'deny', 'deny', 'deny']);
    expect(['read', 'edit', 'shell', 'webfetch'].map((a) => efecto('automatico', a))).toEqual(['allow', 'allow', 'allow', 'allow']);
  });

  it('declara los cuatro modos y rechaza uno desconocido', () => {
    const adapter = new OpenCodeAdapter({ provider: 'deepseek' });
    expect(adapter.capabilities.modosPermiso).toEqual(['manual', 'planificar', 'edicion', 'automatico']);
    expect(() => adapter.dispatch({ ...request, permisos: 'otro' as never })).toThrow(/Modo de permisos inválido/);
  });

  it('una versión 1 de OpenCode no sirve: no tiene con qué garantizar los permisos', () => {
    expect(openCodeVersionError('1.4.2')).toMatch(/versión 2 o superior/);
    expect(openCodeVersionError('v2.2.5')).toBeNull();
    expect(openCodeVersionError('opencode 3.0.0')).toBeNull();
    expect(openCodeVersionError(undefined)).toBeNull();
  });

  it('un bloque de proveedor de la versión 1 (npm + options) se lleva al formato de la 2 (package + settings)', () => {
    expect(normalizeProviderBlock({ npm: '@ai-sdk/openai-compatible', name: 'X', options: { baseURL: 'http://x/v1' }, models: { m: { name: 'm' } } })).toEqual({
      package: '@opencode/ai/providers/openai-compatible',
      name: 'X',
      settings: { baseURL: 'http://x/v1' },
      models: { m: { name: 'm' } },
    });
    const nuevo = { package: '@opencode/ai/providers/openai-compatible', settings: { baseURL: 'http://x/v1' } };
    expect(normalizeProviderBlock(nuevo)).toEqual(nuevo);
  });

  it('inyecta solo el bloque del proveedor pedido', () => {
    const config = buildOpenCodeConfig({ autoApprove: [] }, 'ollama', { npm: '@ai-sdk/openai-compatible' });
    expect(config['providers']).toEqual({ ollama: { package: '@opencode/ai/providers/openai-compatible' } });
    expect(buildOpenCodeConfig({ autoApprove: [] }, 'deepseek', undefined)).not.toHaveProperty('providers');
  });
});

describe('OpenCodeEventParser', () => {
  it('traduce un paso completo y acumula tokens y costo', () => {
    const parser = new OpenCodeEventParser('m');
    const lines = [
      { type: 'step_start', sessionID: 's' },
      { type: 'text', sessionID: 's', part: { text: 'hola' } },
      { type: 'step_finish', sessionID: 's', part: { tokens: { input: 10, output: 2 }, cost: 0.5 } },
      { type: 'step_start', sessionID: 's' },
      { type: 'step_finish', sessionID: 's', part: { tokens: { input: 5, output: 1, cache: { read: 100, write: 20 } }, cost: 0.25 } },
    ];
    const events = lines.flatMap((l) => parser.parse(l));
    expect(events.map((e) => e.tipo)).toEqual(['inicio', 'texto', 'uso', 'uso']);
    // La caché suma a la entrada; el contexto es el prompt del último paso.
    expect(events.at(-1)).toEqual({ tipo: 'uso', tokensIn: 135, tokensOut: 3, cacheLectura: 100, cacheEscritura: 20, contexto: 125, costoUsd: 0.75 });
    expect(parser.end({ code: 0, signal: null })).toEqual([{ tipo: 'fin', ok: true, resumen: 'hola' }]);
  });

  it('una herramienta en curso y luego completada se anuncia una sola vez', () => {
    const parser = new OpenCodeEventParser('m');
    const running = parser.parse({ type: 'tool_use', sessionID: 's', part: { callID: 'c', tool: 'edit', state: { status: 'running', input: { filePath: 'a.ts' } } } });
    const done = parser.parse({ type: 'tool_use', sessionID: 's', part: { callID: 'c', tool: 'edit', state: { status: 'error', error: 'sin permiso' } } });
    expect(running.map((e) => e.tipo)).toEqual(['inicio', 'herramienta']);
    expect(done).toEqual([{ tipo: 'herramienta_fin', nombre: 'edit', ok: false, resumen: 'sin permiso' }]);
  });

  it('un error informado hace fallar el run aunque el proceso salga en 0', () => {
    const parser = new OpenCodeEventParser('m');
    parser.parse({ type: 'step_start', sessionID: 's' });
    parser.parse({ type: 'error', sessionID: 's', error: { name: 'APIError', data: { message: 'clave inválida' } } });
    expect(parser.end({ code: 0, signal: null })).toEqual([{ tipo: 'fin', ok: false, error: 'APIError: clave inválida' }]);
  });

  it('salir a mitad de un paso o con código distinto de 0 no es un éxito', () => {
    const open = new OpenCodeEventParser('m');
    open.parse({ type: 'step_start', sessionID: 's' });
    expect(open.end({ code: 0, signal: null })).toBeNull();
    const bad = new OpenCodeEventParser('m');
    bad.parse({ type: 'text', sessionID: 's', part: { text: 'x' } });
    expect(bad.end({ code: 1, signal: null })).toBeNull();
  });

  it('si nunca hubo sesión deja que explique el stderr', () => {
    expect(new OpenCodeEventParser('m').end({ code: 0, signal: null })).toBeNull();
  });

  it('ignora basura', () => {
    const parser = new OpenCodeEventParser('m');
    for (const junk of [null, 3, [], {}, { type: 1 }, { type: 'tool_use' }]) expect(parser.parse(junk).every((e) => e.tipo !== 'fin')).toBe(true);
  });
});

describe('OpenCodeAdapter con un binario simulado', () => {
  it('turno completo: contrato de eventos, config por entorno y argumentos', async () => {
    const fake = await makeFakeCli(`process.stdout.write('') ; ${HAPPY}
      (await import('node:fs')).writeFileSync(process.argv[1] + '.env', process.env.OPENCODE_CONFIG_CONTENT ?? '');`);
    const adapter = new OpenCodeAdapter({ executablePath: fake.path, provider: 'deepseek', providerBlock: { options: { apiKey: '{env:DEEPSEEK_API_KEY}' } } });
    const handle = adapter.dispatch({ ...request, autoApprove: ['Bash'] });
    const events = await collect(handle);
    assertEventContract(events);
    expect(await handle.sessionRef).toBe('ses_1');
    expect(events.map((e) => e.tipo)).toEqual(['inicio', 'herramienta', 'herramienta_fin', 'texto', 'uso', 'fin']);
    expect(events.at(-1)).toEqual({ tipo: 'fin', ok: true, resumen: 'Listo.' });
    expect((await fake.recorded()).argv).toEqual(buildOpenCodeArgs({ ...request, autoApprove: ['Bash'] }, 'deepseek'));

    const { readFile } = await import('node:fs/promises');
    const config = JSON.parse(await readFile(`${fake.path}.env`, 'utf8')) as Record<string, any>;
    expect(config.permissions.at(-1)).toEqual({ action: 'shell', resource: '*', effect: 'allow' });
    expect(config.providers.deepseek.settings.apiKey).toBe('{env:DEEPSEEK_API_KEY}'); // la clave sigue siendo una referencia, no el valor
  });

  it('salida con código 1 sin resultado informa el stderr', async () => {
    const fake = await makeFakeCli(`console.error('provider no configurado'); process.exit(1);`);
    const events = await collect(new OpenCodeAdapter({ executablePath: fake.path, provider: 'x' }).dispatch(request));
    assertEventContract(events);
    expect((events.at(-1) as { error: string }).error).toContain('provider no configurado');
  });

  it('cancelar termina con el motivo', async () => {
    const fake = await makeFakeCli(`emit({ type: 'step_start', sessionID: 'ses_c' }); await sleep(60000);`);
    const handle = new OpenCodeAdapter({ executablePath: fake.path, provider: 'x' }).dispatch(request);
    const collected = collect(handle);
    await handle.sessionRef;
    await handle.cancel('basta');
    expect((await collected).at(-1)).toMatchObject({ tipo: 'fin', ok: false, error: 'cancelado: basta' });
  });

  it('esfuerzo: solo los niveles configurados; sin niveles no se ofrece', () => {
    const none = new OpenCodeAdapter({ executablePath: '/x', provider: 'x' });
    expect(() => none.dispatch({ ...request, esfuerzo: 'high' })).toThrow(/no permite elegir/);
    const some = new OpenCodeAdapter({ executablePath: '/x', provider: 'x', esfuerzos: ['low', 'high'] });
    expect(() => some.dispatch({ ...request, esfuerzo: 'max' })).toThrow(/válidos: low, high/);
  });

  it('lista las sesiones de OpenCode y filtra por directorio', async () => {
    const list = JSON.stringify([
      { id: 'ses_a', title: 'Una', directory: '/p', time: { updated: 2000.5 } },
      { id: 'ses_b', title: '', directory: '/q', updated: 3000 },
      { nope: true },
    ]);
    const fake = await makeFakeCli(`if (process.argv[2] === 'session') console.log(${JSON.stringify(list)});`);
    const adapter = new OpenCodeAdapter({ executablePath: fake.path, provider: 'x' });
    expect((await adapter.listSessions()).map((s) => s.sessionRef)).toEqual(['ses_b', 'ses_a']);
    expect(await adapter.listSessions('/p')).toEqual([{ sessionRef: 'ses_a', cwd: '/p', ultimaActividad: 2000, titulo: 'Una' }]);
  });

  it('listSessions devuelve vacío si el binario falla o responde basura', async () => {
    expect(await new OpenCodeAdapter({ executablePath: '/no/existe', provider: 'x' }).listSessions()).toEqual([]);
    const fake = await makeFakeCli(`console.log('no es json')`);
    expect(await new OpenCodeAdapter({ executablePath: fake.path, provider: 'x' }).listSessions()).toEqual([]);
  });
});

describe('OpenCodeAdapter.probe', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())));

  async function listen(handler: (url: string, auth: string | undefined) => { status: number; body: unknown }): Promise<string> {
    server = createServer((req, res) => {
      const { status, body } = handler(req.url ?? '', req.headers.authorization);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
  }

  it('descubre los modelos reales de un servidor local OpenAI-compatible (servidor HTTP real)', async () => {
    const baseURL = await listen((url) => (url === '/v1/models' ? { status: 200, body: { data: [{ id: 'qwen3-coder:30b' }, { id: 'llama3' }] } } : { status: 404, body: {} }));
    const fake = await makeFakeCli('');
    const result = await new OpenCodeAdapter({ executablePath: fake.path, provider: 'ollama', baseURL }).probe();
    expect(result).toMatchObject({ saludable: true, version: 'fake-cli 9.9.9', modelosDetectados: ['qwen3-coder:30b', 'llama3'] });
  });

  it('toma la baseURL del bloque del proveedor si no se pasó aparte', async () => {
    const baseURL = await listen(() => ({ status: 200, body: { data: [{ id: 'm1' }] } }));
    const fake = await makeFakeCli('');
    const result = await new OpenCodeAdapter({ executablePath: fake.path, provider: 'lmstudio', providerBlock: { options: { baseURL } } }).probe();
    expect(result.modelosDetectados).toEqual(['m1']);
  });

  it('un servidor local caído hace al agente NO saludable, con el motivo', async () => {
    const baseURL = await listen(() => ({ status: 200, body: {} }));
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = undefined;
    const fake = await makeFakeCli('');
    const result = await new OpenCodeAdapter({ executablePath: fake.path, provider: 'ollama', baseURL }).probe();
    expect(result.saludable).toBe(false);
    expect(result.detalle).toContain('No se pudo consultar');
  });

  it('un proveedor remoto con clave (Gemini): la manda como Bearer y quita el «models/» de los ids', async () => {
    const baseURL = await listen((url, auth) =>
      auth === 'Bearer sk-horno-123' && url === '/v1/models'
        ? { status: 200, body: { object: 'list', data: [{ id: 'models/gemini-3.5-flash', object: 'model' }, { id: 'models/gemini-3.1-pro-preview' }] } }
        : { status: 401, body: { error: { message: 'API key missing' } } },
    );
    const fake = await makeFakeCli('');
    const adapter = new OpenCodeAdapter({ executablePath: fake.path, provider: 'gemini', providerBlock: { options: { baseURL, apiKey: '{env:CLAVE_HORNO}' } } });
    expect(await adapter.probe({ CLAVE_HORNO: 'sk-horno-123' })).toMatchObject({ saludable: true, modelosDetectados: ['gemini-3.5-flash', 'gemini-3.1-pro-preview'] });

    // Sin la clave en el entorno, o con una inválida: el motivo, sin mostrar la clave.
    const sinClave = await adapter.probe({});
    expect(sinClave).toMatchObject({ saludable: false, detalle: expect.stringContaining('401: el proveedor pide una clave de API y no hay ninguna cargada') });
    const mala = await adapter.probe({ CLAVE_HORNO: 'sk-equivocada' });
    expect(mala.detalle).toContain('401: la clave de API no es válida');
    expect(mala.detalle).not.toContain('sk-equivocada');
  });

  it('un servidor que responde error HTTP es no saludable', async () => {
    const baseURL = await listen(() => ({ status: 500, body: {} }));
    const fake = await makeFakeCli('');
    const result = await new OpenCodeAdapter({ executablePath: fake.path, provider: 'ollama', baseURL }).probe();
    expect(result).toMatchObject({ saludable: false, detalle: expect.stringContaining('500') });
  });

  it('sin baseURL pregunta a OpenCode por los modelos y filtra los del proveedor (la 2.x rechaza un argumento extra)', async () => {
    const fake = await makeFakeCli(`if (process.argv[2] === 'models' && process.argv.length > 3) { console.error('Unexpected positional argument'); process.exit(1); }
if (process.argv[2] === 'models') console.log('deepseek/deepseek-flash\\ndeepseek/deepseek-pro\\nopenai/gpt-x');`);
    const result = await new OpenCodeAdapter({ executablePath: fake.path, provider: 'deepseek' }).probe();
    expect(result).toMatchObject({ saludable: true, modelosDetectados: ['deepseek-flash', 'deepseek-pro'] });
  });

  it('binario inexistente: no saludable', async () => {
    expect((await new OpenCodeAdapter({ executablePath: '/no/existe', provider: 'x' }).probe()).saludable).toBe(false);
  });
});

describe('OpenCode no acepta valores que el CLI leería como opciones', () => {
  it.each([{ modelo: '--yolo' }, { sessionRef: '-c' }])('rechaza %j', (over) => {
    expect(() => new OpenCodeAdapter({ executablePath: '/x', provider: 'x' }).dispatch({ ...request, ...over })).toThrow(/inválido/);
  });
});
