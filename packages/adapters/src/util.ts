import { execFile } from 'node:child_process';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { assertFlagSafe, buildAgentEnv } from '@aisd/core';
import type { DispatchRequest, ProbeResult } from '@aisd/core';

const execFileAsync = promisify(execFile);
export interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(reason: Error): void;
  readonly settled: boolean;
}

export function createDeferred<T>(): Deferred<T> {
  let resolveFn!: (value: T) => void;
  let rejectFn!: (reason: Error) => void;
  let settled = false;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });
  // Evita "unhandled rejection" si nadie espera la promesa (p. ej. el run falla antes de dar sesión).
  promise.catch(() => undefined);
  return {
    promise,
    resolve: (value) => {
      if (!settled) {
        settled = true;
        resolveFn(value);
      }
    },
    reject: (reason) => {
      if (!settled) {
        settled = true;
        rejectFn(reason);
      }
    },
    get settled() {
      return settled;
    },
  };
}

/**
 * Opciones de los comandos de chequeo (`--version`, listar modelos o sesiones). Con el entorno de lista blanca, igual
 * que los runs: sin esto el CLI heredaba todo `process.env` (incluido lo que el `.env` cargó). `neutralCwd` los corre
 * en la carpeta temporal para que no levanten la configuración local (`./opencode.json`, plugins) de donde arrancó
 * el dashboard.
 */
export function probeOptions(timeout: number, { neutralCwd = true }: { neutralCwd?: boolean } = {}): { timeout: number; env: Record<string, string>; cwd?: string } {
  return { timeout, env: buildAgentEnv(process.env), ...(neutralCwd ? { cwd: tmpdir() } : {}) };
}

/** `<cli> --version` como chequeo de salud de un agente de línea de comandos. */
export async function probeCliVersion(executable: string): Promise<ProbeResult> {
  try {
    const { stdout } = await execFileAsync(executable, ['--version'], probeOptions(10_000));
    return { saludable: true, version: stdout.trim(), detalle: 'La autenticación se confirma en el primer run.' };
  } catch (error) {
    return { saludable: false, detalle: `No se pudo ejecutar "${executable}": ${(error as Error).message}` };
  }
}

/** Lo que viaja como valor de una flag del CLI no puede empezar con "-" (se leería como otra opción). */
export function assertRequestFlagsSafe(request: DispatchRequest): void {
  assertFlagSafe(request.modelo, 'El modelo');
  if (request.sessionRef !== undefined) assertFlagSafe(request.sessionRef, 'La sesión');
  if (request.esfuerzo !== undefined) assertFlagSafe(request.esfuerzo, 'El esfuerzo');
}
