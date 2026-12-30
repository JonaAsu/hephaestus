import { useCallback, useState } from 'react';

function read(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'true';
  } catch {
    return false; // ventana privada o datos del sitio bloqueados: la app sigue andando sin recordar
  }
}

/** Si un panel lateral está plegado; se recuerda por navegador. Arranca abierto. */
export function usePanelCollapsed(key: string): [boolean, () => void] {
  const [collapsed, setCollapsed] = useState(() => read(key));
  const toggle = useCallback(() => {
    setCollapsed((current) => {
      try {
        window.localStorage.setItem(key, String(!current));
      } catch {
        // sin almacenamiento: queda solo para esta sesión de la página
      }
      return !current;
    });
  }, [key]);
  return [collapsed, toggle];
}
