import { useSyncExternalStore } from 'react';
import { DEFAULT_LANG, getLang, setLang } from '../i18n/core';
import { clean, DEFAULTS, KEYS, type PrefKey, type Prefs } from './model';

/** Copia de este navegador: pinta al instante al abrir y es lo único que hay si no se entra con una cuenta. */
export const PREFS_STORAGE_KEY = 'aisd.preferencias';
const OLD_MENU_KEY = 'aisd.menu.colapsado';

function stored(): Prefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    // Hasta la 1.89 solo se recordaba el menú contraído.
    if (raw === null) return { ...DEFAULTS, sidebarCollapsed: window.localStorage.getItem(OLD_MENU_KEY) === 'true' };
    return { ...DEFAULTS, ...clean(JSON.parse(raw)) };
  } catch {
    return DEFAULTS; // sin almacenamiento, o con algo ilegible: valen las de siempre
  }
}

let current: Prefs = stored();
const listeners = new Set<() => void>();

export const getPrefs = (): Prefs => current;
export function subscribePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const usePrefs = (): Prefs => useSyncExternalStore(subscribePrefs, getPrefs, getPrefs);

export function setPrefs(changes: Partial<Prefs>): void {
  const next = { ...current, ...changes };
  if (KEYS.every((key: PrefKey) => next[key] === current[key])) return;
  const langChanged = next.locale !== current.locale;
  current = next;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // vale mientras la página siga abierta
  }
  refresh(langChanged);
}

function refresh(langChanged: boolean): void {
  applyPrefs();
  for (const listener of listeners) listener();
  // Al final: cambiar el idioma vuelve a montar la app, y tiene que encontrar el resto ya aplicado.
  if (langChanged && (current.locale ?? DEFAULT_LANG) !== getLang()) setLang(current.locale ?? DEFAULT_LANG);
}

/** Vuelve a leer lo guardado (lo cambió otra pestaña). */
export function reloadPrefs(): void {
  const before = current.locale;
  current = stored();
  refresh(before !== current.locale);
}

const matches = (query: string): boolean => typeof window.matchMedia === 'function' && window.matchMedia(query).matches;

/** Lo que se resuelve con CSS va en atributos de `<html>`; el tamaño del texto escala todo lo medido en `rem`. */
export function applyPrefs(): void {
  const root = document.documentElement;
  const { theme } = current;
  const light = theme === 'light' || (theme === 'system' && matches('(prefers-color-scheme: light)'));
  const tema = light ? 'claro' : theme === 'fragua' ? 'fragua' : 'oscuro';
  root.dataset['tema'] = tema;
  root.dataset['densidad'] = current.density;
  root.dataset['subrayar'] = current.underlineLinks ? 'si' : 'no';
  root.dataset['movimiento'] = current.reduceMotion === 'on' || (current.reduceMotion === 'system' && matches('(prefers-reduced-motion: reduce)')) ? 'reducido' : 'normal';
  root.style.fontSize = current.fontScale === 100 ? '' : `${current.fontScale}%`;
  // La barra del navegador del celular acompaña al tema.
  const panel = getComputedStyle(root).getPropertyValue('--color-panel').trim();
  if (panel !== '') document.querySelector('meta[name="theme-color"]')?.setAttribute('content', panel);
}

/** Aplica lo guardado y sigue los cambios del sistema y de otras pestañas. Se llama una vez, antes de dibujar. */
export function startPrefs(): void {
  if (current.locale !== null) setLang(current.locale);
  applyPrefs();
  for (const query of ['(prefers-color-scheme: light)', '(prefers-reduced-motion: reduce)']) window.matchMedia?.(query).addEventListener('change', applyPrefs);
  window.addEventListener('storage', (event) => {
    if (event.key === PREFS_STORAGE_KEY) reloadPrefs();
  });
}
