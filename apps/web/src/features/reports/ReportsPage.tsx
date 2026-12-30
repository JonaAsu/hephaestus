import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { CostReport, UsageTotals } from '@aisd/core';
import { api } from '../../api/client';
import { agentColor } from '../../lib/agent-style';
import { formatRelative } from '../../lib/format';
import { plural, t } from '../../i18n';
import { Effectiveness } from './Effectiveness';
import { cacheLabel, costLabel, equivalentLabel, PRESETS, PRESET_LABEL, queryString, rangeFor, runsSinValor, timeLabel, tokensLabel, type Preset } from './reports-model';

const th = 'px-3 py-2 text-right text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-mute';
const td = 'whitespace-nowrap px-3 py-1.5 text-right font-mono text-xs text-ink-soft';

function Cells({ totals: u }: { totals: UsageTotals }) {
  return (
    <>
      <td className={td}>{u.runs}</td>
      <td className={td}>{u.ok}</td>
      <td className={`${td} text-ink`}>{tokensLabel(u)}</td>
      <td className={td}>{cacheLabel(u)}</td>
      <td className={td}>{timeLabel(u)}</td>
      <td className={`${td} text-ink`}>{costLabel(u)}</td>
      <td className={td}>{equivalentLabel(u)}</td>
      <td className={`${td} ${u.denegaciones > 0 ? 'text-amber-soft' : ''}`}>{u.denegaciones}</td>
    </>
  );
}

function Head({ first }: { first: string }) {
  return (
    <thead>
      <tr className="border-b border-line">
        <th className="px-3 py-2 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-mute">{first}</th>
        <th className={th}>{t('Runs')}</th>
        <th className={th}>{t('OK')}</th>
        <th className={th} title={t('Entrada nueva → salida (sin lo leído de la caché)')}>{t('Tokens')}</th>
        <th className={th}>{t('Caché')}</th>
        <th className={th}>{t('Tiempo')}</th>
        <th className={th} title={t('Pagado por uso de una API')}>{t('Costo API')}</th>
        <th className={th} title={t('Lo que habrían costado por API los runs hechos con una suscripción')}>{t('Equiv. suscripción')}</th>
        <th className={th}>{t('Denegados')}</th>
      </tr>
    </thead>
  );
}

/** Consumo por dominio, proyecto y agente en un rango de fechas, y exportación de los runs. */
export function ReportsPage() {
  const [preset, setPreset] = useState<Preset>('30d');
  // El rango se fija al elegir el preset (no en cada render): si no, la consulta cambiaría de clave cada milisegundo.
  const [range, setRange] = useState(() => rangeFor('30d', Date.now()));
  const choose = (next: Preset): void => {
    setPreset(next);
    setRange(rangeFor(next, Date.now()));
  };
  const report = useQuery({ queryKey: ['costs', range.desde ?? null, range.hasta ?? null], queryFn: () => api.costs(range) });
  const data = report.data;

  return (
    <div className="h-full overflow-y-auto p-3 sm:p-5">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="mr-auto text-lg font-bold max-md:sr-only">{t('Informes')}</h1>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Rango de fechas')}>
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                aria-pressed={preset === p}
                onClick={() => choose(p)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${preset === p ? 'border-amber bg-amber/10 text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-overlay'}`}
              >
                {t(PRESET_LABEL[p])}
              </button>
            ))}
          </div>
          {/* Descarga directa: el servidor responde con content-disposition: attachment. */}
          <a className="rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-overlay" href={api.exportRunsUrl(queryString(range, { formato: 'csv' }))} download>
            {t('Exportar CSV')}
          </a>
          <a className="rounded-lg border border-line-strong px-3 py-1.5 text-xs font-semibold text-ink-soft hover:bg-overlay" href={api.exportRunsUrl(queryString(range, { formato: 'json' }))} download>
            {t('Exportar JSON')}
          </a>
        </div>

        {report.isError && <p role="alert" className="text-sm text-bad">{t('No se pudo cargar el informe.')}</p>}
        {report.isLoading && <p className="text-sm text-ink-mute">{t('Calculando…')}</p>}

        {data && data.total.runs === 0 && <p className="rounded-xl border border-line bg-panel p-6 text-sm text-ink-soft">{t('No hubo ejecuciones en este rango.')}</p>}

        {data && data.total.runs > 0 && (
          <>
            <dl className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-5" aria-label={t('Totales')}>
              {[
                [t('Ejecuciones'), `${data.total.runs}`, t('{ok} ok · {fallidos} sin éxito', { ok: data.total.ok, fallidos: data.total.fallidos })],
                [t('Tokens'), tokensLabel(data.total), t('entrada nueva → salida · {cache} de caché', { cache: cacheLabel(data.total) })],
                [t('Tiempo'), timeLabel(data.total), plural(data.total.denegaciones, '{n} permiso denegado', '{n} permisos denegados')],
                [t('Costo API'), costLabel(data.total), plural(data.total.runsConCosto, '{n} run pagado por uso', '{n} runs pagados por uso')],
                [
                  t('Equivalente de suscripciones'),
                  equivalentLabel(data.total),
                  runsSinValor(data.total) > 0
                    ? t('{n} runs sin valor en USD', { n: runsSinValor(data.total) })
                    : t('no se cobra aparte'),
                ],
              ].map(([label, value, hint]) => (
                <div key={label} className="rounded-xl border border-line bg-panel p-4">
                  <dt className="text-xs font-semibold text-ink-mute">{label}</dt>
                  <dd className="mt-1 text-xl font-bold">{value}</dd>
                  <p className="mt-1 text-[0.6875rem] text-ink-mute">{hint}</p>
                </div>
              ))}
            </dl>

            <section aria-label={t('Por dominio y proyecto')} className="overflow-x-auto rounded-xl border border-line bg-panel">
              <table className="w-full min-w-[52rem] border-collapse text-sm">
                <Head first={t('Dominio · proyecto · agente')} />
                <tbody>
                  {data.dominios.map((domain) => (
                    <DomainRows key={domain.domainId ?? 'sin-dominio'} domain={domain} />
                  ))}
                </tbody>
              </table>
            </section>

            <section aria-label={t('Por agente')} className="overflow-x-auto rounded-xl border border-line bg-panel">
              <table className="w-full min-w-[52rem] border-collapse text-sm">
                <Head first={t('Agente')} />
                <tbody>
                  {data.agentes.map((agent) => (
                    <tr key={agent.agentId} className="border-b border-line last:border-0">
                      <td className="px-3 py-1.5 font-mono text-xs font-semibold" style={{ color: agentColor(agent.agentId) }}>{agent.agentId}</td>
                      <Cells totals={agent} />
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <Effectiveness range={range} />

            <div className="space-y-2 text-xs text-ink-mute">
              <p>
                {t('Los tokens son la medida que sirve para comparar agentes: la entrada nueva y la salida son lo que consume la cuota de una suscripción. «Costo API» es lo pagado por uso con una clave; «Equiv. suscripción», lo que habría costado por API lo hecho con Claude o ChatGPT por suscripción: no se cobra aparte. Un «—» significa que no se sabe, no que costó cero. Los runs en curso cuentan como ejecuciones pero todavía no suman tiempo.')}
              </p>
              <OpenAiPricesNote />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function DomainRows({ domain }: { domain: CostReport['dominios'][number] }) {
  return (
    <>
      <tr className="border-b border-line bg-card">
        <td className="px-3 py-2 text-sm font-bold">
          <span className="mr-2 inline-block size-2 rounded-full align-middle" style={{ backgroundColor: domain.color ?? 'var(--color-ink-mute)' }} aria-hidden="true" />
          {domain.nombre}
        </td>
        <Cells totals={domain.total} />
      </tr>
      {domain.proyectos.map((project) => (
        <ProjectRows key={project.projectId} project={project} />
      ))}
    </>
  );
}

function ProjectRows({ project }: { project: CostReport['dominios'][number]['proyectos'][number] }) {
  return (
    <>
      <tr className="border-b border-line">
        <td className="py-1.5 pl-8 pr-3 text-sm">{project.nombre}</td>
        <Cells totals={project.total} />
      </tr>
      {project.agentes.length > 1 &&
        project.agentes.map((agent) => (
          <tr key={agent.agentId} className="border-b border-line/50 last:border-0">
            <td className="py-1 pl-14 pr-3 font-mono text-[0.6875rem]" style={{ color: agentColor(agent.agentId) }}>{agent.agentId}</td>
            <Cells totals={agent} />
          </tr>
        ))}
    </>
  );
}

/** De cuándo son los precios con que se calcula el valor de los runs de Codex, y un botón para actualizarlos ya. */
function OpenAiPricesNote() {
  const client = useQueryClient();
  const status = useQuery({ queryKey: ['precios-openai'], queryFn: api.openAiPrices });
  const refresh = useMutation({
    mutationFn: api.refreshOpenAiPrices,
    onSuccess: (next) => {
      client.setQueryData(['precios-openai'], next);
      // Con precios nuevos, los runs de Codex que habían quedado sin valor pueden tenerlo.
      void client.invalidateQueries({ queryKey: ['costs'] });
    },
  });
  const s = status.data;
  if (s === undefined) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1" aria-label={t('Precios de OpenAI')}>
      <span>
        {s.actualizadoAt === null
          ? t('Codex se valúa con los precios de OpenAI incluidos en esta versión ({n} modelos).', { n: s.modelos })
          : t('Codex se valúa con la lista pública de precios de OpenAI, actualizada {cuando} ({n} modelos).', { cuando: formatRelative(s.actualizadoAt), n: s.modelos })}
        {!s.automatica && ` ${t('La consulta diaria está apagada (Configuración → Costos).')}`}
      </span>
      {s.error !== null && <span role="alert" className="text-bad">{t('La última consulta falló: {error}', { error: s.error })}</span>}
      <button
        type="button"
        className="rounded-lg border border-line-strong px-2 py-0.5 font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50"
        onClick={() => refresh.mutate()}
        disabled={refresh.isPending}
      >
        {refresh.isPending ? t('Actualizando…') : t('Actualizar precios')}
      </button>
    </p>
  );
}
