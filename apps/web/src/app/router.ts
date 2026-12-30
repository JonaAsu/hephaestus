import { useEffect, useState } from 'react';
import { getPrefs } from '../prefs/store';

export const ROUTES = ['tablero',
  'proyectos', 'sesiones', 'ejecuciones', 'informes', 'archivo', 'agentes', 'conexiones',
  'configuracion', 'preferencias'] as const;
export type Route = (typeof ROUTES)[number];

export interface Location {
  route: Route;
  /** Parámetros de la parte `?a=b` del hash (p. ej. `#/ejecuciones?run=abc`). */
  params: URLSearchParams;
}

/** Pantallas que pasaron a ser una sección de otra: los enlaces viejos siguen funcionando. */
const MOVED: Record<string, { route: Route; params: Record<string, string> }> = {
  basedatos: { route: 'configuracion', params: { seccion: 'basedatos' } },
};

/** Interpreta un hash como `#/ejecuciones?run=abc`. Lo desconocido cae en el tablero. */
export function parseHash(hash: string): Location {
  const [path = '', query = ''] = hash.replace(/^#\/?/, '').split('?');
  const moved = Object.hasOwn(MOVED, path) ? MOVED[path] : undefined;
  if (moved !== undefined) return { route: moved.route, params: new URLSearchParams(moved.params) };
  const route = (ROUTES as readonly string[]).includes(path) ? (path as Route) : 'tablero';
  return { route, params: new URLSearchParams(query) };
}

export function buildHash(route: Route, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return `#/${route}${query === '' ? '' : `?${query}`}`;
}

export function navigate(route: Route, params: Record<string, string> = {}): void {
  window.location.hash = buildHash(route, params);
}

/** Al abrir la app sin una dirección concreta va al módulo elegido en Preferencias. */
export function openStartPage(): void {
  if (window.location.hash.replace(/^#\/?/, '') !== '') return;
  const route = ROUTES.find((r) => `/${r}` === getPrefs().homePath);
  if (route !== undefined) window.history.replaceState(null, '', buildHash(route));
}

/** Router mínimo basado en el hash: sin dependencias, y el botón Atrás del navegador funciona. */
export function useLocation(): Location {
  const [location, setLocation] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setLocation(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return location;
}
