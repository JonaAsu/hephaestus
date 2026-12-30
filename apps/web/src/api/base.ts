/**
 * Dirección de algo del servidor (`/api/...`, `/favicon.svg`) según dónde esté publicada la app: en la raíz queda igual
 * y bajo un prefijo (`/tablero/`) se lo antepone. La app navega con `#`, así que su carpeta es siempre la de la página.
 */
export function appPath(path: string, location: Pick<Location, 'pathname'> = window.location): string {
  return `${location.pathname.replace(/\/[^/]*$/, '')}${path}`;
}
