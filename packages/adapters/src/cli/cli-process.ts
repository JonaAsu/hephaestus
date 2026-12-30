import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { RunEvent, RunHandle } from '@aisd/core';
import { createDeferred } from '../util';

/** Cuánto de la salida de error se conserva para explicar un fallo. */
const STDERR_LIMIT = 2_000;

/** Traduce el JSONL de un CLI a eventos normalizados. Una instancia por run. */
export interface JsonlParser {
  /** Una línea ya parseada como JSON. */
  parse(value: unknown): RunEvent[];
  /** Id real de la sesión, en cuanto el CLI lo informó. */
  readonly sessionRef: string | null;
  /** ¿Ya se emitió el evento `fin`? */
  readonly finished: boolean;
  /** Último error informado por el propio CLI (para explicar una salida anormal). */
  readonly lastError: string | null;
  /**
   * Para CLIs que no emiten un evento de resultado: construye el `fin` a partir de cómo salió el proceso.
   * Solo se consulta si el parser no terminó solo y el run no fue cancelado ni venció. Devolver null
   * deja que se use el error genérico "terminó sin entregar un resultado".
   */
  end?(exit: { code: number | null; signal: NodeJS.Signals | null }): RunEvent[] | null;
}

export interface CliDispatchSpec {
  command: string;
  args: readonly string[];
  cwd: string;
  /** Entorno COMPLETO del hijo (construido desde cero por el worker). */
  env: Readonly<Record<string, string>>;
  /** Texto que se escribe por stdin y se cierra; omitido = stdin cerrado sin datos. */
  stdin?: string;
  /** Omitido = sin tope. */
  timeoutMs?: number | undefined;
  cancelGraceMs: number;
  parser: JsonlParser;
  /** Nombre legible del agente, para los mensajes de error. */
  label: string;
}

/**
 * Lanza un CLI de agente y expone su salida JSONL como un `RunHandle`.
 *
 * Garantías: el hijo corre en su propio grupo de procesos (cancelar mata también a sus nietos); cancelar
 * es SIGINT → gracia → SIGKILL; un run siempre termina con exactamente un `fin`; cancelar antes de arrancar
 * no lanza nada.
 */
export function dispatchCli(spec: CliDispatchSpec): RunHandle {
  const session = createDeferred<string>();
  let child: ChildProcess | undefined;
  let stopReason: string | null = null;
  let cancelledEarly = false;
  let graceTimer: NodeJS.Timeout | undefined;

  const alive = (): boolean => child !== undefined && child.exitCode === null && child.signalCode === null;
  const signalGroup = (signal: NodeJS.Signals): void => {
    // Solo se señala mientras SEGUIMOS teniendo el handle de un hijo vivo: el pid no puede haberse reciclado.
    if (!alive() || child?.pid === undefined) return;
    try {
      process.kill(-child.pid, signal);
    } catch {
      try {
        child.kill(signal);
      } catch {
        // ya terminó
      }
    }
  };

  const stop = async (reason: string): Promise<void> => {
    stopReason ??= reason;
    if (child === undefined) {
      cancelledEarly = true;
      return;
    }
    if (!alive()) return;
    signalGroup('SIGINT');
    graceTimer ??= setTimeout(() => signalGroup('SIGKILL'), spec.cancelGraceMs);
    graceTimer.unref();
  };

  const timeoutTimer = spec.timeoutMs === undefined ? undefined : setTimeout(() => void stop('tiempo excedido'), spec.timeoutMs);
  timeoutTimer?.unref();

  const finError = (fallback: string): RunEvent => ({
    tipo: 'fin',
    ok: false,
    error: stopReason === null ? fallback : stopReason === 'tiempo excedido' ? stopReason : `cancelado: ${stopReason}`,
  });

  async function* events(): AsyncGenerator<RunEvent> {
    try {
      if (cancelledEarly) {
        yield finError('cancelado antes de iniciar');
        return;
      }

      const proc = spawn(spec.command, [...spec.args], {
        cwd: spec.cwd,
        env: { ...spec.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: true,
      });
      child = proc;

      let stderr = '';
      proc.stderr?.setEncoding('utf8');
      proc.stderr?.on('data', (chunk: string) => {
        stderr = (stderr + chunk).slice(-STDERR_LIMIT);
      });
      // Un EPIPE al escribir el prompt (el CLI murió al arrancar) no debe tumbar el servidor.
      proc.stdin?.on('error', () => undefined);
      proc.stdin?.end(spec.stdin ?? '');

      const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: Error }>((resolve) => {
        proc.once('error', (error) => resolve({ code: null, signal: null, error }));
        proc.once('close', (code, signal) => resolve({ code, signal }));
      });

      const lines = createInterface({ input: proc.stdout!, crlfDelay: Infinity });
      for await (const line of lines) {
        const text = line.trim();
        if (text === '') continue;
        let value: unknown;
        try {
          value = JSON.parse(text);
        } catch {
          continue; // ruido que no es JSON (avisos del CLI): se ignora
        }
        for (const event of spec.parser.parse(value)) {
          if (event.tipo === 'inicio') session.resolve(event.sessionRef);
          yield event;
        }
      }

      const { code, signal, error } = await exited;
      if (spec.parser.finished) return;
      if (error !== undefined) {
        yield finError(`No se pudo ejecutar ${spec.command}: ${error.message}`);
        return;
      }
      if (stopReason !== null) {
        yield finError('');
        return;
      }
      const synthesized = spec.parser.end?.({ code, signal }) ?? null;
      if (synthesized !== null) {
        for (const event of synthesized) yield event;
        return;
      }
      const detail = spec.parser.lastError ?? (stderr.trim() === '' ? null : stderr.trim());
      const exit = signal === null ? `código ${code}` : `señal ${signal}`;
      yield {
        tipo: 'fin',
        ok: false,
        exitCode: code ?? undefined,
        error: `${spec.label} terminó (${exit}) sin entregar un resultado${detail === null ? '' : `: ${detail}`}`,
      };
    } finally {
      clearTimeout(timeoutTimer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      // Si el generador se abandona con el hijo vivo, no se lo deja huérfano.
      signalGroup('SIGKILL');
      if (spec.parser.sessionRef !== null) session.resolve(spec.parser.sessionRef);
      session.reject(new Error('El run terminó sin informar una sesión'));
    }
  }

  return { sessionRef: session.promise, events: events(), cancel: stop };
}

/** Texto recortado con elipsis, para detalles de herramientas. */
export function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit)}…`;
}

export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
