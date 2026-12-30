import { region, zoned } from '../../lib/dates';
import type { ProjectHistoryItem } from '@aisd/core';
import { getLocale, t } from '../../i18n';

/**
 * Los proyectos de un dominio de la ejecución más reciente a la más vieja; los que nunca se ejecutaron van al final,
 * por nombre. Así lo que se está trabajando queda arriba sin perder el orden por dominio.
 */
export function sortByActivity<T extends { id: string; nombre: string }>(projects: readonly T[], activity: ReadonlyMap<string, { ultimaAt: number }>): T[] {
  return [...projects].sort((a, b) => {
    const at = activity.get(a.id)?.ultimaAt;
    const bt = activity.get(b.id)?.ultimaAt;
    if (at !== undefined && bt !== undefined && at !== bt) return bt - at;
    if (at !== undefined && bt === undefined) return -1;
    if (at === undefined && bt !== undefined) return 1;
    return a.nombre.localeCompare(b.nombre, getLocale());
  });
}

const dayKey = (ms: number): string => {
  const d = zoned(ms);
  return `${d.year}-${d.month}-${d.day}`;
};

/** Agrupa por día (local), conservando el orden de llegada (más nuevo primero): «Hoy», «Ayer» o la fecha. */
export function groupByDay(items: readonly ProjectHistoryItem[], now: number = Date.now()): Array<{ key: string; label: string; items: ProjectHistoryItem[] }> {
  const today = dayKey(now);
  const yesterday = dayKey(now - 86_400_000);
  const groups: Array<{ key: string; label: string; items: ProjectHistoryItem[] }> = [];
  for (const item of items) {
    const key = dayKey(item.run.startedAt);
    let group = groups.find((g) => g.key === key);
    if (group === undefined) {
      const date = new Date(item.run.startedAt);
      const sameYear = zoned(item.run.startedAt).year === zoned(now).year;
      const label =
        key === today
          ? t('Hoy')
          : key === yesterday
            ? t('Ayer')
            : date.toLocaleDateString(getLocale(), { timeZone: region().timeZone, weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
      group = { key, label, items: [] };
      groups.push(group);
    }
    group.items.push(item);
  }
  return groups;
}

/** Duración legible de un run terminado (null si sigue corriendo). */
export const runDurationMs = (item: ProjectHistoryItem): number | null => (item.run.endedAt === null ? null : item.run.endedAt - item.run.startedAt);
