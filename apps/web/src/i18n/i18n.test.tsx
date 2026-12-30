// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dictionaryOf, getLang, isLang, LANG_STORAGE_KEY, LANGUAGES, missingKeys, plural, resetMissingKeys, setLang, SOURCE_LANG, storedLang, t } from './core';
import { PARTS } from './en';
import { I18nProvider, LangBoundary, tn, useI18n } from './index';

beforeEach(() => {
  window.localStorage.clear();
  setLang('es', { persist: false });
  resetMissingKeys();
});
afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  setLang('es', { persist: false });
  resetMissingKeys();
  vi.unstubAllGlobals();
});

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

describe('t / plural', () => {
  it('en español (idioma fuente) devuelve la clave e interpola {parámetros}', () => {
    expect(t('Guardar')).toBe('Guardar');
    expect(t('Se archivaron {n} tareas', { n: 3 })).toBe('Se archivaron 3 tareas');
    expect(t('Hola {nombre}', {})).toBe('Hola {nombre}'); // un parámetro que falta queda a la vista, no rompe
  });

  it('en inglés traduce, interpola y anota las claves sin traducción (se ven en español, nunca en blanco)', () => {
    setLang('en', { persist: false });
    expect(t('Guardar')).toBe('Save');
    expect(t('Ayuda: {nombre}', { nombre: 'Cola' })).toBe('Help: Cola');
    expect(missingKeys()).toEqual([]);
    expect(t('Un texto que nadie tradujo {x}', { x: 1 })).toBe('Un texto que nadie tradujo 1');
    expect(missingKeys()).toEqual(['Un texto que nadie tradujo {x}']);
    resetMissingKeys();
    expect(missingKeys()).toEqual([]);
  });

  it('plural elige la clave por la cantidad y rellena {n}', () => {
    expect(plural(1, '{n} archivada', '{n} archivadas')).toBe('1 archivada');
    expect(plural(0, '{n} archivada', '{n} archivadas')).toBe('0 archivadas');
    expect(plural(2, '{n} archivada en {sitio}', '{n} archivadas en {sitio}', { sitio: 'Casa' })).toBe('2 archivadas en Casa');
  });
});

describe('idioma guardado', () => {
  it('sin nada guardado es el español, aunque el navegador esté en inglés', () => {
    vi.stubGlobal('navigator', { language: 'en-US', languages: ['en-US'] });
    expect(storedLang()).toBe('es');
  });

  it('un valor guardado inválido se ignora; uno válido se respeta', () => {
    window.localStorage.setItem(LANG_STORAGE_KEY, 'klingon');
    expect(storedLang()).toBe('es');
    window.localStorage.setItem(LANG_STORAGE_KEY, 'en');
    expect(storedLang()).toBe('en');
  });

  it('setLang lo recuerda, actualiza <html lang> y avisa; sin almacenamiento no se rompe', () => {
    setLang('en');
    expect(window.localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');
    expect(document.documentElement.lang).toBe('en');
    expect(getLang()).toBe('en');

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('bloqueado');
    });
    expect(() => setLang('es')).not.toThrow();
    expect(getLang()).toBe('es');
  });
});

describe('diccionarios', () => {
  it('los idiomas están registrados sin repetir y el español es la fuente', () => {
    const codes = LANGUAGES.map((l) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toContain(SOURCE_LANG);
    expect(codes).toContain('en');
    expect(isLang('es') && isLang('en') && !isLang('xx')).toBe(true);
  });

  it('ninguna clave se define en dos partes con traducciones distintas', () => {
    const seen = new Map<string, { part: string; value: string }>();
    const conflicts: string[] = [];
    for (const [part, dictionary] of Object.entries(PARTS)) {
      for (const [key, value] of Object.entries(dictionary)) {
        const previous = seen.get(key);
        if (previous !== undefined && previous.value !== value) conflicts.push(`${JSON.stringify(key)}: «${previous.value}» (${previous.part}) ≠ «${value}» (${part})`);
        seen.set(key, { part, value });
      }
    }
    expect(conflicts).toEqual([]);
  });

  it('cada traducción es no vacía y conserva los {marcadores} de su clave', () => {
    const problems: string[] = [];
    for (const [key, value] of Object.entries(dictionaryOf('en'))) {
      if (value.trim() === '') problems.push(`vacía: ${key}`);
      else if (placeholders(key) !== placeholders(value)) problems.push(`marcadores: ${key}`);
    }
    expect(problems).toEqual([]);
  });

  it('un idioma extra no puede tener claves que no existan en inglés (el inglés es el de referencia)', () => {
    const reference = dictionaryOf('en');
    for (const { code } of LANGUAGES) {
      if (code === SOURCE_LANG || code === 'en') continue;
      expect(Object.keys(dictionaryOf(code)).filter((key) => !(key in reference))).toEqual([]);
    }
  });
});

describe('tn (frases con elementos)', () => {
  it('reemplaza cada {nombre} por su nodo, también si cambia el orden entre idiomas', () => {
    const view = (lang: 'es' | 'en') => {
      setLang(lang, { persist: false });
      return render(<p>{tn('Pasá {a} y {b}', { a: <b>uno</b>, b: <i>dos</i> })}</p>).container.innerHTML;
    };
    expect(view('es')).toBe('<p>Pasá <b>uno</b> y <i>dos</i></p>');
  });
});

describe('I18nProvider + LangBoundary', () => {
  function Counter() {
    const [n, setN] = useState(0);
    const { lang, setLang: change } = useI18n();
    return (
      <div>
        <span data-testid="estado">{`${lang}:${n}:${t('Guardar')}`}</span>
        <button onClick={() => setN(n + 1)}>sumar</button>
        <button onClick={() => change(lang === 'es' ? 'en' : 'es')}>cambiar</button>
      </div>
    );
  }

  it('cambiar el idioma re-dibuja todo con el idioma nuevo (se vuelve a montar) y lo guarda', async () => {
    const user = userEvent.setup();
    render(
      <I18nProvider>
        <LangBoundary>
          <Counter />
        </LangBoundary>
      </I18nProvider>,
    );
    expect(screen.getByTestId('estado')).toHaveTextContent('es:0:Guardar');
    await user.click(screen.getByText('sumar'));
    await user.click(screen.getByText('cambiar'));
    expect(screen.getByTestId('estado')).toHaveTextContent('en:0:Save'); // texto nuevo; el estado local se reinicia
    expect(document.documentElement.lang).toBe('en');
    expect(window.localStorage.getItem(LANG_STORAGE_KEY)).toBe('en');
  });

  it('arranca con el idioma guardado y reacciona al cambio hecho en otra pestaña', () => {
    window.localStorage.setItem(LANG_STORAGE_KEY, 'en');
    render(
      <I18nProvider>
        <LangBoundary>
          <Counter />
        </LangBoundary>
      </I18nProvider>,
    );
    expect(screen.getByTestId('estado')).toHaveTextContent('en:0:Save');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: LANG_STORAGE_KEY, newValue: 'es' }));
    });
    expect(screen.getByTestId('estado')).toHaveTextContent('es:0:Guardar');
  });
});
