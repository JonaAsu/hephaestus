import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildAgentEnv, DEFAULT_ROLE_TEMPLATES, DIRECT_ROLE, redactSecrets, resolveConnection } from '@aisd/core';
import type { AdapterEntry } from './adapters';
import type { SettingsService } from './settings-service';
import { UpstreamError, ValidationError } from './errors';

/** Solo direcciones locales: la descripción de una tarea puede nombrar proyectos y no debe salir de esta máquina. */
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

const TIMEOUT_MS = 120_000; // un modelo local chico puede tardar en cargar la primera vez
const AGENT_TIMEOUT_MS = 180_000; // un agente arranca su CLI y responde por la red

const SYSTEM_PROMPT = [
  'Convertís la descripción de una tarea en un prompt claro para un agente de código.',
  'Reglas estrictas:',
  '- Conservá TODO lo pedido y NO inventes requisitos, archivos, rutas ni tecnologías que no estén en la descripción.',
  '- Estructurá: objetivo, contexto/alcance y criterios de aceptación (solo si se deducen de lo escrito).',
  '- Mantené el idioma original de la descripción.',
  '- Respondé SOLO con el prompt, sin preámbulos, sin comillas y sin explicar qué cambiaste.',
].join('\n');

export interface ImproveInput {
  titulo: string;
  descripcion: string;
  /** Rol del primer paso (implementar, revisar… o `directo` = sin plantilla), si ya se eligió. */
  rol?: string;
  /** Roles de los pasos siguientes de un pipeline: el mismo pedido llega a cada uno. */
  otrosRoles?: readonly string[];
}

/**
 * Las reglas del mejorador más DÓNDE va a caer su texto, para que complemente a la plantilla en vez de pisarla:
 * con plantilla, el texto es solo el pedido (la plantilla ya pone título, componentes, resultado del paso anterior e
 * instrucciones del rol); sin plantilla, es el prompt completo y tiene que ser autosuficiente.
 */
export function improverInstructions(input: Pick<ImproveInput, 'rol' | 'otrosRoles'>, template: string | null): string {
  const lines = [SYSTEM_PROMPT];
  if (input.rol === DIRECT_ROLE) {
    lines.push('- Este prompt va SIN plantilla: es exactamente lo que recibe el agente, así que tiene que ser autosuficiente (qué hacer, sobre qué y cómo saber que terminó).');
  } else if (input.rol !== undefined && input.rol !== '' && template !== null) {
    lines.push(
      `- Tu texto es SOLO el pedido: el agente lo recibe dentro de la plantilla del rol «${input.rol}», que ya aporta lo que ves abajo (título, componentes, resultado del paso anterior e instrucciones del rol).`,
      '- No repitas ni contradigas la plantilla: escribí objetivo, alcance y criterios de aceptación del pedido, nada más.',
      'Plantilla del rol (no la copies):',
      '<<<',
      template,
      '>>>',
    );
  }
  const otros = (input.otrosRoles ?? []).filter((r) => r !== '');
  if (otros.length > 0) {
    lines.push(`- La tarea tiene más pasos después (${otros.map((r) => (r === DIRECT_ROLE ? 'sin plantilla' : r)).join(', ')}): el mismo pedido llega a cada uno, así que no lo escribas como si fuera solo para el primero.`);
  }
  return lines.join('\n');
}

function userMessage(input: ImproveInput): string {
  return [
    `Título de la tarea: ${input.titulo.trim() === '' ? '(sin título)' : input.titulo.trim()}`,
    ...(input.rol === undefined || input.rol === '' ? [] : [`Rol del agente que la ejecutará: ${input.rol === DIRECT_ROLE ? 'sin plantilla' : input.rol}`]),
    '',
    'Descripción escrita por la persona:',
    input.descripcion,
  ].join('\n');
}

/**
 * Convierte la descripción de una tarea en un prompt. Siempre parte de la descripción original: regenerar no degrada.
 * Dos motores, según el ajuste `mejoraAgente`:
 *   - vacío: un servidor LOCAL OpenAI-compatible (LM Studio, Ollama, llama.cpp…); la descripción no sale de la máquina;
 *   - el id de un agente: ese agente con su suscripción/clave y el modelo elegido, en una consulta efímera (carpeta
 *     temporal vacía, sin herramientas, sin sesión guardada si el agente lo permite).
 */
export class PromptImprover {
  constructor(
    private readonly deps: {
      settings: SettingsService;
      /** Inyectable en tests; en producción es el fetch global. */
      fetchFn?: typeof fetch;
      /** Agentes configurados (para mejorar con uno de ellos). */
      adapters?: ReadonlyMap<string, AdapterEntry>;
      /** Entorno del que se arma el del agente (el mismo que usa el worker). */
      processEnv?: Readonly<Record<string, string | undefined>>;
      /** Secretos conocidos: se tachan de lo que devuelva el agente. */
      secrets?: () => readonly string[];
      /** Plantilla guardada de un rol (null = la inicial, si existe). */
      roleTemplate?: (rol: string) => Promise<string | null>;
    },
  ) {}

  async improve(input: ImproveInput): Promise<string> {
    if (input.descripcion.trim() === '') throw new ValidationError('Escribí una descripción antes de mejorarla.');
    const instructions = improverInstructions(input, await this.templateFor(input.rol));
    return this.complete(instructions, userMessage(input));
  }

  /**
   * Una consulta de texto al motor configurado en «Mejora de prompts» (servidor local o agente). La usa también la
   * memoria de sesiones para resumir. `tarea` completa los mensajes de error («no pudo <tarea>»).
   */
  async complete(instructions: string, text: string, options: { tarea?: string; timeoutMs?: number } = {}): Promise<string> {
    const tarea = options.tarea ?? 'mejorar el prompt';
    const settings = await this.deps.settings.get();
    if (settings.mejoraAgente !== '') return this.completeWithAgent(instructions, text, settings.mejoraAgente, settings.mejoraAgenteModelo.trim(), tarea, options.timeoutMs);
    const base = this.requireLocalUrl(settings.mejoraUrl);
    const modelo = settings.mejoraModelo.trim();

    const body = {
      ...(modelo === '' ? {} : { model: modelo }),
      temperature: 0.2,
      stream: false,
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
    };

    const fetchFn = this.deps.fetchFn ?? fetch;
    let response: Response;
    try {
      response = await fetchFn(new URL('/v1/chat/completions', base), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
        // Sin seguir redirecciones: la validación de «solo local» mira la URL inicial, y un 307/308 reenviaría la
        // descripción (el POST entero) a donde diga el servicio local.
        redirect: 'error',
      });
    } catch (error) {
      const detail = error instanceof Error && error.name === 'TimeoutError' ? 'no respondió a tiempo' : 'no se pudo conectar';
      throw new UpstreamError(`El servidor local de mejora (${base.origin}) ${detail}. ¿LM Studio u Ollama está corriendo? Se configura en Configuración.`);
    }

    if (!response.ok) {
      const body = (await response.text().catch(() => '')).slice(0, 300);
      throw new UpstreamError(`El servidor local respondió ${response.status}${body === '' ? '' : `: ${body}`}`);
    }

    const payload = (await response.json().catch(() => null)) as { choices?: Array<{ message?: { content?: unknown } }> } | null;
    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || stripThinking(content).trim() === '') {
      throw new UpstreamError('El servidor local no devolvió texto. Probá con otro modelo (Configuración → Mejora de prompts).');
    }
    return stripThinking(content).trim();
  }

  private async templateFor(rol: string | undefined): Promise<string | null> {
    if (rol === undefined || rol === '' || rol === DIRECT_ROLE) return null;
    return (await this.deps.roleTemplate?.(rol)) ?? DEFAULT_ROLE_TEMPLATES[rol] ?? null;
  }

  private async completeWithAgent(instructions: string, text: string, agentId: string, configuredModel: string, tarea: string, timeoutMs?: number): Promise<string> {
    const entry = this.deps.adapters?.get(agentId);
    if (entry === undefined) {
      throw new ValidationError(`El agente «${agentId}» elegido para mejorar prompts no está configurado. Elegí otro en Configuración → Integraciones → Mejora de prompts.`);
    }
    const connection = resolveConnection(entry.config);
    const modelo = configuredModel === '' ? connection.modelos[0] : configuredModel;
    if (modelo === undefined) throw new ValidationError(`El agente «${agentId}» no declara modelos: elegí uno en Configuración → Mejora de prompts.`);

    const envKey = connection.auth.envKey;
    const passthrough = envKey === undefined ? [] : [envKey];
    const processEnv = this.deps.processEnv ?? {};
    const knownSecrets = [...passthrough.map((name) => processEnv[name]), ...(this.deps.secrets?.() ?? [])].filter((v): v is string => v !== undefined && v !== '');
    const modos = entry.adapter.capabilities.modosPermiso ?? [];

    // Carpeta vacía y propia: el agente no ve ningún proyecto ni deja nada en uno.
    const cwd = await mkdtemp(join(tmpdir(), 'aisd-mejora-'));
    try {
      const handle = entry.adapter.dispatch({
        cwd,
        prompt: `${instructions}\n- No uses herramientas ni leas archivos: trabajá solo con el texto de abajo.\n\n${text}`,
        modelo,
        // Manual sin aprobaciones interactivas: cualquier herramienta se deniega sin preguntar.
        ...(modos.includes('manual') ? { permisos: 'manual' as const } : {}),
        timeoutMs: timeoutMs ?? AGENT_TIMEOUT_MS,
        autoApprove: [],
        env: buildAgentEnv(processEnv, { passthrough }),
        efimera: true,
      });
      let last = '';
      for await (const event of handle.events) {
        if (event.tipo === 'texto' && !event.parcial) last = event.texto;
        if (event.tipo === 'fin') {
          if (!event.ok) throw new UpstreamError(`El agente «${agentId}» no pudo ${tarea}: ${redactSecrets(event.error ?? 'terminó con error', knownSecrets)}`);
          if (event.resumen !== undefined && event.resumen.trim() !== '') last = event.resumen;
        }
      }
      const answer = stripThinking(last).trim();
      if (answer === '') throw new UpstreamError(`El agente «${agentId}» no devolvió texto. Probá con otro modelo (Configuración → Mejora de prompts).`);
      return redactSecrets(answer, knownSecrets);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  }

  private requireLocalUrl(raw: string): URL {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      throw new ValidationError(`La URL del servidor de mejora no es válida: "${raw}". Configurala en Configuración.`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new ValidationError('La URL del servidor de mejora debe ser http(s).');
    if (!LOCAL_HOSTS.has(url.hostname)) {
      throw new ValidationError(`El servidor de mejora debe ser LOCAL (127.0.0.1 o localhost): la descripción no debe salir de esta máquina. Recibido: ${url.hostname}`);
    }
    return url;
  }
}

/** Los modelos locales con razonamiento (qwen3…) emiten <think>…</think> antes de la respuesta: se descarta. */
export function stripThinking(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^[\s\S]*<\/think>/, '');
}
