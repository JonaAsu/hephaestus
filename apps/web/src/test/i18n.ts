import { afterEach, beforeEach, expect } from 'vitest';
import { missingKeys, resetMissingKeys, setLang } from '../i18n/core';

/**
 * Pone los tests de ese `describe` en inglés: antes de cada uno activa `en` (sin guardarlo) y limpia las claves sin
 * traducción; al terminar vuelve al español. Usalo junto con `expectNoMissingTranslations()`.
 */
export function useEnglish(): void {
  beforeEach(() => {
    setLang('en', { persist: false });
    resetMissingKeys();
  });
  afterEach(() => {
    setLang('es', { persist: false });
    resetMissingKeys();
  });
}

/** Falla si, mientras se dibujó algo en inglés, algún texto no tenía traducción (se habría visto en español). */
export function expectNoMissingTranslations(): void {
  expect(missingKeys(), 'textos sin traducir al inglés').toEqual([]);
}
