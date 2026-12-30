import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHarness, type Harness } from '../test/harness';
import { UpstreamError, ValidationError } from './errors';
import { improverInstructions, PromptImprover, stripThinking } from './prompt-improver';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.close());

const ok = (content: unknown) =>
  vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 }));

const improver = (fetchFn: typeof fetch) => new PromptImprover({ settings: h.settings, fetchFn });
const input = { titulo: 'Login', descripcion: 'arreglar el login que falla con acentos', rol: 'implementar' };

describe('PromptImprover', () => {
  it('llama al servidor local (OpenAI-compatible) y devuelve el prompt', async () => {
    const fetchFn = ok('Objetivo: arreglar el login…');
    expect(await improver(fetchFn).improve(input)).toBe('Objetivo: arreglar el login…');

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(String(url)).toBe('http://127.0.0.1:1234/v1/chat/completions'); // LM Studio por defecto
    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.model).toBeUndefined(); // modelo vacío = el que el servidor tenga cargado
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content).toMatch(/NO inventes/);
    expect(body.messages[1].content).toContain('arreglar el login que falla con acentos');
    expect(body.messages[1].content).toContain('Rol del agente');
  });

  it('usa la URL y el modelo configurados (p. ej. Ollama)', async () => {
    await h.settings.update({ mejoraUrl: 'http://localhost:11434', mejoraModelo: 'qwen2.5:3b' });
    const fetchFn = ok('listo');
    await improver(fetchFn).improve(input);
    expect(String(fetchFn.mock.calls[0]![0])).toBe('http://localhost:11434/v1/chat/completions');
    expect(JSON.parse((fetchFn.mock.calls[0]![1] as RequestInit).body as string).model).toBe('qwen2.5:3b');
  });

  it('SOLO acepta servidores locales: una URL externa se rechaza sin llamar a nada', async () => {
    await h.settings.update({ mejoraUrl: 'https://api.example.com' });
    const fetchFn = ok('nunca');
    await expect(improver(fetchFn).improve(input)).rejects.toThrow(/debe ser LOCAL/);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('una URL inválida o no-http se rechaza como error de configuración', async () => {
    await h.settings.update({ mejoraUrl: 'no-es-una-url' });
    await expect(improver(ok('x')).improve(input)).rejects.toBeInstanceOf(ValidationError);
    await h.settings.update({ mejoraUrl: 'file:///etc/passwd' });
    await expect(improver(ok('x')).improve(input)).rejects.toBeInstanceOf(ValidationError);
  });

  it('sin descripción no hay nada que mejorar', async () => {
    const fetchFn = ok('x');
    await expect(improver(fetchFn).improve({ titulo: 'T', descripcion: '   ' })).rejects.toBeInstanceOf(ValidationError);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('si el servidor no está corriendo, el error dice cómo arreglarlo (y es 502, no 500)', async () => {
    const fetchFn = vi.fn().mockRejectedValue(new TypeError('fetch failed'));
    const error = await improver(fetchFn).improve(input).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UpstreamError);
    expect((error as Error).message).toMatch(/LM Studio u Ollama/);
    expect((error as Error).message).toContain('http://127.0.0.1:1234');
  });

  it('un estado no-ok del servidor viaja con su detalle (acotado)', async () => {
    const fetchFn = vi.fn().mockResolvedValue(new Response('model "x" not found', { status: 404 }));
    await expect(improver(fetchFn).improve(input)).rejects.toThrow(/404: model "x" not found/);
  });

  it('una respuesta sin texto es un error claro, no un prompt vacío', async () => {
    await expect(improver(ok('')).improve(input)).rejects.toThrow(/no devolvió texto/);
    await expect(improver(ok(null)).improve(input)).rejects.toThrow(/no devolvió texto/);
  });

  it('descarta el razonamiento <think> de los modelos locales y recorta espacios', async () => {
    expect(await improver(ok('<think>mmm\nvamos a ver</think>\n\nEl prompt final')).improve(input)).toBe('El prompt final');
    expect(stripThinking('sin tags')).toBe('sin tags');
    // Algunos servidores cortan el tag de apertura: si aparece el cierre, lo anterior era razonamiento.
    expect(stripThinking('pensando…</think>respuesta')).toBe('respuesta');
  });
});

describe('PromptImprover con un servidor HTTP real', () => {
  const servers: Server[] = [];
  afterEach(() => Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done)))));
  const listen = (handler: Parameters<typeof createServer>[1]) =>
    new Promise<number>((done) => {
      const server = createServer(handler);
      servers.push(server);
      server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port));
    });

  it('no sigue una redirección: la descripción nunca llega al destino del 307', async () => {
    const received: string[] = [];
    const target = await listen((req, res) => {
      received.push(req.url ?? '');
      res.end('{}');
    });
    const local = await listen((_req, res) => {
      res.writeHead(307, { location: `http://127.0.0.1:${target}/robado` });
      res.end();
    });
    await h.settings.update({ mejoraUrl: `http://127.0.0.1:${local}` });
    await expect(new PromptImprover({ settings: h.settings }).improve(input)).rejects.toThrow(UpstreamError);
    expect(received).toEqual([]);
  });
});

describe('PromptImprover con un agente', () => {
  const withAgent = (fetchFn = vi.fn()) =>
    new PromptImprover({ settings: h.settings, fetchFn, adapters: h.adapters, processEnv: { PATH: '/usr/bin', CLAVE_HORNO: 'sk-horno-123', OTRA: 'no' }, secrets: () => ['secreto-local'] });

  it('usa el agente y el modelo elegidos en una consulta efímera, en una carpeta temporal que después se borra', async () => {
    await h.settings.update({ mejoraAgente: 'fake', mejoraAgenteModelo: 'fake-chico' });
    const fetchFn = vi.fn();
    h.adapter.script = async function* () {
      yield { tipo: 'texto', texto: 'borrador', parcial: false };
      yield { tipo: 'fin', ok: true, resumen: 'Objetivo: arreglar el login.' };
    };
    expect(await withAgent(fetchFn).improve(input)).toBe('Objetivo: arreglar el login.');
    expect(fetchFn).not.toHaveBeenCalled(); // no toca el servidor local

    const request = h.adapter.requests[0]!;
    expect(request).toMatchObject({ modelo: 'fake-chico', efimera: true, autoApprove: [], permisos: 'manual' });
    expect(request.sessionRef).toBeUndefined();
    expect(request.prompt).toMatch(/NO inventes/);
    expect(request.prompt).toContain('arreglar el login que falla con acentos');
    expect(request.env).toEqual({ PATH: '/usr/bin' }); // el entorno armado desde cero, sin variables ajenas
    expect(request.cwd).toMatch(/aisd-mejora-/);
    expect(existsSync(request.cwd)).toBe(false);
  });

  it('sin modelo elegido usa el primero del agente; sin resumen, el último texto completo', async () => {
    await h.settings.update({ mejoraAgente: 'fake' });
    h.adapter.script = async function* () {
      yield { tipo: 'texto', texto: 'parcial', parcial: true };
      yield { tipo: 'texto', texto: 'Prompt final', parcial: false };
      yield { tipo: 'fin', ok: true };
    };
    expect(await withAgent().improve(input)).toBe('Prompt final');
    expect(h.adapter.requests[0]?.modelo).toBe('fake');
  });

  it('errores claros: agente inexistente, fallo del agente (sin filtrar secretos) y respuesta vacía', async () => {
    await h.settings.update({ mejoraAgente: 'otro' });
    await expect(withAgent().improve(input)).rejects.toThrow(/no está configurado/);

    await h.settings.update({ mejoraAgente: 'fake' });
    h.adapter.script = async function* () {
      yield { tipo: 'fin', ok: false, error: 'falló con secreto-local' };
    };
    const failure = withAgent().improve(input);
    await expect(failure).rejects.toThrow(UpstreamError);
    await expect(failure).rejects.not.toThrow(/secreto-local/);

    h.adapter.script = async function* () {
      yield { tipo: 'fin', ok: true, resumen: '   ' };
    };
    await expect(withAgent().improve(input)).rejects.toThrow(/no devolvió texto/);
  });
});

describe('el mejorador sabe dónde cae su texto (complementa a la plantilla, no la pisa)', () => {
  const systemOf = (fetchFn: ReturnType<typeof ok>) => JSON.parse((fetchFn.mock.calls[0]![1] as RequestInit).body as string).messages[0].content as string;

  it('con plantilla: le muestra la plantilla guardada del rol y le pide escribir solo el pedido', async () => {
    const fetchFn = ok('listo');
    const roleTemplate = vi.fn().mockResolvedValue('Auditá {{titulo}} con cuidado.\n{{descripcion}}');
    await new PromptImprover({ settings: h.settings, fetchFn, roleTemplate }).improve({ ...input, rol: 'seguridad' });
    expect(roleTemplate).toHaveBeenCalledWith('seguridad');
    const system = systemOf(fetchFn);
    expect(system).toContain('SOLO el pedido');
    expect(system).toContain('Auditá {{titulo}} con cuidado.');
    expect(system).not.toContain('SIN plantilla');
  });

  it('sin plantilla guardada usa la inicial del rol; sin plantilla (directo) pide un prompt autosuficiente', async () => {
    expect(improverInstructions({ rol: 'revisar' }, null)).not.toContain('SOLO el pedido');
    const fetchFn = ok('listo');
    await new PromptImprover({ settings: h.settings, fetchFn, roleTemplate: async () => null }).improve({ ...input, rol: 'revisar' });
    expect(systemOf(fetchFn)).toContain('Buscá bugs'); // la plantilla inicial de revisar

    const direct = ok('listo');
    const roleTemplate = vi.fn();
    await new PromptImprover({ settings: h.settings, fetchFn: direct, roleTemplate }).improve({ ...input, rol: 'directo' });
    expect(roleTemplate).not.toHaveBeenCalled();
    expect(systemOf(direct)).toContain('SIN plantilla');
    expect(JSON.parse((direct.mock.calls[0]![1] as RequestInit).body as string).messages[1].content).toContain('Rol del agente que la ejecutará: sin plantilla');
  });

  it('con más pasos, avisa que el mismo pedido llega a cada uno', () => {
    expect(improverInstructions({ rol: 'implementar', otrosRoles: ['revisar', 'directo'] }, 'x')).toContain('(revisar, sin plantilla)');
    expect(improverInstructions({ rol: 'implementar' }, 'x')).not.toContain('más pasos');
  });

  it('con un agente, las mismas instrucciones van al principio de su prompt', async () => {
    await h.settings.update({ mejoraAgente: 'fake' });
    await new PromptImprover({ settings: h.settings, adapters: h.adapters, processEnv: { PATH: '/usr/bin' } }).improve({ ...input, rol: 'directo' });
    expect(h.adapter.requests[0]?.prompt).toMatch(/SIN plantilla[\s\S]*No uses herramientas/);
  });
});
