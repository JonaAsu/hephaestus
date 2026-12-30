import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { assertRequestFlagsSafe, probeCliVersion, probeOptions } from '../util';
import type { AgentAdapter, AgentCapabilities, DispatchRequest, PermisoModo, ProbeResult, RunHandle, SessionInfo } from '@aisd/core';
import { dispatchCli, isRecord } from '../cli/cli-process';
import { OpenCodeEventParser } from './opencode-events';

const execFileAsync = promisify(execFile);

const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

/** Bloque de un proveedor tal como va en `opencode.json` (`provider.<nombre>`). */
export type ProviderBlock = Record<string, unknown>;

export interface OpenCodeAdapterOptions {
  id?: string;
  /** Binario de OpenCode; por defecto `opencode` del PATH. */
  executablePath?: string;
  /** Nombre del proveedor tal como lo conoce OpenCode (`deepseek`, `ollama`…). */
  provider: string;
  /**
   * Bloque del proveedor a inyectar en la configuración del run. Omitido = se usa un proveedor que OpenCode
   * ya trae de fábrica (p. ej. `deepseek`) o el que el usuario tenga en su propio `opencode.json`.
   */
  providerBlock?: ProviderBlock;
  /** Niveles de `--variant` aceptados (el "esfuerzo" de OpenCode depende del modelo); vacío = no se ofrece. */
  esfuerzos?: readonly string[];
  /** Base de HTTP OpenAI-compatible para descubrir modelos (`<baseURL>/models`). */
  baseURL?: string;
  /** Inyectable en tests. */
  fetch?: typeof fetch;
  cancelGraceMs?: number;
}

export const OPENCODE_PERMISOS: readonly PermisoModo[] = ['manual', 'planificar', 'edicion', 'automatico'];

/** Paquete del proveedor OpenAI-compatible de OpenCode 2 (en la versión 1 era `@ai-sdk/openai-compatible`). */
export const OPENAI_COMPATIBLE_PACKAGE = '@opencode/ai/providers/openai-compatible';

/** Una regla de `permissions` de OpenCode 2. Se aplican en orden y gana la ÚLTIMA que calza. */
export interface OpenCodeRule {
  action: string;
  resource: string;
  effect: 'allow' | 'deny';
}

const rule = (action: string, effect: OpenCodeRule['effect']): OpenCodeRule => ({ action, resource: '*', effect });

/**
 * Punto de partida de todo modo que no sea el automático: se deniega TODO (también lo que OpenCode sume mañana, las
 * herramientas MCP, los subagentes y salir de la carpeta, que de fábrica están permitidos) y se habilita solo leer.
 */
const SOLO_LECTURA: readonly OpenCodeRule[] = [rule('*', 'deny'), ...['read', 'glob', 'grep', 'list', 'lsp', 'todowrite', 'skill'].map((action) => rule(action, 'allow'))];

/**
 * Reglas de permisos de OpenCode para un run. Headless no puede preguntar: todo queda en `allow` o `deny` explícito.
 *  - manual:     lo que decida la política (herramientas pre-aprobadas); sin nada pre-aprobado, solo lee.
 *  - planificar: solo lectura: no edita, no ejecuta comandos, no sale a la web ni de la carpeta.
 *  - edicion:    además edita dentro de la carpeta del run; no ejecuta comandos ni sale de ella.
 *  - automatico: todo permitido, sin preguntar (sin confinamiento).
 * Verificado contra OpenCode 2.2.5 con `pnpm e2e:confinamiento opencode`.
 */
export function openCodePermissions(request: Pick<DispatchRequest, 'autoApprove' | 'permisos'>): OpenCodeRule[] {
  switch (request.permisos ?? 'manual') {
    case 'planificar':
      return [...SOLO_LECTURA];
    case 'edicion':
      return [...SOLO_LECTURA, rule('edit', 'allow')];
    case 'automatico':
      return [rule('*', 'allow')];
    default:
      return [
        ...SOLO_LECTURA,
        ...(request.autoApprove.some((tool) => EDIT_TOOLS.includes(tool)) ? [rule('edit', 'allow')] : []),
        ...(request.autoApprove.includes('Bash') ? [rule('shell', 'allow')] : []),
        ...(request.autoApprove.includes('WebFetch') ? [rule('webfetch', 'allow')] : []),
        ...(request.autoApprove.includes('WebSearch') ? [rule('websearch', 'allow')] : []),
      ];
  }
}

/**
 * Lleva un bloque de proveedor al formato de OpenCode 2 (`package` + `settings`). Acepta el de la versión 1
 * (`npm` + `options`), que OpenCode 2 ya no entiende, para que un `opencode.json` viejo siga sirviendo. Pura.
 */
export function normalizeProviderBlock(block: ProviderBlock): ProviderBlock {
  const { npm, options, ...rest } = block;
  const out: ProviderBlock = { ...rest };
  if (out['package'] === undefined && typeof npm === 'string') out['package'] = npm.startsWith('@ai-sdk/') ? `@opencode/ai/providers/${npm.slice('@ai-sdk/'.length)}` : npm;
  if (isRecord(options) || isRecord(out['settings'])) out['settings'] = { ...(isRecord(options) ? options : {}), ...(isRecord(out['settings']) ? out['settings'] : {}) };
  return out;
}

/** Configuración que se le pasa a OpenCode en cada run, derivada del modo de permisos, la política y el proveedor. Pura. */
export function buildOpenCodeConfig(request: Pick<DispatchRequest, 'autoApprove' | 'permisos'>, provider: string, block: ProviderBlock | undefined): Record<string, unknown> {
  return {
    $schema: 'https://opencode.ai/config.json',
    permissions: openCodePermissions(request),
    ...(block === undefined ? {} : { providers: { [provider]: normalizeProviderBlock(block) } }),
  };
}

export function buildOpenCodeArgs(request: DispatchRequest, provider: string): string[] {
  return [
    'run',
    // Servidor privado del run: el servicio de fondo compartido de OpenCode 2 NO recibe el entorno de este proceso,
    // así que sin esto se ignoran los permisos, el proveedor y la clave que viajan en él.
    '--standalone',
    '--format', 'json',
    // El esfuerzo es la «variante» del modelo y en OpenCode 2 viaja pegada a él (`proveedor/modelo#variante`).
    '--model', `${provider}/${request.modelo}${request.esfuerzo === undefined ? '' : `#${request.esfuerzo}`}`,
    ...(request.sessionRef === undefined ? [] : ['--session', request.sessionRef]),
    // `--` corta las opciones: un prompt que empiece con "-" no se interpreta como flag.
    '--',
    request.prompt,
  ];
}

/** OpenCode 1 no tiene `--standalone` ni las reglas `permissions`: con él los permisos no se podrían garantizar. */
export function openCodeVersionError(version: string | undefined): string | null {
  const major = /(\d+)\.\d+/.exec(version ?? '');
  if (major === null) return null; // versión ilegible: no se bloquea por un formato de salida distinto
  return Number(major[1]) >= 2 ? null : `OpenCode ${version} es demasiado viejo: hace falta la versión 2 o superior (\`opencode upgrade\`). Con la 1 no se pueden garantizar los permisos de cada run.`;
}

export class OpenCodeAdapter implements AgentAdapter {
  readonly id: string;
  readonly capabilities: AgentCapabilities;

  private readonly executable: string;
  private readonly provider: string;
  private readonly providerBlock: ProviderBlock | undefined;
  private readonly baseURL: string | undefined;
  private readonly fetchFn: typeof fetch;
  private readonly cancelGraceMs: number;

  constructor(options: OpenCodeAdapterOptions) {
    this.id = options.id ?? 'opencode';
    this.executable = options.executablePath ?? 'opencode';
    this.provider = options.provider;
    this.providerBlock = options.providerBlock === undefined ? undefined : normalizeProviderBlock(options.providerBlock);
    this.baseURL = options.baseURL;
    this.fetchFn = options.fetch ?? fetch;
    this.cancelGraceMs = options.cancelGraceMs ?? 10_000;
    this.capabilities = {
      resume: 'no-verificado',
      fork: false,
      modeloPorRun: true,
      esfuerzos: options.esfuerzos ?? [],
      aprobacionInteractiva: false,
      reporteCosto: false, // el costo de un proveedor propio o local puede ser 0: un tope en USD no sería confiable
      presupuestoNativo: false,
      modosPermiso: OPENCODE_PERMISOS,
    };
  }

  async probe(env: Readonly<Record<string, string>> = {}): Promise<ProbeResult> {
    const base = await probeCliVersion(this.executable);
    if (!base.saludable) return base;
    const viejo = openCodeVersionError(base.version);
    if (viejo !== null) return { saludable: false, ...(base.version === undefined ? {} : { version: base.version }), detalle: viejo };
    const discovered = await this.discoverModels(env);
    return {
      saludable: discovered.error === undefined,
      ...(base.version === undefined ? {} : { version: base.version }),
      ...(discovered.models === undefined ? {} : { modelosDetectados: discovered.models }),
      ...(discovered.error === undefined ? { detalle: discovered.nota } : { detalle: discovered.error }),
    };
  }

  /**
   * Modelos reales: si hay `baseURL` se consulta `<baseURL>/models` (OpenAI-compatible: Ollama, LM Studio, vLLM);
   * si no, se le pregunta a OpenCode (`opencode models`, que lista todos y se filtra por proveedor: la 2.x ya no acepta el proveedor como argumento). Un proveedor local caído es un error visible.
   */
  private async discoverModels(env: Readonly<Record<string, string>>): Promise<{ models?: string[]; error?: string; nota?: string }> {
    const baseURL = this.baseURLFromBlock();
    if (baseURL !== undefined) {
      const apiKey = this.apiKeyFromBlock(env);
      try {
        const response = await this.fetchFn(`${baseURL.replace(/\/+$/, '')}/models`, {
          signal: AbortSignal.timeout(5_000),
          // Un proveedor remoto (Gemini, xAI) exige la clave también para listar; uno local la ignora.
          ...(apiKey === undefined ? {} : { headers: { authorization: `Bearer ${apiKey}` } }),
        });
        if (response.status === 401 || response.status === 403) {
          return { error: `${baseURL}/models respondió ${response.status}: ${apiKey === undefined ? 'el proveedor pide una clave de API y no hay ninguna cargada' : 'la clave de API no es válida o no tiene permiso'}` };
        }
        if (!response.ok) return { error: `${baseURL}/models respondió ${response.status}` };
        const body = (await response.json()) as unknown;
        const data = isRecord(body) && Array.isArray(body['data']) ? body['data'] : [];
        // Gemini antepone «models/» al id (`models/gemini-3.5-flash`); en las tareas el modelo va sin prefijo.
        const models = data
          .filter(isRecord)
          .map((m) => m['id'])
          .filter((id): id is string => typeof id === 'string')
          .map((id) => id.replace(/^models\//, ''));
        return { models };
      } catch (error) {
        return { error: `No se pudo consultar ${baseURL}/models: ${(error as Error).message}` };
      }
    }
    try {
      const { stdout } = await execFileAsync(this.executable, ['models'], probeOptions(15_000));
      const prefix = `${this.provider}/`;
      const models = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.startsWith(prefix))
        .map((line) => line.slice(prefix.length));
      return models.length > 0 ? { models, nota: 'La autenticación se confirma en el primer run.' } : { nota: 'OpenCode no listó modelos para este proveedor.' };
    } catch {
      return { nota: 'No se pudieron descubrir los modelos.' };
    }
  }

  /** La clave del proveedor si el bloque la declara como `{env:NOMBRE}` (la forma que admite `opencode.json`). */
  private apiKeyFromBlock(env: Readonly<Record<string, string>>): string | undefined {
    const options = this.providerBlock?.['settings'];
    const ref = isRecord(options) && typeof options['apiKey'] === 'string' ? /^\{env:([A-Z][A-Z0-9_]*)\}$/.exec(options['apiKey']) : null;
    const value = ref === null ? undefined : env[ref[1]!];
    return value === undefined || value === '' ? undefined : value;
  }

  private baseURLFromBlock(): string | undefined {
    const options = this.providerBlock?.['settings'];
    const fromBlock = isRecord(options) && typeof options['baseURL'] === 'string' ? options['baseURL'] : undefined;
    return fromBlock ?? this.baseURL;
  }

  async listSessions(cwd?: string): Promise<SessionInfo[]> {
    let stdout: string;
    try {
      ({ stdout } = await execFileAsync(this.executable, ['session', 'list', '--format', 'json'], { ...probeOptions(15_000, { neutralCwd: false }), maxBuffer: 16 * 1024 * 1024 }));
    } catch {
      return [];
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(stdout);
    } catch {
      return [];
    }
    if (!Array.isArray(parsed)) return [];
    const sessions: SessionInfo[] = [];
    for (const item of parsed) {
      if (!isRecord(item) || typeof item['id'] !== 'string') continue;
      const directory = typeof item['directory'] === 'string' ? item['directory'] : '';
      if (cwd !== undefined && directory !== cwd) continue;
      const time = isRecord(item['time']) ? item['time'] : {};
      const updated = typeof item['updated'] === 'number' ? item['updated'] : typeof time['updated'] === 'number' ? time['updated'] : 0;
      sessions.push({
        sessionRef: item['id'],
        cwd: directory,
        ultimaActividad: Math.floor(updated),
        ...(typeof item['title'] === 'string' && item['title'] !== '' ? { titulo: item['title'] } : {}),
      });
    }
    return sessions.sort((a, b) => b.ultimaActividad - a.ultimaActividad);
  }

  dispatch(request: DispatchRequest): RunHandle {
    assertRequestFlagsSafe(request);
    if (request.esfuerzo !== undefined && !this.capabilities.esfuerzos.includes(request.esfuerzo)) {
      throw new Error(
        this.capabilities.esfuerzos.length === 0
          ? `"${this.id}" no permite elegir el esfuerzo por run.`
          : `Esfuerzo inválido para "${this.id}": "${request.esfuerzo}" (válidos: ${this.capabilities.esfuerzos.join(', ')})`,
      );
    }
    if (request.fork === true) throw new Error(`"${this.id}" no soporta ejecutar en una copia de la sesión (fork).`);
    if (request.permisos !== undefined && !OPENCODE_PERMISOS.includes(request.permisos)) throw new Error(`Modo de permisos inválido para "${this.id}": "${request.permisos}"`);
    return dispatchCli({
      command: this.executable,
      args: buildOpenCodeArgs(request, this.provider),
      cwd: request.cwd,
      // La configuración viaja en el entorno del hijo: no se escribe ningún archivo ni se toca el opencode.json del usuario.
      env: { ...request.env, OPENCODE_CONFIG_CONTENT: JSON.stringify(buildOpenCodeConfig(request, this.provider, this.providerBlock)) },
      timeoutMs: request.timeoutMs,
      cancelGraceMs: this.cancelGraceMs,
      parser: new OpenCodeEventParser(request.modelo),
      label: 'OpenCode',
    });
  }
}

