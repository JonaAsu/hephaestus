import type { PlanLimit, PlanUsage } from '@aisd/core';
import { isRecord } from '../cli/cli-process';

const toMs = (iso: unknown): number | null => {
  if (typeof iso !== 'string') return null;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
};
const pct = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : null);

/** Una fila del servidor (`rate_limits.limits[]`): se clasifica por `kind`, nunca por su texto. */
function fromRow(row: Record<string, unknown>): PlanLimit | null {
  const porcentaje = pct(row['percent']);
  if (porcentaje === null) return null;
  const reiniciaAt = toMs(row['resets_at']);
  const kind = typeof row['kind'] === 'string' ? row['kind'] : '';
  if (kind === 'session') return { clave: 'sesion', detalle: null, porcentaje, reiniciaAt };
  if (kind === 'weekly_all') return { clave: 'semana', detalle: null, porcentaje, reiniciaAt };
  const scope = isRecord(row['scope']) ? row['scope'] : null;
  const model = scope !== null && isRecord(scope['model']) ? scope['model']['display_name'] : undefined;
  const surface = scope !== null && isRecord(scope['surface']) ? scope['surface']['display_name'] : undefined;
  if (kind === 'weekly_scoped' && typeof model === 'string') return { clave: 'semana-modelo', detalle: model, porcentaje, reiniciaAt };
  // Un medidor nuevo del servidor: se muestra igual, con lo que diga de sí mismo.
  const label = typeof row['label'] === 'string' ? row['label'] : typeof surface === 'string' ? surface : kind;
  return { clave: 'otro', detalle: label === '' ? null : label, porcentaje, reiniciaAt };
}

/**
 * Traduce la respuesta de `usage_EXPERIMENTAL…()` del SDK (la de `/usage` en la terminal). Prefiere las filas que manda
 * el servidor (`limits`); si no vienen, las ventanas de 5 h y 7 días. null si el plan no tiene límites (clave de API).
 */
export function parseClaudeUsage(raw: unknown, now: number): PlanUsage | null {
  if (!isRecord(raw) || raw['rate_limits_available'] !== true || !isRecord(raw['rate_limits'])) return null;
  const limits = raw['rate_limits'];
  const plan = typeof raw['subscription_type'] === 'string' ? raw['subscription_type'] : null;

  let limites: PlanLimit[] = [];
  if (Array.isArray(limits['limits'])) {
    limites = limits['limits'].filter(isRecord).flatMap((row) => fromRow(row) ?? []);
  } else {
    for (const [key, clave] of [['five_hour', 'sesion'], ['seven_day', 'semana']] as const) {
      const window = limits[key];
      const porcentaje = isRecord(window) ? pct(window['utilization']) : null;
      if (isRecord(window) && porcentaje !== null) limites.push({ clave, detalle: null, porcentaje, reiniciaAt: toMs(window['resets_at']) });
    }
  }
  return { plan, limites, medidoAt: now, origen: 'consulta' };
}
