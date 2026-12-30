import type { DbEntorno } from '@aisd/core';
import { msg, t } from '../../i18n';

export const ENTORNO_LABEL: Record<DbEntorno, string> = { produccion: msg('Producción'), testing: msg('Testing'), desarrollo: msg('Desarrollo'), otro: msg('Otro') };
const ENTORNO_STYLE: Record<DbEntorno, string> = { produccion: 'border-bad/50 text-bad', testing: 'border-amber/50 text-amber-soft', desarrollo: 'border-ok/50 text-ok', otro: 'border-line-strong text-ink-mute' };

export function EntornoBadge({ entorno, sugerido = false }: { entorno: DbEntorno | null; sugerido?: boolean }) {
  if (entorno === null) return <span className="rounded-full border border-line-strong px-2 py-px text-[0.65625rem] text-ink-mute">{t('sin clasificar')}</span>;
  return (
    <span className={`rounded-full border px-2 py-px text-[0.65625rem] font-semibold ${ENTORNO_STYLE[entorno]}`} title={sugerido ? t('Sugerido por APP_ENV: no da MCP hasta que el host esté en la tabla') : undefined}>
      {t(ENTORNO_LABEL[entorno])}
      {sugerido ? ' ?' : ''}
    </span>
  );
}
