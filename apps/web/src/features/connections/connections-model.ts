import type { ComponentConnection, ConnectionsView, DbEntorno } from '@aisd/core';
import type { ProjectSummary } from '../../api/client';
import { domainsOf, type DomainInfo } from '../../lib/domains';
import { matches } from '../../lib/text';

export type ConnectionEstado = 'todos' | 'con-mcp' | 'sin-mcp' | 'con-avisos';

export interface ConnectionFilter {
  texto: string;
  /** null = cualquier dominio. */
  dominio: string | null;
  /** null = cualquier entorno. */
  entorno: DbEntorno | null;
  estado: ConnectionEstado;
  /** Incluir los proyectos que no declaran ninguna base. */
  sinBase: boolean;
}

export const NO_CONNECTION_FILTER: ConnectionFilter = { texto: '', dominio: null, entorno: null, estado: 'todos', sinBase: false };

/** Lo que la lista muestra y filtra de un proyecto. */
export interface ProjectRowData {
  id: string;
  nombre: string;
  items: ComponentConnection[];
  bases: string[];
  entornos: DbEntorno[];
  consultas: number;
  completos: number;
  tieneMcp: boolean;
  avisos: number;
}

export interface ConnectionGroup {
  /** null = proyectos sin dominio. */
  dominio: DomainInfo | null;
  proyectos: ProjectRowData[];
}

export function projectRows(view: ConnectionsView): ProjectRowData[] {
  const grupos = new Map<string, { id: string; nombre: string; items: ComponentConnection[] }>();
  for (const conexion of view.conexiones) {
    const grupo = grupos.get(conexion.projectId) ?? { id: conexion.projectId, nombre: conexion.proyecto, items: [] };
    grupo.items.push(conexion);
    grupos.set(conexion.projectId, grupo);
  }
  return [...grupos.values()].map((grupo) => {
    const consultas = view.adicionales.filter((a) => a.projectId === grupo.id).length;
    const completos = view.servidoresCompletos.filter((a) => a.projectId === grupo.id).length;
    return {
      ...grupo,
      bases: [...new Set(grupo.items.flatMap((c) => c.guardada?.base ?? c.detectada?.base ?? []))],
      entornos: [...new Set(grupo.items.flatMap((c) => c.entorno ?? []))],
      consultas,
      completos,
      tieneMcp: grupo.items.some((c) => c.mcp !== null && c.guardada !== null) || consultas > 0 || completos > 0,
      avisos: grupo.items.reduce((total, c) => total + c.avisos.length + (c.difiere ? 1 : 0), 0),
    };
  });
}

/** Aplica los filtros y agrupa por dominio, en el orden en que se definieron; los proyectos sin dominio van al final. */
export function filterAndGroup(rows: readonly ProjectRowData[], filter: ConnectionFilter, projects: readonly ProjectSummary[]): ConnectionGroup[] {
  const dominioDe = (id: string) => projects.find((p) => p.id === id)?.dominio?.nombre ?? null;
  const visibles = rows.filter((row) => {
    if (!filter.sinBase && row.bases.length === 0 && row.consultas === 0 && row.completos === 0) return false;
    if (filter.dominio !== null && dominioDe(row.id) !== filter.dominio) return false;
    if (filter.entorno !== null && !row.entornos.includes(filter.entorno)) return false;
    if (filter.estado === 'con-mcp' && !row.tieneMcp) return false;
    if (filter.estado === 'sin-mcp' && row.tieneMcp) return false;
    if (filter.estado === 'con-avisos' && row.avisos === 0) return false;
    if (filter.texto.trim() === '') return true;
    const hosts = row.items.flatMap((c) => [c.guardada?.host ?? '', c.detectada?.host ?? '', c.componente]);
    return matches([row.nombre, ...row.bases, ...hosts].join(' '), filter.texto);
  });
  const grupos: ConnectionGroup[] = domainsOf(projects).map((dominio) => ({ dominio, proyectos: visibles.filter((row) => dominioDe(row.id) === dominio.nombre) }));
  grupos.push({ dominio: null, proyectos: visibles.filter((row) => dominioDe(row.id) === null) });
  return grupos.filter((grupo) => grupo.proyectos.length > 0);
}
