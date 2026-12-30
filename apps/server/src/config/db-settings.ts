import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { renameSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * Configuración del motor de base de datos (`data/db.json`, gitignoreado). Vive en un ARCHIVO y no en
 * settings porque se necesita ANTES de abrir la base. La contraseña de Postgres nunca se guarda en
 * claro: va cifrada con AES-256-GCM usando una clave local (`data/.dbkey`, 0600) que no sale de esta
 * máquina. No es un hash (un hash no se puede revertir y el servidor necesita la contraseña para
 * conectarse): es cifrado reversible SOLO con esa clave local.
 */

export type DbMotor = 'sqlite' | 'postgres';

export interface EncryptedValue {
  iv: string;
  tag: string;
  data: string;
}

export interface PgSettings {
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: boolean;
  password?: EncryptedValue;
}

export interface DbFileConfig {
  motor: DbMotor;
  postgres?: PgSettings;
}

// --- cifrado ---------------------------------------------------------------------------------------

/** Lee la clave local; si no existe la crea (32 bytes aleatorios, solo legible por tu usuario). */
export function loadOrCreateKey(path: string): Buffer {
  if (existsSync(path)) {
    const key = Buffer.from(readFileSync(path, 'utf8').trim(), 'hex');
    if (key.length !== 32) throw new Error(`La clave de cifrado en ${path} está corrupta (se esperaban 32 bytes).`);
    return key;
  }
  mkdirSync(dirname(path), { recursive: true });
  const key = randomBytes(32);
  writeFileSync(path, `${key.toString('hex')}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return key;
}

export function encryptSecret(key: Buffer, plain: string): EncryptedValue {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

/** Largo del tag de GCM. Fijarlo es obligatorio: sin él, Node acepta tags truncados y se debilita la autenticación. */
const GCM_TAG_BYTES = 16;

export function decryptSecret(key: Buffer, value: EncryptedValue): string {
  const tag = Buffer.from(value.tag, 'base64');
  if (tag.length !== GCM_TAG_BYTES) throw new Error(`Tag de autenticación inválido (${tag.length} bytes; se esperaban ${GCM_TAG_BYTES}).`);
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(value.iv, 'base64'), { authTagLength: GCM_TAG_BYTES });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(Buffer.from(value.data, 'base64')), decipher.final()]).toString('utf8');
}

// --- archivo de configuración ------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Lee `db.json`; ausente o ilegible = SQLite (el comportamiento de siempre, nunca rompe el arranque). */
export function readDbConfig(path: string): DbFileConfig {
  if (!existsSync(path)) return { motor: 'sqlite' };
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    if (!isRecord(raw)) return { motor: 'sqlite' };
    const motor: DbMotor = raw['motor'] === 'postgres' ? 'postgres' : 'sqlite';
    const p = raw['postgres'];
    if (!isRecord(p) || typeof p['host'] !== 'string' || typeof p['database'] !== 'string' || typeof p['user'] !== 'string') {
      return { motor: motor === 'postgres' ? 'sqlite' : motor }; // postgres sin config completa no es usable
    }
    const password = isRecord(p['password']) ? (p['password'] as unknown as EncryptedValue) : undefined;
    return {
      motor,
      postgres: {
        host: p['host'],
        port: typeof p['port'] === 'number' ? p['port'] : 5432,
        database: p['database'],
        user: p['user'],
        ssl: p['ssl'] === true,
        ...(password === undefined ? {} : { password }),
      },
    };
  } catch {
    return { motor: 'sqlite' };
  }
}

/** Escritura atómica (temporal + rename), con permisos restrictivos: contiene la contraseña cifrada. */
export function writeDbConfig(path: string, config: DbFileConfig): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
}

/** URL de conexión con la contraseña YA descifrada. No se registra ni viaja por la API. */
export function buildPgUrl(settings: PgSettings, password: string): string {
  const auth = `${encodeURIComponent(settings.user)}:${encodeURIComponent(password)}`;
  const base = `postgres://${auth}@${settings.host}:${settings.port}/${encodeURIComponent(settings.database)}`;
  return settings.ssl ? `${base}?sslmode=require` : base;
}
