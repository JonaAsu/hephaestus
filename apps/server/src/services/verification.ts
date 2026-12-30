import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createDeferred } from '@aisd/adapters';
import { VERIFICATION_AGENT, verificationFeedback, type AgentCapabilities, type DispatchRequest, type RunEvent, type RunHandle, type VerificationCommand } from '@aisd/core';
import { TIMEOUT_ERROR } from './executor';

/** Lo que se conserva de la salida de un comando para armar la corrección (el final es lo que importa). */
const KEEP_OUTPUT_CHARS = 200_000;
/** Tope de lo que un comando escribe en la consola del run: lo demás se cuenta pero no se guarda evento por evento. */
const CONSOLE_MAX_CHARS = 120_000;
/** Cada cuánto se junta la salida en un evento (un evento por línea llenaría la base). */
const FLUSH_MS = 400;

// eslint-disable-next-line no-control-regex -- secuencias de escape ANSI (colores, cursor) que no sirven en la consola ni en un prompt
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b[@-Z\\-_]/g;

export interface VerificationOptions {
  commands: readonly VerificationCommand[];
  /** Tope de CADA comando. */
  timeoutMs: number;
  cancelGraceMs?: number;
  /** Intérprete con el que se ejecuta la línea de comando. */
  shell?: string;
}

/** Lo que el ejecutor necesita de un «agente» para correr un paso; una verificación lo cumple sin ser un agente. */
export interface MechanicalEntry {
  mecanico: true;
  config: { id: string };
  adapter: { capabilities: AgentCapabilities; dispatch(request: DispatchRequest): RunHandle };
}

const CAPABILITIES: AgentCapabilities = {
  resume: 'no',
  fork: false,
  modeloPorRun: false,
  esfuerzos: [],
  aprobacionInteractiva: false,
  reporteCosto: false,
  presupuestoNativo: false,
};

/** El «agente» de un paso de verificación: corre los comandos y habla el mismo idioma de eventos que un agente. */
export function verificationEntry(options: VerificationOptions): MechanicalEntry {
  return {
    mecanico: true,
    config: { id: VERIFICATION_AGENT },
    adapter: { capabilities: CAPABILITIES, dispatch: (request) => runVerification(options, request.env) },
  };
}

/** Texto que queda como «prompt» del run en el historial: qué se ejecutó y dónde. */
export function describeVerification(commands: readonly VerificationCommand[]): string {
  return ['Verificación automática (sin modelo). Comandos:', ...commands.map((c) => `- ${c.componente} (${c.cwd}): ${c.comando}`)].join('\n');
}

const seconds = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))} s`;

/**
 * Ejecuta los comandos de verificación uno tras otro y se detiene en el primero que falla. Mismas garantías que un
 * run de agente: cada comando corre en su propio grupo de procesos (cancelar mata también a sus hijos), cancelar es
 * SIGINT → gracia → SIGKILL, y siempre termina con exactamente un `fin`. El `fin` de un comando que falló lleva su
 * código en `exitCode` y, como resumen, la corrección que se le devuelve al agente.
 */
export function runVerification(options: VerificationOptions, env: Readonly<Record<string, string>>): RunHandle {
  const session = createDeferred<string>();
  // Una verificación no tiene sesión: el ejecutor ya tolera este rechazo (igual que el de un run que falla al arrancar).
  session.promise.catch(() => undefined);
  session.reject(new Error('la verificación terminó sin informar una sesión'));

  const graceMs = options.cancelGraceMs ?? 5_000;
  let child: ChildProcess | undefined;
  /** El comando en curso todavía tiene su salida abierta: él o algún hijo suyo sigue vivo. */
  let running = false;
  let stopReason: string | null = null;
  let graceTimer: NodeJS.Timeout | undefined;

  // Se señala al GRUPO mientras su salida siga abierta, no solo mientras viva el intérprete: un `sh` que muere con
  // el SIGINT puede dejar hijos (los lanzados con `&` lo ignoran) que retienen la salida y nunca terminarían. Con la
  // salida abierta el grupo sigue existiendo, así que su id no pudo reciclarse.
  const alive = (): boolean => child !== undefined && running;
  const signalGroup = (signal: NodeJS.Signals): void => {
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
  const stop = (reason: string): void => {
    stopReason ??= reason;
    if (!alive()) return;
    signalGroup('SIGINT');
    graceTimer ??= setTimeout(() => signalGroup('SIGKILL'), graceMs);
    graceTimer.unref();
  };
  const stopError = (): string => (stopReason === TIMEOUT_ERROR ? TIMEOUT_ERROR : `cancelado: ${stopReason}`);

  async function* runOne(command: VerificationCommand): AsyncGenerator<RunEvent, { code: number | null; salida: string; spawnError: string | null }> {
    if (!existsSync(command.cwd)) return { code: null, salida: '', spawnError: `la carpeta ${command.cwd} no existe` };

    const proc = spawn(options.shell ?? '/bin/sh', ['-c', command.comando], { cwd: command.cwd, env: { ...env }, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    child = proc;
    running = true;
    graceTimer = undefined;
    const timeout = setTimeout(() => stop(TIMEOUT_ERROR), options.timeoutMs);
    timeout.unref();

    let salida = '';
    let pending = '';
    let shown = 0;
    let closed = false;
    let wake: (() => void) | null = null;
    const notify = (): void => {
      wake?.();
      wake = null;
    };
    const onData = (chunk: string): void => {
      const clean = chunk.replace(ANSI, '').replace(/\r\n?/g, '\n');
      salida = (salida + clean).slice(-KEEP_OUTPUT_CHARS);
      pending += clean;
      notify();
    };
    for (const stream of [proc.stdout, proc.stderr]) {
      stream?.setEncoding('utf8');
      stream?.on('data', onData);
    }
    const exited = new Promise<{ code: number | null; error?: Error }>((resolve) => {
      proc.once('error', (error) => resolve({ code: null, error }));
      proc.once('close', (code) => resolve({ code }));
    });
    void exited.then(() => {
      closed = true;
      running = false;
      notify();
    });

    try {
      while (!closed || pending !== '') {
        if (pending === '') {
          await new Promise<void>((resolve) => (wake = resolve));
          continue;
        }
        // Se junta un rato y se emiten solo líneas completas (el resto espera a su salto de línea o al cierre).
        if (!closed) await new Promise((resolve) => setTimeout(resolve, FLUSH_MS));
        const cut = closed ? pending.length : pending.lastIndexOf('\n') + 1;
        if (cut === 0) {
          if (!closed) await new Promise<void>((resolve) => (wake = resolve));
          continue;
        }
        const texto = pending.slice(0, cut).replace(/\n+$/, '');
        pending = pending.slice(cut);
        if (texto === '' || shown >= CONSOLE_MAX_CHARS) continue;
        shown += texto.length;
        yield { tipo: 'texto', parcial: false, texto: `\`\`\`\n${texto}\n\`\`\`` };
        if (shown >= CONSOLE_MAX_CHARS) yield { tipo: 'texto', parcial: false, texto: '_(la salida sigue: de acá en adelante no se muestra en la consola)_' };
      }
      const { code, error } = await exited;
      return { code, salida, spawnError: error === undefined ? null : error.message };
    } finally {
      clearTimeout(timeout);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      // Si quien consume abandona a mitad de camino, no queda un proceso suelto.
      signalGroup('SIGKILL');
      running = false;
    }
  }

  async function* events(): AsyncGenerator<RunEvent> {
    const hechos: string[] = [];
    for (const command of options.commands) {
      if (stopReason !== null) {
        yield { tipo: 'fin', ok: false, error: stopError() };
        return;
      }
      const nombre = `verificación · ${command.componente}`;
      yield { tipo: 'herramienta', nombre, detalle: command.comando };
      const started = Date.now();
      const result = yield* runOne(command);
      const duracion = seconds(Date.now() - started);

      if (stopReason !== null) {
        yield { tipo: 'herramienta_fin', nombre, ok: false, resumen: stopReason };
        yield { tipo: 'fin', ok: false, error: stopError() };
        return;
      }
      if (result.spawnError !== null) {
        yield { tipo: 'herramienta_fin', nombre, ok: false, resumen: result.spawnError };
        yield { tipo: 'fin', ok: false, error: `No se pudo ejecutar la verificación de «${command.componente}»: ${result.spawnError}` };
        return;
      }
      if (result.code !== 0) {
        yield { tipo: 'herramienta_fin', nombre, ok: false, resumen: `código ${result.code ?? '?'} en ${duracion}` };
        yield {
          tipo: 'fin',
          ok: false,
          error: `La verificación de «${command.componente}» falló (${result.code === null ? 'sin código de salida' : `código ${result.code}`}).`,
          resumen: verificationFeedback({ componente: command.componente, comando: command.comando, exitCode: result.code, salida: result.salida }),
          ...(result.code === null ? {} : { exitCode: result.code }),
        };
        return;
      }
      yield { tipo: 'herramienta_fin', nombre, ok: true, resumen: `correcto en ${duracion}` };
      hechos.push(`- ${command.componente}: \`${command.comando}\` (${duracion})`);
    }
    yield { tipo: 'fin', ok: true, exitCode: 0, resumen: ['Verificación correcta:', ...hechos].join('\n') };
  }

  return {
    sessionRef: session.promise,
    events: events(),
    cancel: (motivo) => {
      stop(motivo);
      return Promise.resolve();
    },
  };
}
