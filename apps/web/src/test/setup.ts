import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { clearNotice } from '../components/Snackbar';
import { reloadPrefs } from '../prefs/store';

// Sin `globals`, Testing Library no limpia el DOM solo entre tests.
afterEach(() => cleanup());

// Las preferencias viven fuera de React: sin esto una prueba dejaría el menú contraído o el tema claro para la siguiente.
afterEach(() => {
  if (typeof window === 'undefined') return;
  clearNotice();
  window.localStorage.clear();
  reloadPrefs();
});
