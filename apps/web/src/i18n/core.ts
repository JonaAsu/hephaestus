import en from './en';

/**
 * Idiomas de la interfaz. El español es el idioma FUENTE: el texto en español del código es la clave (`t('Guardar')`),
 * así el español no necesita diccionario y un texto sin traducir nunca queda en blanco: se ve en español.
 * Para sumar un idioma: una entrada acá, un diccionario `i18n/<código>/` con las mismas claves que `en` y nada más
 * (ver docs/IDIOMAS.md).
 */
export const LANGUAGES = [
  { code: 'es', name: 'Español', short: 'ES', locale: 'es' },
  { code: 'en', name: 'English', short: 'EN', locale: 'en' },
] as const;

export type Lang = (typeof LANGUAGES)[number]['code'];
export const SOURCE_LANG: Lang = 'es';
export const DEFAULT_LANG: Lang = 'es';
export const LANG_STORAGE_KEY = 'aisd.idioma';

type Dictionary = Readonly<Record<string, string>>;

const DICTIONARIES: Record<Lang, Dictionary> = { es: {}, en };

let current: Lang = DEFAULT_LANG;
const missing = new Set<string>();
const listeners = new Set<() => void>();

export const isLang = (value: unknown): value is Lang => LANGUAGES.some((l) => l.code === value);

/** El idioma guardado en este navegador; sin nada guardado (o inválido), el español: NO se adivina por el navegador. */
export function storedLang(): Lang {
  try {
    const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(LANG_STORAGE_KEY);
    return isLang(saved) ? saved : DEFAULT_LANG;
  } catch {
    return DEFAULT_LANG;
  }
}

export const getLang = (): Lang => current;
export const getLocale = (): string => LANGUAGES.find((l) => l.code === current)?.locale ?? 'es';

/** Cambia el idioma activo: lo recuerda (si se puede), actualiza `<html lang>` y avisa a quien escuche. */
export function setLang(lang: Lang, options: { persist?: boolean } = {}): void {
  current = lang;
  if (options.persist !== false) {
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // sin almacenamiento: vale para esta sesión de la página
    }
  }
  if (typeof document !== 'undefined') document.documentElement.lang = lang;
  for (const listener of listeners) listener();
}

export function subscribeLang(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function fill(text: string, params?: Readonly<Record<string, string | number>>): string {
  return params === undefined ? text : text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/**
 * Traduce un texto de la interfaz. La clave es el texto en español; `{nombre}` se reemplaza con `params`.
 * Sin traducción (o en español) devuelve la clave. En otro idioma, una clave sin entrada se anota (`missingKeys`)
 * para que los tests la encuentren.
 */
export function t(key: string, params?: Readonly<Record<string, string | number>>): string {
  if (current === SOURCE_LANG) return fill(key, params);
  const translated = DICTIONARIES[current][key];
  if (translated === undefined) {
    missing.add(key);
    return fill(key, params);
  }
  return fill(translated, params);
}

/**
 * Marca un texto en una CONSTANTE de módulo (listas de menús, columnas, etiquetas fijas) sin traducirlo todavía:
 * devuelve la clave tal cual. Se traduce al dibujar: `t(item.label)`. Nunca llames a `t()` al cargar el módulo: el
 * idioma puede cambiar después y quedaría congelado.
 */
export const msg = <K extends string>(key: K): K => key;

/** `plural(n, '{n} tarea', '{n} tareas')`: elige la clave por la cantidad y rellena `{n}` (más lo de `params`). */
export function plural(n: number, one: string, other: string, params: Readonly<Record<string, string | number>> = {}): string {
  return t(n === 1 ? one : other, { n, ...params });
}

export const dictionaryOf = (lang: Lang): Dictionary => DICTIONARIES[lang];
export const missingKeys = (): string[] => [...missing].sort();
export const resetMissingKeys = (): void => missing.clear();
