import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import type * as ClaudeSdk from '@anthropic-ai/claude-agent-sdk';
import type {
  deleteSession as sdkDeleteSession,
  EffortLevel,
  getSessionMessages as sdkGetSessionMessages,
  listSessions as sdkListSessions,
  Options,
  Query,
  query as sdkQuery,
  renameSession as sdkRenameSession,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  AgentAdapter,
  AgentCapabilities,
  DispatchRequest,
  PlanUsage,
  ProbeResult,
  RunEvent,
  RunHandle,
  SessionInfo,
  TranscriptMessage,
} from '@aisd/core';
import { createDeferred, probeOptions } from '../util';
import { describeLiveSession, readLiveSessions, type IsAlive } from './session-registry';
import { ClaudeMessageMapper, summarizeToolInput } from './map-message';
import { parseClaudeUsage } from './plan-usage';

/** Tope para la consulta de límites del plan (arrancar el CLI y preguntar tarda ~1 s). */
const PLAN_USAGE_TIMEOUT_MS = 20_000;
/** La consulta de `/usage` del SDK: experimental, puede cambiar de nombre o desaparecer (se trata como «no disponible»). */
const SDK_USAGE_METHOD = 'usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET';

const execFileAsync = promisify(execFile);

/**
 * El SDK de Claude Code es software propietario de Anthropic y NO forma parte de este proyecto: lo instala cada persona
 * bajo los términos de Anthropic. Por eso se carga recién cuando hace falta, y su ausencia es un estado esperable
 * (Hephaestus funciona con los demás agentes), no un fallo de arranque.
 */
export const SDK_PACKAGE = '@anthropic-ai/claude-agent-sdk';

export class ClaudeSdkMissingError extends Error {
  constructor() {
    super(
      `El SDK de Claude Code (${SDK_PACKAGE}) no está instalado. Es software propietario de Anthropic y no se incluye con Hephaestus: ` +
        `instalalo vos, bajo sus términos, con \`pnpm add -w ${SDK_PACKAGE}\` (ver docs/AGENTES.md).`,
    );
    this.name = 'ClaudeSdkMissingError';
  }
}

type SdkModule = typeof ClaudeSdk;
let sdkLoad: Promise<SdkModule> | undefined;

/** «No está instalado» se distingue de cualquier otro fallo de carga, que se propaga tal cual. */
export function classifySdkLoadError(error: unknown): unknown {
  const code = (error as { code?: string } | null)?.code;
  const notFound = code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND';
  return notFound && String((error as Error).message).includes(SDK_PACKAGE) ? new ClaudeSdkMissingError() : error;
}

/** Carga el SDK una sola vez; si no está instalado, `ClaudeSdkMissingError`. */
export function loadClaudeSdk(): Promise<SdkModule> {
  sdkLoad ??= import('@anthropic-ai/claude-agent-sdk').catch((error: unknown) => {
    sdkLoad = undefined;
    throw classifySdkLoadError(error);
  });
  return sdkLoad;
}

/**
 * El texto de un mensaje de la transcripción: los bloques `text` (no herramientas ni sus resultados), sin los avisos
 * que el CLI intercala (`<system-reminder>`) ni la salida de comandos locales (`/clear`, `/model`…).
 */
export function transcriptText(content: unknown): string {
  const raw =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content
            .flatMap((block: unknown) => {
              const b = block as { type?: unknown; text?: unknown } | null;
              return b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [];
            })
            .join('\n')
        : '';
  const text = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim();
  return /^<(command-|local-command-)/.test(text) ? '' : text;
}

export const CLAUDE_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const satisfies readonly EffortLevel[];

/**
 * Opciones de permisos del run según el modo pedido y si hay quien responda aprobaciones.
 *  - manual:     default + canUseTool; sin aprobaciones, dontAsk (denegar en vez de colgarse).
 *  - automatico: bypassPermissions (nunca pregunta, canUseTool no aplica).
 *  - planificar: plan (solo lectura); salir del plan pide aprobación, así que sin quien responda se deniega.
 *  - edicion:    acceptEdits (las ediciones pasan solas); el resto pregunta o, sin quien responda, se deniega.
 */
/**
 * Herramientas de servidores MCP que exigen una persona aprobando cada llamada. Se sacan de las pre-aprobadas y, si el
 * run no tiene quien apruebe (automático = `bypassPermissions`, que nunca consulta `canUseTool`; o sin aprobaciones
 * interactivas), se prohíben: una regla de `disallowedTools` vale también en `bypassPermissions`.
 */
export function humanOnlyOptions(request: Pick<DispatchRequest, 'permisos' | 'onPermissionRequest' | 'autoApprove' | 'mcpConAprobacion'>): Pick<Options, 'allowedTools' | 'disallowedTools'> {
  const servers = request.mcpConAprobacion ?? [];
  const covers = (rule: string): boolean => servers.some((server) => rule === `mcp__${server}` || rule.startsWith(`mcp__${server}__`));
  const allowedTools = request.autoApprove.filter((rule) => !covers(rule));
  const sinPersona = (request.permisos ?? 'manual') === 'automatico' || request.onPermissionRequest === undefined;
  return { allowedTools, ...(servers.length > 0 && sinPersona ? { disallowedTools: servers.map((server) => `mcp__${server}`) } : {}) };
}

export function permissionOptions(request: Pick<DispatchRequest, 'permisos' | 'onPermissionRequest'>): Pick<Options, 'permissionMode' | 'canUseTool'> {
  const modo = request.permisos ?? 'manual';
  if (modo === 'automatico') return { permissionMode: 'bypassPermissions' };

  const onPermissionRequest = request.onPermissionRequest;
  const canUseTool: NonNullable<Options['canUseTool']> =
    onPermissionRequest === undefined
      ? async (toolName: string) => ({ behavior: 'deny' as const, message: `Herramienta ${toolName} denegada: no hay aprobaciones interactivas.` })
      : async (toolName: string, input: Record<string, unknown>) => {
          const reply = await onPermissionRequest({
            id: randomUUID(),
            tool: toolName,
            detalle: summarizeToolInput(input),
            input,
          });
          return reply.decision === 'permitir'
            ? { behavior: 'allow' as const, updatedInput: input }
            : { behavior: 'deny' as const, message: reply.motivo ?? 'Denegado desde el dashboard' };
        };

  if (modo === 'planificar') return { permissionMode: 'plan', canUseTool };
  if (modo === 'edicion') return { permissionMode: 'acceptEdits', canUseTool };
  // Manual sin aprobaciones: dontAsk deniega lo no pre-aprobado (comportamiento histórico, sin canUseTool).
  return onPermissionRequest === undefined ? { permissionMode: 'dontAsk' } : { permissionMode: 'default', canUseTool };
}

/** Lo que nunca se lee de una carpeta ajena, aunque se pueda leer el resto. */
const SECRET_GLOBS = ['.env', '.env.*', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa', 'id_ed25519', 'credentials', 'credentials.json'];

/**
 * Da acceso a más carpetas que el `cwd`. Las de lectura llevan reglas de `deny`, que valen en cualquier modo de permisos
 * (también en `bypassPermissions`): editar y leer secretos queda bloqueado. Bash no se puede acotar por carpeta.
 */
export function directoryOptions(request: Pick<DispatchRequest, 'directoriosAdicionales' | 'directoriosLectura'>): Pick<Options, 'additionalDirectories' | 'settings'> {
  const adicionales = request.directoriosAdicionales ?? [];
  const lectura = request.directoriosLectura ?? [];
  if (adicionales.length === 0 && lectura.length === 0) return {};
  return {
    additionalDirectories: [...adicionales, ...lectura],
    // La doble barra es como una regla de permisos nombra una ruta absoluta.
    ...(lectura.length === 0 ? {} : { settings: { permissions: { deny: lectura.flatMap((dir) => [`Edit(/${dir}/**)`, ...SECRET_GLOBS.map((glob) => `Read(/${dir}/**/${glob})`)]) } } }),
  };
}

export interface ClaudeAdapterDeps {
  query: typeof sdkQuery;
  listSessions: typeof sdkListSessions;
  renameSession: typeof sdkRenameSession;
  deleteSession: typeof sdkDeleteSession;
  getSessionMessages: typeof sdkGetSessionMessages;
}

export interface ClaudeAdapterOptions {
  id?: string;
  /** Directorio del registro de sesiones vivas (por defecto `~/.claude/sessions`). */
  sessionsDir?: string;
  /** Verificador de procesos vivos; se inyecta en tests. */
  isProcessAlive?: IsAlive;
  /** Binario de Claude Code. Si se omite se usa el empaquetado con el SDK. */
  executablePath?: string;
  /** Tiempo que se espera tras interrumpir el turno antes de abortar el proceso. */
  cancelGraceMs?: number;
  deps?: Partial<ClaudeAdapterDeps>;
  /** Cargador del SDK; se inyecta en tests (por defecto `loadClaudeSdk`). */
  loadSdk?: () => Promise<SdkModule>;
}

export class ClaudeAdapter implements AgentAdapter {
  readonly id: string;
  readonly capabilities: AgentCapabilities = {
    leerOtrasCarpetas: true,
    mcpPorRun: true,
    resume: 'confirmado',
    fork: true,
    modeloPorRun: true,
    esfuerzos: CLAUDE_EFFORTS,
    aprobacionInteractiva: true,
    reporteCosto: true,
    presupuestoNativo: true,
    // Mapa directo a los permission modes del SDK: default, bypassPermissions, plan y acceptEdits.
    modosPermiso: ['manual', 'automatico', 'planificar', 'edicion'],
    // El SDK expone renameSession/deleteSession sobre su propio almacén: es la vía sancionada.
    renombrarSesion: true,
    eliminarSesion: true,
    // getSessionMessages lee la transcripción del almacén, también la de una sesión abierta en la terminal.
    leerSesion: true,
  };

  private readonly executablePath: string | undefined;
  private readonly sessionsDir: string | undefined;
  private readonly isAlive: IsAlive | undefined;
  private readonly cancelGraceMs: number;
  private readonly overrides: Partial<ClaudeAdapterDeps>;
  private readonly loadSdk: () => Promise<SdkModule>;

  constructor(options: ClaudeAdapterOptions = {}) {
    this.id = options.id ?? 'claude';
    this.executablePath = options.executablePath;
    this.sessionsDir = options.sessionsDir;
    this.isAlive = options.isProcessAlive;
    this.cancelGraceMs = options.cancelGraceMs ?? 10_000;
    this.overrides = options.deps ?? {};
    this.loadSdk = options.loadSdk ?? loadClaudeSdk;
  }

  /** Una función del SDK: la inyectada (tests) o, recién ahora, la del SDK instalado. */
  private async sdk<K extends keyof ClaudeAdapterDeps>(name: K): Promise<ClaudeAdapterDeps[K]> {
    return this.overrides[name] ?? ((await this.loadSdk())[name] as ClaudeAdapterDeps[K]);
  }

  async probe(): Promise<ProbeResult> {
    try {
      await this.sdk('query');
    } catch (error) {
      return { saludable: false, detalle: error instanceof Error ? error.message : String(error) };
    }
    if (this.executablePath !== undefined) {
      try {
        const { stdout } = await execFileAsync(this.executablePath, ['--version'], probeOptions(10_000));
        return { saludable: true, version: stdout.trim(), detalle: 'La autenticación se confirma en el primer run.' };
      } catch (error) {
        return { saludable: false, detalle: `No se pudo ejecutar ${this.executablePath}: ${(error as Error).message}` };
      }
    }
    try {
      await (await this.sdk('listSessions'))({ limit: 1 });
      return { saludable: true, version: 'empaquetado con el SDK', detalle: 'La autenticación se confirma en el primer run.' };
    } catch (error) {
      return { saludable: false, detalle: `No se pudo leer el almacén de sesiones: ${(error as Error).message}` };
    }
  }

  /**
   * Límites del plan con la misma consulta que `/usage` en la terminal: arranca el CLI con una entrada que nunca manda
   * un mensaje (no llama al modelo ni gasta cuota), pide el uso y lo cierra. Sin sesión guardada y en una carpeta neutra.
   */
  async planUsage(env: Readonly<Record<string, string>>): Promise<PlanUsage | null> {
    const query = await this.sdk('query');
    let release!: () => void;
    const idle = new Promise<void>((resolve) => (release = resolve));
    // La entrada queda abierta (sin mensajes) hasta cerrar: así el CLI atiende la consulta sin turno del modelo.
    async function* sinMensajes(): AsyncGenerator<never> {
      await idle;
      yield* [];
    }
    const active = query({
      prompt: sinMensajes(),
      options: {
        cwd: tmpdir(),
        env: { ...env, CLAUDE_AGENT_SDK_CLIENT_APP: 'ai-services-dashboard' },
        persistSession: false,
        tools: [],
        ...(this.executablePath === undefined ? {} : { pathToClaudeCodeExecutable: this.executablePath }),
      },
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const method = (active as unknown as Record<string, unknown>)[SDK_USAGE_METHOD];
      if (typeof method !== 'function') return null;
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('la consulta de uso no respondió a tiempo')), PLAN_USAGE_TIMEOUT_MS);
      });
      const raw: unknown = await Promise.race([(method as (o: { skipBehaviors: boolean }) => Promise<unknown>).call(active, { skipBehaviors: true }), timeout]);
      return parseClaudeUsage(raw, Date.now());
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      release();
      active.close();
    }
  }

  async listSessions(cwd?: string): Promise<SessionInfo[]> {
    const sessions = await (await this.sdk('listSessions'))(cwd === undefined ? {} : { dir: cwd });
    return sessions.map((info) => ({
      sessionRef: info.sessionId,
      cwd: info.cwd ?? cwd ?? '',
      titulo: info.customTitle ?? info.summary,
      ultimaActividad: info.lastModified,
      ...(info.fileSize === undefined ? {} : { bytes: info.fileSize }),
      ...(info.gitBranch === undefined ? {} : { rama: info.gitBranch }),
    }));
  }

  /** Renombra en el almacén del SDK (equivale a /rename en el CLI: fija el customTitle). */
  async renameSession(sessionRef: string, titulo: string): Promise<void> {
    return (await this.sdk('renameSession'))(sessionRef, titulo);
  }

  /** Borra el archivo de la sesión del almacén del SDK. Irreversible. */
  async deleteSession(sessionRef: string): Promise<void> {
    return (await this.sdk('deleteSession'))(sessionRef);
  }

  /** La conversación principal (sin subagentes): el texto de la persona y del agente, sin herramientas. */
  async readTranscript(sessionRef: string): Promise<TranscriptMessage[]> {
    const messages = await (await this.sdk('getSessionMessages'))(sessionRef);
    return messages.flatMap((m) => {
      if (m.parent_tool_use_id !== null || (m.type !== 'user' && m.type !== 'assistant')) return [];
      const texto = transcriptText((m.message as { content?: unknown } | null)?.content);
      return texto === '' ? [] : [{ rol: m.type === 'user' ? ('persona' as const) : ('agente' as const), texto }];
    });
  }

  async busySessions(): Promise<ReadonlyMap<string, string>> {
    const live = await readLiveSessions({
      ...(this.sessionsDir === undefined ? {} : { dir: this.sessionsDir }),
      ...(this.isAlive === undefined ? {} : { isAlive: this.isAlive }),
    });
    return new Map(live.map((session) => [session.sessionId, describeLiveSession(session)]));
  }

  dispatch(request: DispatchRequest): RunHandle {
    if (request.esfuerzo !== undefined && !(CLAUDE_EFFORTS as readonly string[]).includes(request.esfuerzo)) {
      throw new Error(`Esfuerzo inválido para Claude: "${request.esfuerzo}" (válidos: ${CLAUDE_EFFORTS.join(', ')})`);
    }
    if (request.permisos !== undefined && !(this.capabilities.modosPermiso ?? []).includes(request.permisos)) {
      throw new Error(`Modo de permisos inválido para Claude: "${request.permisos}"`);
    }

    const abortController = new AbortController();
    const mapper = new ClaudeMessageMapper({ resumed: request.sessionRef !== undefined });
    const session = createDeferred<string>();
    const graceMs = this.cancelGraceMs;

    let activeQuery: Query | undefined;
    let stopReason: string | null = null;
    let graceTimer: NodeJS.Timeout | undefined;

    const stop = async (reason: string): Promise<void> => {
      stopReason ??= reason;
      if (activeQuery === undefined) {
        abortController.abort();
        return;
      }
      // Primero se interrumpe el turno (cierre limpio); si no termina en el plazo, se aborta el proceso.
      graceTimer ??= setTimeout(() => abortController.abort(), graceMs);
      graceTimer.unref();
      try {
        await activeQuery.interrupt();
      } catch {
        abortController.abort();
      }
    };

    const timeoutTimer = request.timeoutMs === undefined ? undefined : setTimeout(() => void stop('tiempo excedido'), request.timeoutMs);
    timeoutTimer?.unref();

    const options: Options = {
      cwd: request.cwd,
      model: request.modelo,
      abortController,
      ...humanOnlyOptions(request),
      env: { ...request.env, CLAUDE_AGENT_SDK_CLIENT_APP: 'ai-services-dashboard' },
      ...(request.esfuerzo === undefined ? {} : { effort: request.esfuerzo as EffortLevel }),
      ...(request.budgetUsd === undefined ? {} : { maxBudgetUsd: request.budgetUsd }),
      ...(request.sessionRef === undefined ? {} : { resume: request.sessionRef }),
      // Copia: hereda el contexto de la sesión pero escribe en una sesión NUEVA, sin tocar la original.
      ...(request.sessionRef !== undefined && request.fork === true ? { forkSession: true } : {}),
      ...(this.executablePath === undefined ? {} : { pathToClaudeCodeExecutable: this.executablePath }),
      ...permissionOptions(request),
      ...directoryOptions(request),
      ...(request.mcpServers === undefined ? {} : { mcpServers: Object.fromEntries(Object.entries(request.mcpServers).map(([name, spec]) => [name, { type: 'stdio' as const, command: spec.command, args: spec.args }])) }),
      // Solo texto: sin herramientas integradas, un turno y sin escribir la sesión en ~/.claude/projects.
      ...(request.efimera === true ? { tools: [], maxTurns: 1, persistSession: false } : {}),
    };

    const sdkQueryFn = () => this.sdk('query');
    async function* events(): AsyncGenerator<RunEvent> {
      const finFor = (fallback: string): Extract<RunEvent, { tipo: 'fin' }> => ({
        tipo: 'fin',
        ok: false,
        error: stopReason === null ? fallback : stopReason === 'tiempo excedido' ? stopReason : `cancelado: ${stopReason}`,
      });
      // Un resultado cierra un TURNO, no el run: con subagentes en segundo plano llega al lanzarlos, y cada uno que termina
      // despierta al agente, que sigue trabajando. El run termina cuando termina el stream: el `fin` se retiene hasta ahí.
      let result: Extract<RunEvent, { tipo: 'fin' }> | null = null;
      let workAfterResult = false;
      let lastText: string | undefined;
      let failure: string | null = null;

      try {
        // Cancelado (o vencido) antes de arrancar: no tiene sentido lanzar un proceso solo para matarlo.
        if (abortController.signal.aborted) {
          yield finFor('cancelado antes de iniciar');
          return;
        }
        try {
          activeQuery = (await sdkQueryFn())({ prompt: request.prompt, options });
          for await (const message of activeQuery) {
            if (message.type === 'assistant' || message.type === 'user') workAfterResult = true;
            for (const event of mapper.map(message)) {
              if (event.tipo === 'inicio') session.resolve(event.sessionRef);
              if (event.tipo === 'texto' && !event.parcial && event.texto.trim() !== '') lastText = event.texto;
              if (event.tipo === 'fin') {
                result = event;
                workAfterResult = false;
              } else {
                yield event;
              }
            }
          }
        } catch (error) {
          failure = error instanceof Error ? error.message : String(error);
        }

        const uso = mapper.pendingUsage();
        if (uso !== null) yield uso;
        yield closingFin();
      } finally {
        if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
        if (graceTimer !== undefined) clearTimeout(graceTimer);
        if (mapper.sessionRef !== null) session.resolve(mapper.sessionRef);
        session.reject(new Error('El run terminó sin informar una sesión'));
      }

      function closingFin(): RunEvent {
        // Cortado por tiempo o a pedido: aunque hubiera un resultado de un turno anterior, el trabajo quedó a medias.
        if (stopReason !== null) return finFor('');
        if (result === null) return finFor(failure ?? 'el agente terminó sin entregar un resultado');
        if (!workAfterResult) return result; // un error del proceso al cerrar, después del resultado, no cambia nada
        // Siguió trabajando y el stream se acabó sin cerrar ese turno: no hay forma de saber que terminó, no es un éxito.
        return { ...finFor(failure ?? 'el agente terminó sin cerrar su último turno'), ...(lastText === undefined ? {} : { resumen: lastText }) };
      }
    }

    return {
      sessionRef: session.promise,
      events: events(),
      cancel: stop,
    };
  }
}
