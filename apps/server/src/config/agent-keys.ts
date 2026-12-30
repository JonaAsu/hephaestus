import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { decryptSecret, encryptSecret, loadOrCreateKey, type EncryptedValue } from './db-settings';

/**
 * Claves de API que se cargan desde la pantalla Agentes (`data/agent-keys.json`, gitignoreado, 0600). Van cifradas
 * con AES-256-GCM con la misma clave local que la contraseña de Postgres (`data/.dbkey`); no se pueden leer por la
 * API ni salen en ningún log: la UI solo sabe SI hay una clave y de dónde viene.
 *
 * Se aplican sobre una COPIA del entorno (`env`), no sobre `process.env`: así la clave llega a los agentes por el
 * mecanismo de siempre (la lista blanca de `buildAgentEnv`) sin quedar expuesta a nada más del proceso del servidor.
 * Una clave guardada pisa a la de `.env`; al quitarla vuelve la de `.env`, si existía.
 */
export type KeySource = 'guardada' | 'entorno' | null;

const NAME = /^[A-Z][A-Z0-9_]*$/;

export class AgentKeyStore {
  private readonly saved = new Map<string, EncryptedValue>();

  /** `base` es el entorno original (.env + shell); `env` es el entorno vivo que ven los servicios. */
  constructor(
    private readonly path: string,
    private readonly keyPath: string,
    private readonly base: Readonly<Record<string, string | undefined>>,
    private readonly env: Record<string, string | undefined>,
  ) {}

  /** Lee el archivo y aplica las claves al entorno vivo. Un archivo ilegible no impide el arranque (se avisa por `onError`). */
  load(onError: (message: string) => void = () => undefined): void {
    if (!existsSync(this.path)) return;
    try {
      const raw = JSON.parse(readFileSync(this.path, 'utf8')) as unknown;
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('formato inesperado');
      const key = loadOrCreateKey(this.keyPath);
      for (const [name, value] of Object.entries(raw)) {
        if (!NAME.test(name)) continue;
        const encrypted = value as EncryptedValue;
        try {
          this.env[name] = decryptSecret(key, encrypted);
          this.saved.set(name, encrypted);
        } catch {
          onError(`No se pudo descifrar la clave guardada de ${name} (¿cambió data/.dbkey?). Cargala de nuevo desde Agentes.`);
        }
      }
    } catch (error) {
      onError(`No se pudo leer ${this.path}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  source(envKey: string): KeySource {
    if (this.saved.has(envKey)) return 'guardada';
    return (this.base[envKey] ?? '') === '' ? null : 'entorno';
  }

  /** Los valores en claro de todas las guardadas, para que el redactor los tache de lo que produzcan los agentes. */
  values(): string[] {
    return [...this.saved.keys()].map((name) => this.env[name]).filter((v): v is string => v !== undefined && v !== '');
  }

  /** ¿Habría una clave si se quitara la guardada? (la de `.env`). */
  hasFallback(envKey: string): boolean {
    return (this.base[envKey] ?? '') !== '';
  }

  set(envKey: string, value: string): void {
    this.assertName(envKey);
    const encrypted = encryptSecret(loadOrCreateKey(this.keyPath), value);
    const next = new Map(this.saved).set(envKey, encrypted);
    this.write(next); // primero el archivo: si falla, la memoria no cambia
    this.saved.set(envKey, encrypted);
    this.env[envKey] = value;
  }

  /** Quita la clave guardada; vuelve la de `.env` si la había. */
  clear(envKey: string): void {
    this.assertName(envKey);
    if (!this.saved.has(envKey)) return;
    const next = new Map(this.saved);
    next.delete(envKey);
    this.write(next);
    this.saved.delete(envKey);
    const original = this.base[envKey];
    if (original === undefined) delete this.env[envKey];
    else this.env[envKey] = original;
  }

  private assertName(envKey: string): void {
    if (!NAME.test(envKey)) throw new Error('nombre de variable inválido');
  }

  private write(entries: Map<string, EncryptedValue>): void {
    mkdirSync(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(Object.fromEntries(entries), null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, this.path);
    chmodSync(this.path, 0o600);
  }
}
