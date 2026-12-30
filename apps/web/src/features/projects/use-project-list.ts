import { useMemo, useState } from 'react';
import type { CatalogDomain, ProjectActivity } from '@aisd/core';
import { filterCatalog, findProject, visibleOrder, type ListFilter } from './projects-model';

/**
 * El estado de la barra lateral de proyectos (buscador, filtro por dominio y dominios plegados), para
 * que toda pantalla que la use muestre la misma lista, con el mismo orden y el mismo comportamiento.
 */
export function useProjectList(dominios: readonly CatalogDomain[], activity: ReadonlyMap<string, ProjectActivity>, seleccion: string | null) {
  const [filter, setFilter] = useState<ListFilter>({ texto: '', dominioId: null });
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const shown = useMemo(() => filterCatalog(dominios, filter, activity), [dominios, filter, activity]);
  // Sin un proyecto en la URL se muestra el primero de la lista (sin tocar la URL: Atrás sigue funcionando bien).
  const selected = findProject(dominios, seleccion) ?? findProject(dominios, visibleOrder(shown, collapsed)[0]?.id ?? null);
  const toggleDomain = (id: string): void =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return { filter, setFilter, collapsed, toggleDomain, shown, selected };
}
