import { resolve } from 'node:path';
import { parseCidrs, type Cidr } from '../http/access';
import { parsePort } from '../port';

export interface AppEnv {
  port: number;
  logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
  dbDriver: string;
  databaseUrl: string;
  /** Configuración del motor de base (data/db.json) y clave local de cifrado. */
  dbConfigPath: string;
  dbKeyPath: string;
  /** Claves de API cargadas desde la pantalla Agentes (cifradas). */
  agentKeysPath: string;
  agentsConfigPath: string;
  seedsConfigPath: string;
  /** UI compilada que sirve el propio servidor (`pnpm build`). */
  webDist: string;
  /** Proveedores del runner OpenCode (opcional). */
  opencodeConfigPath: string;
  /** Orígenes de UI adicionales permitidos (dev server de Vite). */
  allowedOrigins: string[];
  /** Hosts adicionales (`host:puerto`) con que se llega al servidor, p. ej. su IP de WireGuard. */
  allowedHosts: string[];
  /** Subredes desde las que se acepta acceso remoto (con token). Vacío = solo esta máquina. */
  remoteAccess: Cidr[];
  /** Interfaz donde escucha: 127.0.0.1, o todas (0.0.0.0) si hay acceso remoto. */
  bindHost: string;
  /** Token de acceso para otras máquinas (se crea solo, 0600). */
  accessTokenPath: string;
  /** Secreto con que se firman los avisos por webhook (se crea solo, 0600). */
  webhookSecretPath: string;
}

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Lee y valida el entorno. Las rutas relativas se resuelven contra `baseDir` (raíz del repo). */
export function readEnv(source: NodeJS.ProcessEnv, baseDir: string = process.cwd()): AppEnv {
  const logLevel = source['LOG_LEVEL'] ?? 'info';
  if (!LOG_LEVELS.includes(logLevel as (typeof LOG_LEVELS)[number])) {
    throw new Error(`LOG_LEVEL inválido: "${logLevel}" (válidos: ${LOG_LEVELS.join(', ')})`);
  }

  const allowedOrigins = (source['ALLOWED_ORIGINS'] ?? '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin !== '');
  for (const origin of allowedOrigins) {
    if (!/^https?:\/\/[^/\s]+$/.test(origin)) {
      throw new Error(`ALLOWED_ORIGINS inválido: "${origin}" (formato esperado: http://host:puerto, sin ruta ni barra final)`);
    }
  }

  const allowedHosts = (source['ALLOWED_HOSTS'] ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter((host) => host !== '');
  for (const host of allowedHosts) {
    if (!/^[a-z0-9.-]+:\d{1,5}$/i.test(host)) {
      throw new Error(`ALLOWED_HOSTS inválido: "${host}" (formato esperado: host:puerto, p. ej. 100.64.0.1:8040)`);
    }
  }
  const remoteAccess = parseCidrs(source['REMOTE_ACCESS']);
  if (remoteAccess.length > 0 && allowedHosts.length === 0) {
    throw new Error('REMOTE_ACCESS necesita ALLOWED_HOSTS: la dirección con que la otra máquina llega a esta (p. ej. 100.64.0.1:8040).');
  }

  const databaseUrl = source['DATABASE_URL'] ?? './data/dashboard.db';
  return {
    port: parsePort(source['PORT']),
    logLevel: logLevel as AppEnv['logLevel'],
    dbDriver: source['DB_DRIVER'] ?? 'sqlite',
    databaseUrl: databaseUrl === ':memory:' ? databaseUrl : resolve(baseDir, databaseUrl),
    dbConfigPath: resolve(baseDir, source['DB_CONFIG'] ?? './data/db.json'),
    dbKeyPath: resolve(baseDir, source['DB_KEY'] ?? './data/.dbkey'),
    agentKeysPath: resolve(baseDir, source['AGENT_KEYS'] ?? './data/agent-keys.json'),
    agentsConfigPath: resolve(baseDir, source['AGENTS_CONFIG'] ?? './agents.json'),
    seedsConfigPath: resolve(baseDir, source['SEEDS_CONFIG'] ?? './seeds.json'),
    webDist: resolve(baseDir, source['WEB_DIST'] ?? './apps/web/dist'),
    opencodeConfigPath: resolve(baseDir, source['OPENCODE_CONFIG_FILE'] ?? './opencode.json'),
    allowedOrigins,
    allowedHosts,
    remoteAccess,
    bindHost: remoteAccess.length > 0 ? '0.0.0.0' : '127.0.0.1',
    accessTokenPath: resolve(baseDir, source['ACCESS_TOKEN'] ?? './data/.access-token'),
    webhookSecretPath: resolve(baseDir, source['WEBHOOK_SECRET'] ?? './data/.webhook-secret'),
  };
}
