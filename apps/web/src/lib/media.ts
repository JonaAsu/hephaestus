import { useEffect, useState } from 'react';

/** `matchMedia` puede no existir (tests en jsdom, entornos viejos): sin él, ninguna consulta coincide. */
function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

/** Si la consulta de medios coincide ahora, y se actualiza cuando cambia (girar el celular, achicar la ventana). */
export function useMediaQuery(query: string): boolean {
  const [value, setValue] = useState(() => matches(query));
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const list = window.matchMedia(query);
    const onChange = () => setValue(list.matches);
    onChange();
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return value;
}

/** Mismo corte que el `sm` de Tailwind: por debajo, el diseño del celular. */
export const MOBILE_QUERY = '(max-width: 639px)';
export const useIsMobile = (): boolean => useMediaQuery(MOBILE_QUERY);

/** Puntero principal impreciso (el dedo): ahí el arrastre de HTML5 compite con el scroll y no se ofrece. */
export const COARSE_QUERY = '(pointer: coarse)';
export const useCoarsePointer = (): boolean => useMediaQuery(COARSE_QUERY);
export const isCoarsePointer = (): boolean => matches(COARSE_QUERY);
