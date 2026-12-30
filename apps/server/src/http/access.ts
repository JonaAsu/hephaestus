import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Acceso desde otra máquina (p. ej. una segunda PC por WireGuard).
 *
 * Apagado (sin REMOTE_ACCESS) el servidor escucha solo en 127.0.0.1, como siempre. Encendido escucha en todas las
 * interfaces y cada request pasa por dos filtros, en este orden:
 *   1. Red: la IP de origen del socket (no un header: no se puede falsear desde HTTP) debe ser loopback o caer en
 *      una de las subredes declaradas. Cualquier otra (el Wi-Fi del bar, la LAN) recibe 403 sin más detalle.
 *   2. Token: desde fuera de loopback hace falta el token de acceso — `Authorization: Bearer <token>` (MCP, scripts)
 *      o la cookie que deja `POST /api/v1/acceso` (la UI en el navegador de la otra PC). Loopback sigue sin token:
 *      quien ya ejecuta procesos en esta máquina como tu usuario no gana nada pidiéndoselo.
 * No es un login de personas (eso llega aparte): es la llave de la máquina.
 */

export const ACCESS_COOKIE = 'aisd_acceso';
const COOKIE_MAX_AGE_S = 30 * 24 * 60 * 60;
/** Intentos fallidos por IP antes de bloquearla durante la ventana. */
const MAX_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

export interface Cidr {
  base: number;
  mask: number;
  text: string;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

/** `::ffff:100.64.0.2` (socket dual-stack) → `100.64.0.2`. */
export function normalizeAddress(address: string): string {
  const lower = address.toLowerCase();
  return lower.startsWith('::ffff:') && lower.includes('.') ? lower.slice(7) : lower;
}

export function isLoopback(address: string | undefined): boolean {
  if (address === undefined) return false;
  const ip = normalizeAddress(address);
  if (ip === '::1') return true;
  const n = ipv4ToInt(ip);
  return n !== null && n >>> 24 === 127;
}

/** Lista de subredes IPv4 separadas por coma (`100.64.0.0/24,100.64.1.5/32`). WireGuard suele usar IPv4. */
export function parseCidrs(raw: string | undefined): Cidr[] {
  const items = (raw ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  return items.map((text) => {
    const m = /^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/.exec(text);
    const ip = m === null ? null : ipv4ToInt(m[1] ?? '');
    const bits = m === null ? NaN : Number(m[2]);
    if (ip === null || !(bits >= 8 && bits <= 32)) {
      throw new Error(`REMOTE_ACCESS inválido: "${text}" (formato esperado: subred IPv4 como 100.64.0.0/24, de /8 a /32)`);
    }
    const mask = bits === 32 ? 0xffffffff : (0xffffffff << (32 - bits)) >>> 0;
    return { base: (ip & mask) >>> 0, mask, text };
  });
}

export function inNetworks(address: string | undefined, networks: readonly Cidr[]): boolean {
  if (address === undefined) return false;
  const n = ipv4ToInt(normalizeAddress(address));
  return n !== null && networks.some((net) => ((n & net.mask) >>> 0) === net.base);
}

/** Lee un secreto de 256 bits en hex (token de acceso, secreto del webhook); si no existe lo crea (archivo 0600). */
export function loadOrCreateSecret(path: string, nombre = 'El token de acceso'): string {
  if (existsSync(path)) {
    const token = readFileSync(path, 'utf8').trim();
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error(`${nombre} en ${path} está corrupto: borralo y se genera otro.`);
    return token;
  }
  return writeSecret(path);
}

export const loadOrCreateAccessToken = (path: string): string => loadOrCreateSecret(path);

/** Genera un secreto nuevo (rotación): el anterior deja de valer en cuanto el servidor lo relee. */
export const writeAccessToken = (path: string): string => writeSecret(path);

export function writeSecret(path: string): string {
  mkdirSync(dirname(path), { recursive: true });
  const token = randomBytes(32).toString('hex');
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
  return token;
}

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

export interface AccessRequest {
  method: string;
  /**
   * Patrón de la ruta que resolvió Fastify (`/api/v1/tasks/:id`), o undefined si ninguna coincide (404).
   * NUNCA la URL cruda: el router decodifica `%61pi` → `api` antes de rutear, y decidir sobre lo crudo deja pasar
   * `/%61pi/v1/...` a la API sin token.
   */
  route: string | undefined;
  remoteAddress: string | undefined;
  authorization: string | undefined;
  cookie: string | undefined;
}

export type AccessVerdict = { allowed: true } | { allowed: false; status: 401 | 403 | 429; message: string };

export class AccessControl {
  private readonly digest: Buffer;
  private readonly failures = new Map<string, number[]>();

  constructor(
    readonly networks: readonly Cidr[],
    token: string,
    private readonly now: () => number = Date.now,
  ) {
    this.digest = createHash('sha256').update(token).digest();
  }

  /** Comparación en tiempo constante (sobre los hashes, así el largo tampoco filtra nada). */
  tokenMatches(candidate: string | undefined): boolean {
    if (candidate === undefined || candidate === '') return false;
    return timingSafeEqual(createHash('sha256').update(candidate).digest(), this.digest);
  }

  /**
   * Lo que la otra máquina puede pedir sin token: la UI estática (para mostrar el formulario), el propio acceso y los
   * GET que no coinciden con ninguna ruta (el 404 solo entrega la app o un error). Todo lo demás exige token.
   */
  private static isPublic(method: string, route: string | undefined): boolean {
    if (route === '/api/v1/acceso') return method === 'GET' || method === 'POST' || method === 'DELETE';
    if (method !== 'GET') return false;
    if (route === undefined) return true;
    return !route.startsWith('/api/') && !route.startsWith('/ws/') && route !== '/mcp' && !route.startsWith('/mcp/');
  }

  isBlocked(address: string): boolean {
    const since = this.now() - FAILURE_WINDOW_MS;
    const recent = (this.failures.get(address) ?? []).filter((t) => t > since);
    if (recent.length === 0) this.failures.delete(address);
    else this.failures.set(address, recent);
    return recent.length >= MAX_FAILURES;
  }

  recordFailure(address: string): void {
    this.failures.set(address, [...(this.failures.get(address) ?? []), this.now()]);
  }

  /** ¿La request viene autenticada? (Bearer o cookie). Loopback cuenta como autenticada. */
  isAuthenticated(request: Pick<AccessRequest, 'remoteAddress' | 'authorization' | 'cookie'>): boolean {
    if (isLoopback(request.remoteAddress)) return true;
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.authorization ?? '')?.[1];
    return this.tokenMatches(bearer) || this.tokenMatches(readCookie(request.cookie, ACCESS_COOKIE));
  }

  check(request: AccessRequest): AccessVerdict {
    if (isLoopback(request.remoteAddress)) return { allowed: true };
    if (!inNetworks(request.remoteAddress, this.networks)) return { allowed: false, status: 403, message: 'Solicitud no permitida.' };
    const address = normalizeAddress(request.remoteAddress ?? '');
    if (this.isBlocked(address)) return { allowed: false, status: 429, message: 'Demasiados intentos fallidos: esperá unos minutos.' };
    if (AccessControl.isPublic(request.method, request.route)) return { allowed: true };
    if (this.isAuthenticated(request)) return { allowed: true };
    // Un Bearer o una cookie inválidos cuentan como intento fallido; no mandar nada, no (la UI pregunta primero).
    if (request.authorization !== undefined || readCookie(request.cookie, ACCESS_COOKIE) !== undefined) this.recordFailure(address);
    return { allowed: false, status: 401, message: 'Falta el token de acceso.' };
  }

  cookieFor(token: string): string {
    // Sin Secure: el tráfico va por HTTP dentro del túnel WireGuard (cifrado). SameSite=Strict cierra el CSRF.
    return `${ACCESS_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_MAX_AGE_S}`;
  }

  static clearCookie(): string {
    return `${ACCESS_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
  }
}
