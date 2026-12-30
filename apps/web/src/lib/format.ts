import { t } from '../i18n';
import { formatDate, formatTime, zoned } from './dates';

export function formatCost(usd: number | null | undefined): string {
  if (usd === null || usd === undefined) return '—';
  return usd < 0.01 && usd > 0 ? `$${usd.toFixed(4)}` : `$${usd.toFixed(2)}`;
}

/**
 * Costo de un run. Con una suscripción no es plata gastada sino lo que habría costado por API: va con «≈» y la
 * explicación queda en `title` (para un atributo `title` o un `aria-label`).
 */
export function runCost(usd: number | null | undefined, facturacion: string | null | undefined): { texto: string; title: string } | null {
  if (usd === null || usd === undefined) return null;
  return facturacion === 'suscripcion'
    ? { texto: `≈${formatCost(usd)}`, title: t('Equivalente en precio de API: con tu suscripción no se cobra aparte') }
    : { texto: formatCost(usd), title: t('Costo por uso de la API') };
}

/** Lo pagado por uso y el equivalente de las suscripciones, juntos: «$1.20 + ≈$3.40». null en ambos = «—». */
export function formatUsdPair(costo: number | null, equivalente: number | null): string {
  const partes = [...(costo === null ? [] : [formatCost(costo)]), ...(equivalente === null ? [] : [`≈${formatCost(equivalente)}`])];
  return partes.length === 0 ? '—' : partes.join(' + ');
}

/** Entrada nueva (sin lo leído de la caché) → salida: la medida que sirve para comparar agentes. */
export const formatNewTokens = (u: { tokensIn: number; tokensCache: number; tokensOut: number }): string =>
  `${formatTokens(Math.max(0, u.tokensIn - u.tokensCache))} → ${formatTokens(u.tokensOut)}`;

export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return minutes > 0 ? `${minutes}m ${String(rest).padStart(2, '0')}s` : `${rest}s`;
}

/** Hora programada, corta y en hora local: "hoy 22:30", "mañana 03:00" o "15/11 09:00". */
export function formatSchedule(timestampMs: number, now: number = Date.now()): string {
  const hora = formatTime(timestampMs);
  const dayStart = (ms: number) => {
    const p = zoned(ms);
    return Date.UTC(p.year, p.month - 1, p.day);
  };
  const days = Math.round((dayStart(timestampMs) - dayStart(now)) / 86_400_000);
  if (days === 0) return t('hoy {hora}', { hora });
  if (days === 1) return t('mañana {hora}', { hora });
  return `${formatDate(timestampMs, { year: false })} ${hora}`;
}

export function formatRelative(timestampMs: number, now: number = Date.now()): string {
  const diff = Math.max(0, now - timestampMs);
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 1) return t('ahora');
  if (minutes < 60) return t('hace {n} min', { n: minutes });
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('hace {n} h', { n: hours });
  return t('hace {n} d', { n: Math.floor(hours / 24) });
}

/** Últimos dos segmentos de una ruta: `/Users/x/Desarrollo/projects/Interno` → `projects/Interno`. */
export function shortPath(path: string): string {
  return path.split('/').filter(Boolean).slice(-2).join('/');
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

/** Cantidad de tokens compacta: 950 · 4.2 k · 180 k · 1.3 M. */
export function formatTokens(n: number): string {
  if (n < 1_000) return String(n);
  if (n < 1_000_000) return `${(n / 1_000).toFixed(n < 10_000 ? 1 : 0)} k`;
  return `${(n / 1_000_000).toFixed(1)} M`;
}
