import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { PlanLimit, PlanUsage } from '@aisd/core';
import { isRecord } from '../cli/cli-process';
import { rolloutFiles } from './codex-sessions';

/** Cuánto del final de cada sesión se lee: el último `token_count` está al final. */
const TAIL_BYTES = 512 * 1024;
/** Cuántas sesiones (las más recientes) se revisan antes de rendirse. */
const MAX_FILES = 10;
const SEMANA_MIN = 7 * 24 * 60;

async function tail(path: string, size: number): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, size - length);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

function window(raw: unknown, medidoAt: number): PlanLimit | null {
  if (!isRecord(raw) || typeof raw['used_percent'] !== 'number') return null;
  const minutos = typeof raw['window_minutes'] === 'number' ? raw['window_minutes'] : null;
  // Formato actual: `resets_at` en segundos epoch; el anterior traía `resets_in_seconds` desde que se midió.
  const reiniciaAt =
    typeof raw['resets_at'] === 'number' ? raw['resets_at'] * 1000 : typeof raw['resets_in_seconds'] === 'number' ? medidoAt + raw['resets_in_seconds'] * 1000 : null;
  const porcentaje = Math.min(100, Math.max(0, raw['used_percent']));
  if (minutos !== null && minutos <= 6 * 60) return { clave: 'sesion', detalle: null, porcentaje, reiniciaAt };
  if (minutos === SEMANA_MIN) return { clave: 'semana', detalle: null, porcentaje, reiniciaAt };
  return { clave: 'otro', detalle: minutos === null ? null : `${minutos} min`, porcentaje, reiniciaAt };
}

/** Los límites de la ÚLTIMA línea de un rollout que los informa (`event_msg` de tipo `token_count`); null si ninguna. */
export function parseCodexRateLimits(text: string): PlanUsage | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    if (!line.includes('"rate_limits"')) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      continue; // la primera línea del tramo leído suele venir cortada
    }
    if (!isRecord(value) || !isRecord(value['payload'])) continue;
    const limits = value['payload']['rate_limits'];
    if (!isRecord(limits)) continue;
    const medidoAt = typeof value['timestamp'] === 'string' ? Date.parse(value['timestamp']) : NaN;
    if (Number.isNaN(medidoAt)) continue;
    const limites = [window(limits['primary'], medidoAt), window(limits['secondary'], medidoAt)].filter((l): l is PlanLimit => l !== null);
    if (limites.length === 0) continue;
    return { plan: typeof limits['plan_type'] === 'string' ? limits['plan_type'] : null, limites, medidoAt, origen: 'ultima-sesion' };
  }
  return null;
}

/**
 * Límites del plan de ChatGPT según la sesión de Codex más reciente que los registró (de la terminal o del tablero).
 * Codex no tiene una consulta sin gastar cuota: el dato es tan viejo como esa sesión (`medidoAt`).
 */
export async function readCodexPlanUsage(codexHome: string): Promise<PlanUsage | null> {
  const files = await rolloutFiles(join(codexHome, 'sessions'));
  const stats = await Promise.all(files.map(async (path) => stat(path).then((s) => ({ path, mtime: s.mtimeMs, size: s.size }), () => null)));
  const newest = stats.filter((s): s is NonNullable<typeof s> => s !== null && s.size > 0).sort((a, b) => b.mtime - a.mtime).slice(0, MAX_FILES);
  for (const file of newest) {
    const usage = parseCodexRateLimits(await tail(file.path, file.size).catch(() => ''));
    if (usage !== null) return usage;
  }
  return null;
}
