import { useCallback, useState } from 'react';

/** Dónde se recuerda la vista del tablero (por navegador: sobrevive a recargas y a cambiar de módulo). */
export const VIEW_STORAGE_KEY = 'aisd.tablero.vista';

export type BoardView = 'tablero' | 'lista';

const isView = (value: unknown): value is BoardView => value === 'tablero' || value === 'lista';

/** Lo guardado; sin nada (o con el almacenamiento bloqueado), el kanban. */
export function readView(): BoardView {
  try {
    const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(VIEW_STORAGE_KEY);
    return isView(saved) ? saved : 'tablero';
  } catch {
    return 'tablero'; // ventana privada o datos del sitio bloqueados: se usa la vista por defecto
  }
}

export function writeView(view: BoardView): void {
  try {
    window.localStorage.setItem(VIEW_STORAGE_KEY, view);
  } catch {
    // sin almacenamiento: queda solo para esta sesión de la página
  }
}

export function useBoardView(): [BoardView, (view: BoardView) => void] {
  const [view, setView] = useState(readView);
  const change = useCallback((next: BoardView) => {
    writeView(next);
    setView(next);
  }, []);
  return [view, change];
}
