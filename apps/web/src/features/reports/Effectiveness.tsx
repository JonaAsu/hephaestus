import { useQuery } from '@tanstack/react-query';
import type { EffectivenessRow } from '@aisd/core';
import { api } from '../../api/client';
import { agentColor } from '../../lib/agent-style';
import { formatCost, formatDuration } from '../../lib/format';
import { t } from '../../i18n';

const th = 'px-3 py-2 text-right text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-mute';
const td = 'whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs text-ink-soft';

/** Porcentaje entero, o «—» si no hay sobre qué calcularlo. */
export const percent = (part: number, total: number): string => (total === 0 ? '—' : `${Math.round((part / total) * 100)} %`);

function Table({ rows, first, label }: { rows: EffectivenessRow[]; first: string; label: string }) {
  return (
    <section aria-label={label} className="overflow-x-auto rounded-xl border border-line bg-panel">
      <table className="w-full min-w-[44rem] border-collapse text-sm">
        <thead>
          <tr className="border-b border-line">
            <th className={`${th} text-left`}>{first}</th>
            <th className={th}>{t('Ejecuciones')}</th>
            <th className={th}>{t('Terminaron bien')}</th>
            <th className={th} title={t('De los pasos que empezó, cuántos quedaron bien con una sola ejecución: sin fallar, sin que una verificación o un revisor los devolviera y sin reintento.')}>{t('A la primera')}</th>
            <th className={th}>{t('Duración media')}</th>
            <th className={th}>{t('Costo medio')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={`${row.clave}|${row.detalle ?? ''}`} className="border-b border-line last:border-0">
              <td className="px-3 py-1.5 font-mono text-xs font-semibold">
                {row.detalle === null ? (
                  row.clave === '' ? t('sin plantilla') : row.clave
                ) : (
                  <>
                    <span style={{ color: agentColor(row.clave) }}>{row.clave}</span>
                    <span className="font-normal text-ink-soft"> · {row.detalle}</span>
                  </>
                )}
              </td>
              <td className={td}>{row.runs}</td>
              <td className={td}>{percent(row.ok, row.runs)}</td>
              <td className={`${td} text-ink`}>{row.pasos === 0 ? '—' : `${percent(row.aLaPrimera, row.pasos)} (${row.aLaPrimera}/${row.pasos})`}</td>
              <td className={td}>{row.duracionMediaMs === null ? '—' : formatDuration(row.duracionMediaMs)}</td>
              <td className={td}>{row.costoMedioUsd === null ? '—' : formatCost(row.costoMedioUsd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Eficacia del rango elegido en Informes: qué agente + modelo y qué plantilla resuelven a la primera. */
export function Effectiveness({ range }: { range: { desde?: number; hasta?: number } }) {
  const report = useQuery({ queryKey: ['eficacia', range.desde ?? null, range.hasta ?? null], queryFn: () => api.effectiveness(range) });
  if (report.isError) return <p role="alert" className="text-sm text-bad">{report.error.message}</p>;
  if (!report.data || report.data.porModelo.length === 0) return null;
  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-bold">{t('Eficacia')}</h3>
        <p className="text-xs text-ink-mute">{t('Qué tan seguido cada agente y cada plantilla resuelven su paso sin que haya que repetirlo. El costo medio incluye el equivalente de las suscripciones.')}</p>
      </div>
      <Table rows={report.data.porModelo} first={t('Agente · modelo')} label={t('Eficacia por agente y modelo')} />
      {report.data.porPlantilla.length > 0 && <Table rows={report.data.porPlantilla} first={t('Plantilla')} label={t('Eficacia por plantilla')} />}
    </div>
  );
}
