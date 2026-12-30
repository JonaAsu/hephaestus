import type { Lang } from '../i18n';

/**
 * Banderas dibujadas en SVG (los emoji de bandera no se ven en todos los sistemas). Simplificadas: a 18 px el escudo
 * de España o la cruz de San Patricio no se distinguen.
 */
export function LanguageFlag({ lang, size = 18 }: { lang: Lang; size?: number }) {
  const height = Math.round((size * 2) / 3);
  return (
    <svg width={size} height={height} viewBox="0 0 30 20" aria-hidden="true" className="shrink-0 overflow-hidden rounded-[3px] ring-1 ring-white/15">
      {lang === 'es' ? (
        <>
          <rect width="30" height="20" fill="#c60b1e" />
          <rect y="5" width="30" height="10" fill="#ffc400" />
        </>
      ) : (
        <>
          <rect width="30" height="20" fill="#012169" />
          <path d="M0 0l30 20M30 0L0 20" stroke="#fff" strokeWidth="4" />
          <path d="M0 0l30 20M30 0L0 20" stroke="#c8102e" strokeWidth="1.6" />
          <path d="M15 0v20M0 10h30" stroke="#fff" strokeWidth="6" />
          <path d="M15 0v20M0 10h30" stroke="#c8102e" strokeWidth="3.4" />
        </>
      )}
    </svg>
  );
}
