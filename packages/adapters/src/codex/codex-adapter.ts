import { assertRequestFlagsSafe, probeCliVersion } from '../util';
import type { AgentAdapter, AgentCapabilities, DispatchRequest, PermisoModo, PlanUsage, ProbeResult, RunHandle, SessionInfo } from '@aisd/core';
import { dispatchCli } from '../cli/cli-process';
import { CodexEventParser } from './codex-events';
import { readCodexPlanUsage } from './codex-plan-usage';
import { defaultCodexHome, listCodexSessions } from './codex-sessions';

export const CODEX_DEFAULT_EFFORTS = ['low', 'medium', 'high', 'xhigh'] as const;
const WRITE_TOOLS = ['Edit', 'Write', 'Bash', 'MultiEdit', 'NotebookEdit'];

export interface CodexAdapterOptions {
  id?: string;
  /** Binario de Codex; por defecto `codex` del PATH. */
  executablePath?: string;
  /** Raíz de datos de Codex (por defecto `~/.codex`). */
  codexHome?: string;
  /** Niveles de `model_reasoning_effort` aceptados; por defecto los documentados. */
  esfuerzos?: readonly string[];
  /**
   * Cargar el `config.toml` del usuario (`~/.codex`). Por defecto NO: ese archivo puede traer servidores MCP y plugins
   * (control del navegador o del equipo de la app de escritorio) que quedan fuera del sandbox y que un run del
   * dashboard no pidió. La autenticación se sigue leyendo de `CODEX_HOME`.
   */
  usarConfigUsuario?: boolean;
  cancelGraceMs?: number;
}

export const CODEX_PERMISOS: readonly PermisoModo[] = ['manual', 'planificar', 'edicion', 'automatico'];

export type CodexSandbox = 'read-only' | 'workspace-write' | 'danger-full-access';

/**
 * Codex no tiene aprobación interactiva en `exec`: el permiso se resuelve con el sandbox.
 *  - manual:     lo que decida la política: con herramientas que escriben o ejecutan pre-aprobadas, escribe en la carpeta; si no, solo lee.
 *  - planificar: solo lectura.
 *  - edicion:    escritura dentro de la carpeta del run (sin red, sin salir de ella).
 *  - automatico: sin sandbox (acceso completo al equipo).
 */
export function codexSandbox(request: Pick<DispatchRequest, 'permisos' | 'autoApprove'>): CodexSandbox {
  switch (request.permisos ?? 'manual') {
    case 'planificar':
      return 'read-only';
    case 'edicion':
      return 'workspace-write';
    case 'automatico':
      return 'danger-full-access';
    default:
      return request.autoApprove.some((tool) => WRITE_TOOLS.includes(tool)) ? 'workspace-write' : 'read-only';
  }
}

/**
 * Argumentos de `codex exec` para un request. Pura, para poder probarla sin lanzar nada.
 *
 * `exec resume` y `exec fork` no aceptan `--sandbox` ni `--cd` (verificado contra codex 0.166): el sandbox viaja como
 * `-c sandbox_mode=…` (que SÍ rige al continuar: probado en ambos sentidos) y la carpeta es la del proceso.
 */
export function buildCodexArgs(request: DispatchRequest, options: { usarConfigUsuario?: boolean } = {}): string[] {
  const sandbox = codexSandbox(request);
  const common = [
    ...(options.usarConfigUsuario === true ? [] : ['--ignore-user-config']),
    '--json',
    '--skip-git-repo-check',
    '--model', request.modelo,
    ...(request.esfuerzo === undefined ? [] : ['-c', `model_reasoning_effort="${request.esfuerzo}"`]),
  ];
  // El prompt viaja por stdin ("-"): sin límite de largo de argv y sin que un "-" inicial se lea como flag.
  if (request.sessionRef === undefined) return ['exec', ...common, '--sandbox', sandbox, '--cd', request.cwd, '-'];
  const verbo = request.fork === true ? 'fork' : 'resume';
  return ['exec', verbo, ...common, '-c', `sandbox_mode="${sandbox}"`, request.sessionRef, '-'];
}

export class CodexAdapter implements AgentAdapter {
  readonly id: string;
  readonly capabilities: AgentCapabilities;

  private readonly executable: string;
  private readonly codexHome: string;
  private readonly cancelGraceMs: number;
  private readonly usarConfigUsuario: boolean;

  constructor(options: CodexAdapterOptions = {}) {
    this.id = options.id ?? 'codex';
    this.executable = options.executablePath ?? 'codex';
    this.codexHome = options.codexHome ?? defaultCodexHome();
    this.cancelGraceMs = options.cancelGraceMs ?? 10_000;
    this.usarConfigUsuario = options.usarConfigUsuario ?? false;
    this.capabilities = {
      // Verificado contra codex 0.166: despacho, continuar (`exec resume`) y copiar (`exec fork`) en modo headless.
      resume: 'confirmado',
      fork: true,
      modeloPorRun: true,
      esfuerzos: options.esfuerzos ?? CODEX_DEFAULT_EFFORTS,
      aprobacionInteractiva: false,
      reporteCosto: false, // informa tokens, no USD
      presupuestoNativo: false,
      modosPermiso: CODEX_PERMISOS,
      leerSesion: false,
      // Su sandbox lee todo el equipo y solo limita la escritura: no necesita que se le abran carpetas.
      leerOtrasCarpetas: true,
    };
  }

  probe(): Promise<ProbeResult> {
    return probeCliVersion(this.executable);
  }

  listSessions(cwd?: string): Promise<SessionInfo[]> {
    return listCodexSessions(this.codexHome, cwd);
  }

  /** Los límites del plan de ChatGPT que registró la última sesión de Codex (no hay forma de preguntarlos sin gastar cuota). */
  planUsage(): Promise<PlanUsage | null> {
    return readCodexPlanUsage(this.codexHome);
  }

  dispatch(request: DispatchRequest): RunHandle {
    assertRequestFlagsSafe(request);
    if (request.esfuerzo !== undefined && !this.capabilities.esfuerzos.includes(request.esfuerzo)) {
      throw new Error(`Esfuerzo inválido para Codex: "${request.esfuerzo}" (válidos: ${this.capabilities.esfuerzos.join(', ')})`);
    }
    if (request.permisos !== undefined && !CODEX_PERMISOS.includes(request.permisos)) {
      throw new Error(`Modo de permisos inválido para Codex: "${request.permisos}"`);
    }
    return dispatchCli({
      command: this.executable,
      args: buildCodexArgs(request, { usarConfigUsuario: this.usarConfigUsuario }),
      cwd: request.cwd,
      env: request.env,
      stdin: request.prompt,
      timeoutMs: request.timeoutMs,
      cancelGraceMs: this.cancelGraceMs,
      parser: new CodexEventParser(request.modelo),
      label: 'Codex',
    });
  }
}
