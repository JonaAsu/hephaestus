import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Una sesión de Claude Code que está abierta en un proceso (según el registro que el propio CLI mantiene). */
export interface LiveSession {
  pid: number;
  sessionId: string;
  cwd: string;
  /** `interactive` para una terminal o el editor; otros tipos para procesos de fondo. */
  kind: string;
  entrypoint?: string;
  /** Estado que informa el proceso (p. ej. `idle`, `busy`). */
  status?: string;
  /** Inicio del proceso tal como lo registró el CLI (`ps -o lstart`): identifica al proceso aunque el pid se reutilice. */
  procStart: string;
}

export type IsAlive = (pid: number, procStart: string) => Promise<boolean>;

export function defaultSessionsDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env['CLAUDE_CONFIG_DIR'] ?? join(homedir(), '.claude'), 'sessions');
}

/**
 * ¿Sigue vivo ESE proceso? No alcanza con que el pid exista: el sistema reutiliza pids, y un registro
 * viejo podría apuntar a un proceso ajeno. Se compara además la hora de inicio del proceso con la
 * que registró el CLI.
 *
 * OJO con la zona horaria: Claude Code registra `procStart` en **UTC**, mientras que `ps` informa en
 * hora local. Comparar directo rechazaba TODAS las sesiones vivas (se descubrió contra una máquina
 * real: una diferencia de exactamente el desfase horario). Se acepta la coincidencia en UTC (lo
 * observado) o en hora local (por si otra versión del CLI usa esa convención).
 */
export const isProcessAlive: IsAlive = async (pid, procStart) => {
  try {
    process.kill(pid, 0);
  } catch (error) {
    // EPERM = existe pero es de otro usuario (vivo); ESRCH = no existe.
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }

  const expected = normalizeStart(procStart);
  for (const env of [{ ...process.env, TZ: 'UTC' }, process.env]) {
    try {
      const { stdout } = await execFileAsync('ps', ['-o', 'lstart=', '-p', String(pid)], { timeout: 5_000, env });
      if (normalizeStart(stdout) === expected) return true;
    } catch {
      return false; // ps no encuentra el proceso: murió entre el kill(0) y acá
    }
  }
  return false;
};

const normalizeStart = (value: string): string => value.trim().replace(/\s+/g, ' ');

function parseRegistryEntry(raw: unknown): LiveSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const entry = raw as Record<string, unknown>;
  const pid = Number(entry['pid']);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  if (typeof entry['sessionId'] !== 'string' || entry['sessionId'] === '') return null;
  if (typeof entry['procStart'] !== 'string' || entry['procStart'] === '') return null;

  return {
    pid,
    sessionId: entry['sessionId'],
    cwd: typeof entry['cwd'] === 'string' ? entry['cwd'] : '',
    kind: typeof entry['kind'] === 'string' ? entry['kind'] : 'desconocido',
    procStart: entry['procStart'],
    ...(typeof entry['entrypoint'] === 'string' ? { entrypoint: entry['entrypoint'] } : {}),
    ...(typeof entry['status'] === 'string' ? { status: entry['status'] } : {}),
  };
}

/**
 * Lee el registro de sesiones vivas de Claude Code (`~/.claude/sessions/<pid>.json`) y devuelve solo las
 * cuyo proceso sigue vivo. Es tolerante: archivos ilegibles, ajenos o de formato inesperado se ignoran;
 * un directorio inexistente significa "ninguna sesión abierta".
 */
export async function readLiveSessions(options: { dir?: string; isAlive?: IsAlive } = {}): Promise<LiveSession[]> {
  const dir = options.dir ?? defaultSessionsDir();
  const isAlive = options.isAlive ?? isProcessAlive;

  let files: string[];
  try {
    files = (await readdir(dir)).filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }

  const parsed = await Promise.all(
    files.map(async (name) => {
      try {
        return parseRegistryEntry(JSON.parse(await readFile(join(dir, name), 'utf8')));
      } catch {
        return null;
      }
    }),
  );

  const candidates = parsed.filter((entry): entry is LiveSession => entry !== null);
  const alive = await Promise.all(candidates.map((entry) => isAlive(entry.pid, entry.procStart).catch(() => false)));
  return candidates.filter((_entry, index) => alive[index]);
}

export function describeLiveSession(session: LiveSession): string {
  const where = session.entrypoint ?? session.kind;
  return `abierta en ${where} (pid ${session.pid}${session.status ? `, ${session.status}` : ''})`;
}
