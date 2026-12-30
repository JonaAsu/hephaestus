import { buildAgentEnv, NotFoundError, resolveConnection, type AgentConfig, type AgentPatch, type AgentView, type Logger, type ModelDiscrepancy, type ProbeResult, type UnitOfWork } from '@aisd/core';
import type { AdapterEntry } from './adapters';
import type { AgentKeyStore } from '../config/agent-keys';
import { ValidationError } from './errors';

const PROBE_TIMEOUT_MS = 20_000;
const MAX_MODELS = 100;

export interface AgentServiceDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  logger: Logger;
  /** Variables de entorno del servidor: solo se consulta si la `envKey` de un agente está definida, nunca su valor. */
  processEnv: Readonly<Record<string, string | undefined>>;
  /** Guarda un cambio en `agents.json`. Omitido = solo en memoria (tests). */
  persist?: (agentId: string, patch: AgentPatch) => Promise<void>;
  /** Claves de API cargadas desde la pantalla; omitido = solo las de `.env`. */
  keys?: AgentKeyStore;
}

export function diffModels(declarados: readonly string[], detectados: readonly string[] | null): ModelDiscrepancy | null {
  if (detectados === null) return null;
  const detected = new Set(detectados);
  const declared = new Set(declarados);
  return {
    declaradosNoDetectados: declarados.filter((m) => !detected.has(m)),
    detectadosNoDeclarados: detectados.filter((m) => !declared.has(m)),
  };
}

/** Pantalla Agentes: configuración + capacidades + último chequeo (persistido), con probe y edición acotada. */
export class AgentService {
  constructor(private readonly deps: AgentServiceDeps) {}

  async list(): Promise<AgentView[]> {
    const states = new Map((await this.deps.uow.repos.agentStates.list()).map((s) => [s.agentId, s]));
    return [...this.deps.adapters.values()].map((entry) => this.view(entry, states.get(entry.config.id) ?? null));
  }

  async get(agentId: string): Promise<AgentView> {
    const entry = this.entry(agentId);
    return this.view(entry, await this.deps.uow.repos.agentStates.get(agentId));
  }

  /** Chequea un agente y guarda el resultado. Un probe que falla o se cuelga es un resultado, no una excepción. */
  async probe(agentId: string): Promise<AgentView> {
    const entry = this.entry(agentId);
    let result: ProbeResult;
    try {
      // Con el entorno de un run: un proveedor con clave (p. ej. Gemini) la necesita para listar sus modelos.
      const envKey = resolveConnection(entry.config).auth.envKey;
      const env = buildAgentEnv(this.deps.processEnv, { passthrough: envKey === undefined ? [] : [envKey] });
      result = await withTimeout(entry.adapter.probe(env), PROBE_TIMEOUT_MS);
    } catch (error) {
      // Los fallos esperados los devuelve el adaptador como resultado; una excepción es un fallo inesperado:
      // el detalle va al log, no a la pantalla (puede traer rutas u otros datos internos).
      this.deps.logger.warn({ err: error, agente: agentId }, 'el chequeo del agente lanzó una excepción');
      result = { saludable: false, detalle: 'El chequeo falló de forma inesperada (ver el log del servidor).' };
    }
    const state = await this.deps.uow.repos.agentStates.record(agentId, {
      saludable: result.saludable,
      version: result.version ?? null,
      modelosDetectados: result.modelosDetectados ?? null,
      detalle: result.detalle ?? null,
    });
    return this.view(entry, state);
  }

  /** Chequea todos en paralelo (cada uno aislado de los fallos de los demás). */
  async probeAll(): Promise<AgentView[]> {
    await Promise.all([...this.deps.adapters.keys()].map((id) => this.probe(id).catch((error: unknown) => this.deps.logger.warn({ err: error, agente: id }, 'no se pudo chequear el agente'))));
    return this.list();
  }

  async update(agentId: string, patch: AgentPatch): Promise<AgentView> {
    const entry = this.entry(agentId);
    const clean: AgentPatch = {};

    if (patch.nombre !== undefined) {
      const nombre = patch.nombre.trim();
      if (nombre === '' || nombre.length > 80) throw new ValidationError('El nombre debe tener entre 1 y 80 caracteres.');
      clean.nombre = nombre;
    }
    if (patch.conexion !== undefined) {
      const api = 'api' in entry.config ? entry.config.api : undefined;
      if (api === undefined) throw new ValidationError('Este agente no tiene una conexión por API configurada: agregá el bloque "api" en agents.json.');
      // Sin la clave, el agente caería en silencio a la suscripción (no se le pasa ninguna variable): mejor no dejar elegirla.
      if (patch.conexion === 'api' && (this.deps.processEnv[api.envKey] ?? '') === '') {
        throw new ValidationError(`Falta la variable ${api.envKey}: cargala desde Editar en la tarjeta del agente (o en .env) antes de apuntar a la API.`);
      }
      clean.conexion = patch.conexion;
    }
    if (patch.modelos !== undefined) {
      const modelos = patch.modelos.map((m) => m.trim());
      if (modelos.some((m) => m === '')) throw new ValidationError('Hay un modelo vacío.');
      if (new Set(modelos).size !== modelos.length) throw new ValidationError('Hay modelos repetidos.');
      if (modelos.length > MAX_MODELS) throw new ValidationError(`Máximo ${MAX_MODELS} modelos.`);
      clean.modelos = modelos;
    }
    if (patch.rolDefault !== undefined) {
      if (patch.rolDefault !== null && (await this.deps.uow.repos.roleTemplates.get(patch.rolDefault)) === null) {
        throw new ValidationError(`El rol "${patch.rolDefault}" no existe.`);
      }
      clean.rolDefault = patch.rolDefault;
    }
    const caps = entry.adapter.capabilities;
    if (patch.modeloDefault !== undefined) {
      const modelo = patch.modeloDefault?.trim() ?? null;
      if (modelo === '') throw new ValidationError('El modelo por defecto no puede quedar vacío: usá null para quitarlo.');
      clean.modeloDefault = modelo;
    }
    if (patch.esfuerzoDefault !== undefined) {
      if (patch.esfuerzoDefault !== null && !caps.esfuerzos.includes(patch.esfuerzoDefault)) {
        throw new ValidationError(caps.esfuerzos.length === 0 ? 'Este agente no tiene niveles de esfuerzo.' : `Esfuerzo inválido: elegí uno de ${caps.esfuerzos.join(', ')}.`);
      }
      clean.esfuerzoDefault = patch.esfuerzoDefault;
    }
    if (patch.permisosDefault !== undefined) {
      if (patch.permisosDefault !== null && !(caps.modosPermiso ?? []).includes(patch.permisosDefault)) {
        throw new ValidationError('Este agente no admite ese modo de permisos.');
      }
      clean.permisosDefault = patch.permisosDefault;
    }
    if (patch.respaldo !== undefined) {
      if (patch.respaldo === agentId) throw new ValidationError('Un agente no puede ser su propio respaldo.');
      if (patch.respaldo !== null && !this.deps.adapters.has(patch.respaldo)) throw new ValidationError(`El agente "${patch.respaldo}" no existe.`);
      clean.respaldo = patch.respaldo;
    }
    if (Object.keys(clean).length === 0) throw new ValidationError('No hay nada que cambiar.');

    // Primero el archivo: si no se puede guardar, la memoria no cambia (no hay un estado que "parece guardado").
    await this.deps.persist?.(agentId, clean);

    const { rolDefault, modelos, conexion, modeloDefault, esfuerzoDefault, permisosDefault, respaldo, ...rest } = clean;
    let next = { ...entry.config, ...rest } as typeof entry.config;
    if (conexion !== undefined) next = { ...next, conexion } as typeof entry.config;
    if (modelos !== undefined) next = withModels(next, modelos);
    if (rolDefault !== undefined) {
      if (rolDefault === null) delete (next as { rolDefault?: string }).rolDefault;
      else next.rolDefault = rolDefault;
    }
    // null = quitar el valor por defecto; un valor = reemplazarlo.
    const defaults = next as { modeloDefault?: string; esfuerzoDefault?: string; permisosDefault?: string; respaldo?: string };
    for (const [key, value] of [['modeloDefault', modeloDefault], ['esfuerzoDefault', esfuerzoDefault], ['permisosDefault', permisosDefault], ['respaldo', respaldo]] as const) {
      if (value === null) delete defaults[key];
      else if (value !== undefined) defaults[key] = value;
    }
    entry.config = next;
    return this.get(agentId);
  }

  /** Guarda (cifrada) la clave de API del agente. El valor no se devuelve ni se registra en ningún lado. */
  async setKey(agentId: string, valor: string): Promise<AgentView> {
    const entry = this.entry(agentId);
    const store = this.keyStore();
    const envKey = keyEnvName(entry.config);
    if (envKey === null) throw new ValidationError('Este agente no usa clave de API: agregá el bloque "api" en agents.json (Claude, Codex) o usá el modo "api-key".');
    const clean = valor.trim();
    if (clean.length < 8 || clean.length > 4096 || hasBlankOrControl(clean)) {
      throw new ValidationError('La clave no parece válida (8 a 4096 caracteres, sin espacios ni saltos de línea).');
    }
    store.set(envKey, clean);
    return this.get(agentId);
  }

  /** Quita la clave guardada. Si el agente apunta a la API y no quedaría otra, se rechaza: caería en silencio a la suscripción. */
  async clearKey(agentId: string): Promise<AgentView> {
    const entry = this.entry(agentId);
    const store = this.keyStore();
    const envKey = keyEnvName(entry.config);
    if (envKey === null) throw new ValidationError('Este agente no usa clave de API.');
    if (resolveConnection(entry.config).activa === 'api' && !store.hasFallback(envKey)) {
      throw new ValidationError('El agente apunta a la API: cambialo a CLI antes de quitar su clave.');
    }
    store.clear(envKey);
    return this.get(agentId);
  }

  private keyStore(): AgentKeyStore {
    if (this.deps.keys === undefined) throw new ValidationError('Guardar claves desde la pantalla no está disponible en esta instalación.');
    return this.deps.keys;
  }

  private entry(agentId: string): AdapterEntry {
    const entry = this.deps.adapters.get(agentId);
    if (entry === undefined) throw new NotFoundError('agente', agentId);
    return entry;
  }

  private view({ adapter, config }: AdapterEntry, estado: AgentView['estado']): AgentView {
    const conn = resolveConnection(config);
    const envKey = conn.auth.envKey ?? null;
    const keyName = keyEnvName(config);
    const apiEnvKey = 'api' in config ? config.api?.envKey ?? null : null;
    return {
      id: config.id,
      tipo: config.tipo,
      nombre: config.nombre,
      modelos: conn.modelos,
      esfuerzos: [...adapter.capabilities.esfuerzos],
      rolDefault: config.rolDefault ?? null,
      modeloDefault: config.modeloDefault ?? null,
      esfuerzoDefault: config.esfuerzoDefault ?? null,
      permisosDefault: config.permisosDefault ?? null,
      respaldo: config.respaldo ?? null,
      capacidades: adapter.capabilities,
      ejecutable: config.ejecutable ?? null,
      auth: {
        modo: conn.auth.modo ?? null,
        envKey,
        // Solo "está o no está": el valor de la clave no sale nunca del proceso.
        envKeyPresente: envKey === null ? null : (this.deps.processEnv[envKey] ?? '') !== '',
      },
      conexion: {
        activa: conn.activa,
        disponibles: conn.disponibles,
        apiEnvKey,
        apiEnvKeyPresente: apiEnvKey === null ? null : (this.deps.processEnv[apiEnvKey] ?? '') !== '',
      },
      clave: keyName === null ? null : { envKey: keyName, presente: (this.deps.processEnv[keyName] ?? '') !== '', origen: this.deps.keys?.source(keyName) ?? ((this.deps.processEnv[keyName] ?? '') === '' ? null : 'entorno') },
      runner: config.tipo === 'opencode' ? { provider: config.runner.provider, baseURL: config.runner.baseURL ?? null } : null,
      estado,
      discrepancias: diffModels(conn.modelos, estado?.modelosDetectados ?? null),
    };
  }
}

/** Espacios (cualquiera) o caracteres de control: una clave pegada con un salto de línea de más rompería el header. */
function hasBlankOrControl(text: string): boolean {
  return [...text].some((c) => c.charCodeAt(0) <= 0x20 || c.charCodeAt(0) === 0x7f || /\s/.test(c));
}

/** La variable de la clave que se carga desde la pantalla: la de la API en los agentes CLI+API, o la de `api-key`. */
function keyEnvName(config: AgentConfig): string | null {
  if ('api' in config && config.api !== undefined) return config.api.envKey;
  return config.auth.modo === 'api-key' ? config.auth.envKey ?? null : null;
}

/** Los modelos se editan en la conexión activa: con la API activa se guardan en `api.modelos`. */
function withModels(config: AgentConfig, modelos: string[]): AgentConfig {
  if (resolveConnection(config).activa === 'api' && 'api' in config && config.api !== undefined) {
    return { ...config, api: { ...config.api, modelos } } as AgentConfig;
  }
  return { ...config, modelos } as AgentConfig;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`sin respuesta en ${ms / 1000} s`)), ms);
    timer.unref();
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}
