import { open, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { SessionInfo } from '@aisd/core';
import { clip, isRecord } from '../cli/cli-process';

/** Cuánto del comienzo de cada archivo se lee (las instrucciones base y el contexto ocupan ~120 KB antes del primer mensaje de la persona). */
const HEAD_BYTES = 256 * 1024;
/** Tope de sesiones devueltas (las más recientes). */
const MAX_SESSIONS = 300;

export const defaultCodexHome = (): string => join(homedir(), '.codex');

async function head(path: string): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

/** Todos los `rollout-*.jsonl` bajo `<home>/sessions/AAAA/MM/DD/`. */
export async function rolloutFiles(sessionsDir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (dir: string, depth: number): Promise<void> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory() && depth < 3) await walk(full, depth + 1);
      else if (entry.isFile() && entry.name.startsWith('rollout-') && entry.name.endsWith('.jsonl')) files.push(full);
    }
  };
  await walk(sessionsDir, 0);
  return files;
}

/** El texto de un mensaje de la persona, en el formato viejo (`user_message`) y en el actual (`item_completed` de un `UserMessage`). */
function userMessage(payload: Record<string, unknown>): string | undefined {
  if (payload['type'] === 'user_message' && typeof payload['message'] === 'string') return payload['message'];
  const item = payload['item'];
  if (payload['type'] !== 'item_completed' || !isRecord(item) || item['type'] !== 'UserMessage' || !Array.isArray(item['content'])) return undefined;
  const text = item['content'].find((part): part is Record<string, unknown> => isRecord(part) && part['type'] === 'text' && typeof part['text'] === 'string');
  return text === undefined ? undefined : String(text['text']);
}

/** Extrae id/cwd/título del comienzo de un rollout; null si no tiene un `session_meta` válido. */
export function parseRolloutHead(text: string): { id: string; cwd: string; titulo?: string } | null {
  let meta: { id: string; cwd: string } | null = null;
  let titulo: string | undefined;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue; // última línea cortada por el límite de lectura
    }
    if (!isRecord(value) || !isRecord(value['payload'])) continue;
    const payload = value['payload'];
    if (value['type'] === 'session_meta' && meta === null) {
      const id = payload['id'] ?? payload['session_id'];
      if (typeof id === 'string' && typeof payload['cwd'] === 'string') meta = { id, cwd: payload['cwd'] };
    } else if (value['type'] === 'event_msg' && titulo === undefined) {
      const message = userMessage(payload);
      if (message !== undefined) titulo = clip(message.trim().split('\n')[0] ?? '', 80);
    }
  }
  if (meta === null) return null;
  return { ...meta, ...(titulo === undefined || titulo === '' ? {} : { titulo }) };
}

/** Sesiones de Codex leídas del disco (`<home>/sessions`), más recientes primero. */
export async function listCodexSessions(codexHome: string, cwd?: string): Promise<SessionInfo[]> {
  const files = await rolloutFiles(join(codexHome, 'sessions'));
  const stats = await Promise.all(
    files.map(async (path) => {
      try {
        const info = await stat(path);
        return { path, mtime: info.mtimeMs, size: info.size };
      } catch {
        return null;
      }
    }),
  );
  const newest = stats
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    .sort((a, b) => b.mtime - a.mtime)
    .slice(0, MAX_SESSIONS);

  const sessions: SessionInfo[] = [];
  for (const entry of newest) {
    let parsed;
    try {
      parsed = parseRolloutHead(await head(entry.path));
    } catch {
      continue;
    }
    if (parsed === null) continue;
    if (cwd !== undefined && parsed.cwd !== cwd) continue;
    sessions.push({
      sessionRef: parsed.id,
      cwd: parsed.cwd,
      ultimaActividad: Math.floor(entry.mtime),
      bytes: entry.size,
      ...(parsed.titulo === undefined ? {} : { titulo: parsed.titulo }),
    });
  }
  return sessions;
}
