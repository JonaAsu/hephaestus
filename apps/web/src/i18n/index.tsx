import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { getLang, isLang, LANG_STORAGE_KEY, LANGUAGES, plural, setLang as applyLang, storedLang, subscribeLang, t, type Lang } from './core';

export { getLang, getLocale, LANGUAGES, msg, plural, t, type Lang } from './core';

interface I18nValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  languages: typeof LANGUAGES;
}

const I18nContext = createContext<I18nValue | null>(null);

/**
 * Tiene el idioma de la interfaz. Hay un solo idioma activo para todo el módulo (`t` lo lee), así que al cambiarlo
 * `<LangBoundary>` vuelve a montar lo de adentro: ningún texto queda en el idioma anterior, sin importar quién lo dibuje.
 */
export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(() => {
    const initial = storedLang();
    applyLang(initial, { persist: false });
    return initial;
  });

  useEffect(() => subscribeLang(() => setLangState(getLang())), []);

  // Otra pestaña del navegador cambió el idioma.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === LANG_STORAGE_KEY && isLang(event.newValue)) applyLang(event.newValue, { persist: false });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setLang = useCallback((next: Lang) => applyLang(next), []);
  const value = useMemo<I18nValue>(() => ({ lang, setLang, languages: LANGUAGES }), [lang, setLang]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/** Sin proveedor (tests de un componente suelto) se usa el idioma activo del módulo, sin reaccionar a cambios. */
export function useI18n(): I18nValue {
  return useContext(I18nContext) ?? { lang: getLang(), setLang: applyLang, languages: LANGUAGES };
}

/** Vuelve a montar su contenido cuando cambia el idioma (lo que dibujan los hijos se calcula con el idioma nuevo). */
export function LangBoundary({ children }: { children: ReactNode }) {
  const { lang } = useI18n();
  return <Fragment key={lang}>{children}</Fragment>;
}

/** Atajo para los componentes que prefieren el hook: devuelve `t` y `plural` (la identidad cambia con el idioma). */
export function useT() {
  const { lang } = useI18n();
  return useMemo(() => ({ t, plural, lang }), [lang]);
}

/**
 * Como `t()` pero con ELEMENTOS dentro de la frase: `tn('Escribí {codigo} y guardá', { codigo: <code>x</code> })`.
 * Cada `{nombre}` de la traducción se reemplaza por el nodo de ese nombre, así el orden de las palabras puede cambiar
 * entre idiomas sin partir la frase en pedazos. Lo que no esté en `nodes` se rellena como en `t()` con `params`.
 */
export function tn(key: string, nodes: Readonly<Record<string, ReactNode>>, params?: Readonly<Record<string, string | number>>): ReactNode[] {
  const text = t(key, params);
  return text.split(/(\{\w+\})/g).map((part, index) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <Fragment key={index}>{name !== undefined && name in nodes ? nodes[name] : part}</Fragment>;
  });
}
