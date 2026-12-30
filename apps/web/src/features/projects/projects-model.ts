import type { CatalogDomain, CatalogProject, ProjectUsage, ProjectUsageTotals } from '@aisd/core';
import { msg } from '../../i18n';
import { matches } from '../../lib/text';
import { sortByActivity } from './project-history-model';

/** Pestañas del detalle de un proyecto, en orden. El id es el de la URL (`#/proyectos?p=<id>&tab=<id>`). */
export const PROJECT_TABS = [
  { id: 'resumen', titulo: msg('Resumen') },
  { id: 'tareas', titulo: msg('Tareas') },
  { id: 'sesiones', titulo: msg('Sesiones y políticas') },
  { id: 'componentes', titulo: msg('Componentes') },
] as const;

export type ProjectTab = (typeof PROJECT_TABS)[number]['id'];

/** Pestañas que se unificaron: un enlace viejo sigue llevando a su contenido. */
const LEGACY_TABS: Readonly<Record<string, ProjectTab>> = { historial: 'tareas', politicas: 'sesiones', consumo: 'resumen' };

export const resolveTab = (value: string | null): ProjectTab => (value !== null ? LEGACY_TABS[value] : undefined) ?? PROJECT_TABS.find((tab) => tab.id === value)?.id ?? 'resumen';

/** Lo que conviene mirar de un proyecto sin abrirlo: se marca con ⚠ en la lista. */
export function projectWarnings(project: Pick<CatalogProject, 'componentes'>): Array<'sinComponentes' | 'cwdInexistente'> {
  if (project.componentes.length === 0) return ['sinComponentes'];
  return project.componentes.some((c) => !c.cwdExiste) ? ['cwdInexistente'] : [];
}

export interface ListFilter {
  texto: string;
  /** null = todos los dominios. */
  dominioId: string | null;
}

/**
 * Los dominios a mostrar en la lista, cada uno con sus proyectos ordenados por actividad (lo trabajado hace poco
 * arriba). La búsqueda ignora mayúsculas y acentos y mira el nombre del proyecto, su descripción, sus componentes y
 * el dominio; un dominio sin coincidencias desaparece mientras se busca (sin búsqueda, se ve aunque esté vacío).
 */
export function filterCatalog(dominios: readonly CatalogDomain[], filter: ListFilter, activity: ReadonlyMap<string, { ultimaAt: number }>): CatalogDomain[] {
  const searching = filter.texto.trim() !== '';
  return dominios
    .filter((domain) => filter.dominioId === null || domain.id === filter.dominioId)
    .map((domain) => ({
      ...domain,
      proyectos: sortByActivity(
        domain.proyectos.filter((p) => !searching || matches(`${p.nombre} ${p.descripcion ?? ''} ${p.componentes.map((c) => `${c.nombre} ${c.cwd}`).join(' ')} ${domain.nombre}`, filter.texto)),
        activity,
      ),
    }))
    .filter((domain) => !searching || domain.proyectos.length > 0);
}

/** Los proyectos en el orden en que se ven (para ↑/↓ y para elegir el primero cuando no hay ninguno elegido). */
export const visibleOrder = (dominios: readonly CatalogDomain[], collapsed: ReadonlySet<string>): CatalogProject[] =>
  dominios.flatMap((domain) => (collapsed.has(domain.id) ? [] : domain.proyectos));

/** El proyecto `id` y su dominio, si existe. */
export function findProject(dominios: readonly CatalogDomain[], id: string | null): { project: CatalogProject; domain: CatalogDomain } | null {
  if (id === null) return null;
  for (const domain of dominios) {
    const project = domain.proyectos.find((p) => p.id === id);
    if (project !== undefined) return { project, domain };
  }
  return null;
}

/** El consumo de todo el rango: la suma por agente. Un costo queda null si ningún agente lo informó (no es lo mismo que 0). */
export function usageTotals(usage: Pick<ProjectUsage, 'porAgente'>): ProjectUsageTotals {
  const sum = (key: 'costoUsd' | 'equivalenteUsd'): number | null => {
    const informed = usage.porAgente.flatMap((a) => a[key] ?? []);
    return informed.length === 0 ? null : informed.reduce((n, value) => n + value, 0);
  };
  return {
    runs: usage.porAgente.reduce((n, a) => n + a.runs, 0),
    ok: usage.porAgente.reduce((n, a) => n + a.ok, 0),
    costoUsd: sum('costoUsd'),
    equivalenteUsd: sum('equivalenteUsd'),
    tokensIn: usage.porAgente.reduce((n, a) => n + a.tokensIn, 0),
    tokensCache: usage.porAgente.reduce((n, a) => n + a.tokensCache, 0),
    tokensOut: usage.porAgente.reduce((n, a) => n + a.tokensOut, 0),
  };
}
