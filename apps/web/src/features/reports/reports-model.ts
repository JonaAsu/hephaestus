import type { UsageTotals } from '@aisd/core';
import { formatCost, formatDuration, formatTokens } from '../../lib/format';
import { msg } from '../../i18n';

export const PRESETS = ['hoy', '7d', '30d', 'todo'] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_LABEL: Record<Preset, string> = { hoy: msg('Hoy'), '7d': msg('Últimos 7 días'), '30d': msg('Últimos 30 días'), todo: msg('Todo') };

const DAY_MS = 86_400_000;

/** Inicio del día LOCAL (los informes diarios se cortan a medianoche de la persona, no de UTC). */
export function startOfLocalDay(now: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Rango [desde, hasta) de un preset. `todo` = sin límites. */
export function rangeFor(preset: Preset, now: number): { desde?: number; hasta?: number } {
  if (preset === 'todo') return {};
  const today = startOfLocalDay(now);
  // "Últimos N días" incluye hoy: desde el inicio del día de hace N-1 días.
  return { desde: preset === 'hoy' ? today : today - (preset === '7d' ? 6 : 29) * DAY_MS };
}

export function queryString(range: { desde?: number; hasta?: number }, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams(extra);
  if (range.desde !== undefined) params.set('desde', String(range.desde));
  if (range.hasta !== undefined) params.set('hasta', String(range.hasta));
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * Lo PAGADO por uso de una API. Un "$0.00" engañaría: un run sin costo informado no costó cero, simplemente no lo
 * sabemos. Por eso: "—" si ninguno lo informó. Los runs con suscripción no cuentan acá (ver `equivalentLabel`).
 */
export function costLabel(totals: Pick<UsageTotals, 'runsConCosto' | 'costoUsd'>): string {
  return totals.runsConCosto === 0 ? '—' : formatCost(totals.costoUsd);
}

/** Lo que habrían costado por API los runs hechos con una suscripción: no es plata gastada. */
export function equivalentLabel(totals: Pick<UsageTotals, 'runsConEquivalente' | 'equivalenteUsd'>): string {
  return totals.runsConEquivalente === 0 ? '—' : `≈${formatCost(totals.equivalenteUsd)}`;
}

/** Runs sin ningún valor en USD (el agente no lo informa y no hay precio para calcularlo). */
export const runsSinValor = (t: Pick<UsageTotals, 'runs' | 'runsConCosto' | 'runsConEquivalente'>): number => Math.max(0, t.runs - t.runsConCosto - t.runsConEquivalente);

export { formatTokens } from '../../lib/format';

/**
 * Tokens comparables entre agentes y formas de pago: la entrada NUEVA (sin lo leído de la caché, que es mucho más
 * barato y en una sesión larga domina el total) y la salida. Es lo que consume la cuota de cualquier suscripción.
 */
export const tokensLabel = (t: Pick<UsageTotals, 'tokensIn' | 'tokensCache' | 'tokensOut'>): string =>
  t.tokensIn === 0 && t.tokensOut === 0 ? '—' : `${formatTokens(Math.max(0, t.tokensIn - t.tokensCache))} → ${formatTokens(t.tokensOut)}`;

export const cacheLabel = (t: Pick<UsageTotals, 'tokensCache'>): string => (t.tokensCache === 0 ? '—' : formatTokens(t.tokensCache));

export const timeLabel = (t: Pick<UsageTotals, 'tiempoMs'>): string => (t.tiempoMs === 0 ? '—' : formatDuration(t.tiempoMs));
