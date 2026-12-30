/**
 * Preferencias de la persona (cómo se ve y se lee la interfaz).
 * No tiene nada que ver con «Configuración», que es la del tablero.
 */
export interface Prefs {
  theme: 'fragua' | 'light' | 'dark' | 'system';
  density: 'comoda' | 'compacta';
  menuMode: 'sidebar' | 'header';
  sidebarCollapsed: boolean;
  /** Módulo con el que se abre la app (`/planes`); '' = el tablero. */
  homePath: string;
  fontScale: 90 | 100 | 115 | 130;
  reduceMotion: 'system' | 'on' | 'off';
  underlineLinks: boolean;
  /** Zona IANA; null = la del navegador. */
  timeZone: string | null;
  dateFormat: 'dd/mm/yyyy' | 'yyyy-mm-dd';
  timeFormat: '24h' | '12h';
  /** null = el idioma guardado en este navegador. */
  locale: 'es' | 'en' | null;
}
export type PrefKey = keyof Prefs;

export const DEFAULTS: Readonly<Prefs> = {
  theme: 'fragua',
  density: 'comoda',
  menuMode: 'sidebar',
  sidebarCollapsed: false,
  homePath: '',
  fontScale: 100,
  reduceMotion: 'system',
  underlineLinks: false,
  timeZone: null,
  dateFormat: 'dd/mm/yyyy',
  timeFormat: '24h',
  locale: null,
};
export const KEYS = Object.keys(DEFAULTS) as PrefKey[];
export const APP_KEYS = ['theme', 'density', 'menuMode', 'sidebarCollapsed', 'homePath'] as const satisfies readonly PrefKey[];
export const GLOBAL_KEYS = ['fontScale', 'reduceMotion', 'underlineLinks', 'timeZone', 'dateFormat', 'timeFormat', 'locale'] as const satisfies readonly PrefKey[];
/** Las de `app` que se pueden elegir para todas las aplicaciones. La página de inicio es siempre de cada una. */
export const SHARED_KEYS = ['theme', 'density', 'menuMode', 'sidebarCollapsed'] as const satisfies readonly PrefKey[];
export type SharedKey = (typeof SHARED_KEYS)[number];

function validZone(value: unknown): boolean {
  if (typeof value !== 'string' || value === '') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}
const one = (...values: unknown[]) => (value: unknown) => values.includes(value);
const VALID: Record<PrefKey, (value: unknown) => boolean> = {
  theme: one('fragua', 'light', 'dark', 'system'),
  density: one('comoda', 'compacta'),
  menuMode: one('sidebar', 'header'),
  sidebarCollapsed: one(true, false),
  homePath: (v) => typeof v === 'string' && /^(\/[a-z]{1,40})?$/.test(v),
  fontScale: one(90, 100, 115, 130),
  reduceMotion: one('system', 'on', 'off'),
  underlineLinks: one(true, false),
  timeZone: (v) => v === null || validZone(v),
  dateFormat: one('dd/mm/yyyy', 'yyyy-mm-dd'),
  timeFormat: one('24h', '12h'),
  locale: one('es', 'en', null),
};

/** Lo que sirve de un objeto cualquiera (el navegador, la cuenta): una clave ajena o un valor inválido se ignora. */
export function clean(source: unknown): Partial<Prefs> {
  if (typeof source !== 'object' || source === null) return {};
  return Object.fromEntries(Object.entries(source).filter(([key, value]) => Object.hasOwn(VALID, key) && VALID[key as PrefKey](value))) as Partial<Prefs>;
}
