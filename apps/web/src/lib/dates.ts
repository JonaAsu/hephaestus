import { getPrefs } from '../prefs/store';

/** Fechas y horas según Preferencias → Región. `getPrefs()` se lee en cada llamada: un cambio vale en el próximo dibujo. */

const pad = (n: number): string => String(n).padStart(2, '0');

export const browserZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Opciones de región para un formato con palabras («lunes 3 de marzo»), que arma `Intl` en el idioma de la interfaz. */
export const region = (): { timeZone: string; hour12: boolean } => ({ timeZone: getPrefs().timeZone ?? browserZone(), hour12: getPrefs().timeFormat === '12h' });

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsIn(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

export interface Zoned {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}
/** Año, mes, día y hora de un instante en la zona elegida. */
export function zoned(ms: number): Zoned {
  return Object.fromEntries(partsIn(region().timeZone).formatToParts(ms).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])) as unknown as Zoned;
}

const asUtc = (p: Zoned): number => Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);

/** `2026-11-15T09:00` leído en la zona elegida → epoch-ms (NaN si no es una fecha). */
export function fromZoned(value: string): number {
  const wall = Date.parse(`${value}Z`);
  if (!Number.isFinite(wall)) return Number.NaN;
  // El desfase depende del instante: se corrige dos veces por si cae justo en un cambio de horario.
  let ms = wall;
  for (let i = 0; i < 2; i++) ms = wall - (asUtc(zoned(ms)) - ms);
  return ms;
}

export function formatDate(ms: number, { year = true }: { year?: boolean } = {}): string {
  const p = zoned(ms);
  if (getPrefs().dateFormat === 'yyyy-mm-dd') return `${year ? `${p.year}-` : ''}${pad(p.month)}-${pad(p.day)}`;
  return `${pad(p.day)}/${pad(p.month)}${year ? `/${p.year}` : ''}`;
}

export function formatTime(ms: number): string {
  const { hour, minute } = zoned(ms);
  if (getPrefs().timeFormat === '24h') return `${pad(hour)}:${pad(minute)}`;
  return `${hour % 12 === 0 ? 12 : hour % 12}:${pad(minute)} ${hour < 12 ? 'a. m.' : 'p. m.'}`;
}

export const formatDateTime = (ms: number): string => `${formatDate(ms)} ${formatTime(ms)}`;
