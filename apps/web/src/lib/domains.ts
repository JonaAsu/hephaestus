import type { ProjectSummary } from '../api/client';

export interface DomainInfo {
  nombre: string;
  color: string;
  orden: number;
}

/** Dominios distintos presentes en los proyectos, en el orden en que se definieron (no el alfabético). */
export function domainsOf(projects: readonly ProjectSummary[]): DomainInfo[] {
  const seen = new Map<string, DomainInfo>();
  for (const project of projects) {
    if (project.dominio && !seen.has(project.dominio.nombre)) {
      seen.set(project.dominio.nombre, { nombre: project.dominio.nombre, color: project.dominio.color, orden: project.dominio.orden });
    }
  }
  return [...seen.values()].sort((a, b) => a.orden - b.orden || a.nombre.localeCompare(b.nombre));
}
