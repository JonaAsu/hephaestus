import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/client';
import { DiffView } from '../../components/DiffView';
import { getLocale, plural, t, tn } from '../../i18n';

const MAX_LISTED = 50;

/**
 * Qué cambió este run en los repositorios de los componentes (lo que recibe el paso siguiente de un pipeline).
 * El diff se muestra como TEXTO: nunca se interpreta como HTML.
 */
export function RunChanges({ runId, className = '', explicarVacio = false, diffAbierto = false }: { runId: string; className?: string; explicarVacio?: boolean; diffAbierto?: boolean }) {
  const changes = useQuery({ queryKey: ['changes', runId], queryFn: () => api.runChanges(runId) });
  const cambios = changes.data?.cambios;
  if (!cambios || cambios.repos.length === 0) {
    if (!explicarVacio || !changes.isSuccess) return null;
    const sinRepo = cambios?.sinRepo ?? [];
    return (
      <p role="note" className="rounded-lg border border-line bg-card px-3 py-2 text-xs text-ink-mute">
        {sinRepo.length > 0
          ? t('No se pudieron medir los cambios: {carpetas} no está en un repositorio git.', { carpetas: sinRepo.join(', ') })
          : cambios?.sinRepo !== undefined
            ? t('Esta ejecución no modificó archivos.')
            : t('Sin cambios registrados: no modificó archivos, o la carpeta todavía no era un repositorio git.')}
      </p>
    );
  }

  const archivos = cambios.repos.flatMap((repo) => repo.archivos.map((a) => ({ ...a, raiz: repo.raiz })));
  const lineas = cambios.repos.reduce((sum, repo) => sum + repo.lineas, 0);
  // Con 'es' a secas, 1234 no lleva el punto de miles que se usa en la región.
  const lineasTexto = lineas.toLocaleString(getLocale() === 'es' ? 'es-AR' : getLocale());
  const varios = cambios.repos.length > 1;

  return (
    <section aria-label={t('Cambios del run')} className={`space-y-2 rounded-lg border border-line bg-card p-3 text-sm ${className}`}>
      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-mute">
        {t('Cambios · {archivos} · {lineas} líneas de diff', { archivos: plural(archivos.length, '{n} archivo', '{n} archivos'), lineas: lineasTexto })}
      </h3>
      <ul className="max-h-32 space-y-0.5 overflow-y-auto font-mono text-xs">
        {archivos.slice(0, MAX_LISTED).map((a) => (
          <li key={`${a.raiz}:${a.ruta}`} className="break-all text-ink-soft">
            <span className="mr-2 text-run">{a.estado}</span>
            {a.ruta}
            {varios && <span className="ml-2 text-ink-mute">({a.raiz})</span>}
          </li>
        ))}
        {archivos.length > MAX_LISTED && <li className="text-ink-mute">{t('… y {n} más', { n: archivos.length - MAX_LISTED })}</li>}
      </ul>
      {changes.data?.diff != null && (
        <details open={diffAbierto}>
          <summary className="cursor-pointer text-xs font-semibold text-run">{changes.data.truncado ? t('Ver diff (recortado)') : t('Ver diff')}</summary>
          <div className="mt-2">
            <DiffView diff={changes.data.diff} />
          </div>
          {changes.data.truncado && cambios.rutaDiff && <p className="mt-1 text-xs text-ink-mute">{tn('El diff completo está en {ruta}', { ruta: <code className="font-mono">{cambios.rutaDiff}</code> })}</p>}
        </details>
      )}
    </section>
  );
}
