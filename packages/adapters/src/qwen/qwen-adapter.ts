import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { assertRequestFlagsSafe, probeCliVersion } from '../util';
import type { AgentAdapter, AgentCapabilities, DispatchRequest, ProbeResult, RunHandle, SessionInfo } from '@aisd/core';
import { dispatchCli } from '../cli/cli-process';
import { QwenEventParser } from './qwen-events';

const EDIT_TOOLS = ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'];

export interface QwenAdapterOptions {
  id?: string;
  /** Binario de Qwen Code; por defecto `qwen` del PATH. */
  executablePath?: string;
  /** Raíz de datos de Qwen (por defecto `~/.qwen`). */
  qwenHome?: string;
  cancelGraceMs?: number;
}

/** Carpeta de proyecto de Qwen para un cwd: la ruta con cada separador reemplazado por "-". */
export const qwenProjectDir = (cwd: string): string => cwd.replace(/[^a-zA-Z0-9]/g, '-');

/** Argumentos de `qwen` headless para un request. Pura, para probarla sin lanzar nada. */
export function buildQwenArgs(request: DispatchRequest): string[] {
  // Qwen tampoco pregunta en modo headless: lo no pre-aprobado se deniega. La política se traduce a su
  // modo de aprobación: ejecutar shell → yolo, solo editar → auto-edit, nada → default (solo lectura).
  const approval = request.autoApprove.includes('Bash') ? 'yolo' : request.autoApprove.some((tool) => EDIT_TOOLS.includes(tool)) ? 'auto-edit' : 'default';
  return [
    // `--prompt=<texto>` en una sola pieza: un prompt que empiece con "-" no se interpreta como flag.
    `--prompt=${request.prompt}`,
    '-o', 'stream-json',
    '--model', request.modelo,
    '--approval-mode', approval,
    ...(request.sessionRef === undefined ? [] : ['--resume', request.sessionRef]),
  ];
}

export class QwenAdapter implements AgentAdapter {
  readonly id: string;
  readonly capabilities: AgentCapabilities = {
    resume: 'no-verificado',
    fork: false,
    modeloPorRun: true,
    esfuerzos: [], // Qwen Code lo toma de su settings.json, no de una flag por run
    aprobacionInteractiva: false,
    reporteCosto: false,
    presupuestoNativo: false,
  };

  private readonly executable: string;
  private readonly qwenHome: string;
  private readonly cancelGraceMs: number;

  constructor(options: QwenAdapterOptions = {}) {
    this.id = options.id ?? 'qwen';
    this.executable = options.executablePath ?? 'qwen';
    this.qwenHome = options.qwenHome ?? join(homedir(), '.qwen');
    this.cancelGraceMs = options.cancelGraceMs ?? 10_000;
  }

  probe(): Promise<ProbeResult> {
    return probeCliVersion(this.executable);
  }

  /**
   * Qwen guarda cada chat en `<home>/projects/<cwd codificado>/chats/<id>.jsonl`. El nombre de la carpeta
   * pierde información (todo separador pasa a "-"), así que el cwd solo se conoce si se lo pidió.
   */
  async listSessions(cwd?: string): Promise<SessionInfo[]> {
    if (cwd === undefined) return [];
    const dir = join(this.qwenHome, 'projects', qwenProjectDir(cwd), 'chats');
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return [];
    }
    const sessions: SessionInfo[] = [];
    for (const name of names) {
      if (!name.endsWith('.jsonl')) continue;
      try {
        const info = await stat(join(dir, name));
        sessions.push({ sessionRef: name.slice(0, -'.jsonl'.length), cwd, ultimaActividad: Math.floor(info.mtimeMs), bytes: info.size });
      } catch {
        // desapareció entre el listado y el stat
      }
    }
    return sessions.sort((a, b) => b.ultimaActividad - a.ultimaActividad);
  }

  dispatch(request: DispatchRequest): RunHandle {
    assertRequestFlagsSafe(request);
    if (request.esfuerzo !== undefined) throw new Error('Qwen Code no permite elegir el esfuerzo por run.');
    if (request.fork === true) throw new Error('Qwen Code no soporta ejecutar en una copia de la sesión (fork).');
    return dispatchCli({
      command: this.executable,
      args: buildQwenArgs(request),
      cwd: request.cwd,
      env: request.env,
      timeoutMs: request.timeoutMs,
      cancelGraceMs: this.cancelGraceMs,
      parser: new QwenEventParser(request.modelo),
      label: 'Qwen Code',
    });
  }
}
