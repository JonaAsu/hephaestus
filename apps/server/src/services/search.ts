import type { SearchResults, UnitOfWork } from '@aisd/core';
import { ValidationError } from './errors';

export const SEARCH_MIN_CHARS = 2;
export const SEARCH_MAX_CHARS = 100;
const MAX_TASKS = 12;
const MAX_ARCHIVED = 6;
const MAX_PROJECTS = 8;
const MAX_RUNS = 10;
/** Cuántos runs se le piden a cada proyecto antes de quedarse con los más nuevos de todos. */
const RUNS_PER_PROJECT = 5;
const SNIPPET_CHARS = 160;

/** Sin acentos ni mayúsculas: «pérdida» encuentra «PERDIDA». */
export const fold = (text: string): string => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Un trozo del texto alrededor de la primera coincidencia (o su comienzo), en una línea. */
export function snippet(text: string | null, query: string): string | null {
  if (text === null || text.trim() === '') return null;
  const flat = text.replace(/\s+/g, ' ').trim();
  const at = fold(flat).indexOf(fold(query));
  const start = at <= 40 ? 0 : at - 40;
  const piece = flat.slice(start, start + SNIPPET_CHARS);
  return `${start > 0 ? '…' : ''}${piece}${start + SNIPPET_CHARS < flat.length ? '…' : ''}`;
}

/**
 * Búsqueda global, de solo lectura: tareas del tablero, tareas archivadas, proyectos (y sus componentes) y
 * ejecuciones (prompt, respuesta y error). Pocos resultados por grupo: es para ENCONTRAR algo y saltar a su pantalla,
 * no un listado. Los textos de los runs ya están redactados en la base.
 */
export class SearchService {
  constructor(private readonly deps: { uow: UnitOfWork }) {}

  async search(raw: string): Promise<SearchResults> {
    const q = raw.trim();
    if (q.length < SEARCH_MIN_CHARS) throw new ValidationError(`Escribí al menos ${SEARCH_MIN_CHARS} caracteres para buscar.`);
    if (q.length > SEARCH_MAX_CHARS) throw new ValidationError(`La búsqueda no puede superar ${SEARCH_MAX_CHARS} caracteres.`);
    const { repos } = this.deps.uow;
    const needle = fold(q);
    const has = (...texts: Array<string | null | undefined>): boolean => texts.some((text) => text != null && fold(text).includes(needle));

    const [tasks, projects, domains, archived] = await Promise.all([repos.tasks.list(), repos.projects.list(), repos.domains.list(), repos.tasks.listArchived({ texto: q, limit: MAX_ARCHIVED, offset: 0 })]);
    const projectName = new Map(projects.map((p) => [p.id, p.nombre]));
    const domainName = new Map(domains.map((d) => [d.id, d.nombre]));
    const task = (t: (typeof tasks)[number]): SearchResults['tareas'][number] => ({
      id: t.id,
      titulo: t.titulo,
      estado: t.estado,
      projectId: t.projectId,
      proyecto: projectName.get(t.projectId) ?? '?',
      extracto: has(t.titulo) ? null : snippet([t.descripcion, t.promptMejorado, t.criterios].find((text) => has(text)) ?? null, q),
    });

    const tareas = tasks
      .filter((t) => has(t.titulo, t.descripcion, t.promptMejorado, t.criterios))
      .sort((a, b) => Number(has(b.titulo)) - Number(has(a.titulo)) || b.updatedAt - a.updatedAt)
      .slice(0, MAX_TASKS)
      .map(task);

    const proyectos: SearchResults['proyectos'] = [];
    for (const project of projects) {
      const components = await repos.components.listByProject(project.id);
      const componente = components.find((c) => has(c.nombre, c.cwd));
      if (!has(project.nombre, project.descripcion) && componente === undefined) continue;
      proyectos.push({ id: project.id, nombre: project.nombre, dominio: domainName.get(project.domainId) ?? null, componente: has(project.nombre) ? null : (componente?.nombre ?? null) });
      if (proyectos.length >= MAX_PROJECTS) break;
    }

    const found = (await Promise.all(projects.map((p) => repos.runs.listByProject(p.id, { texto: q, limit: RUNS_PER_PROJECT, offset: 0 }).then((page) => page.runs.map((run) => ({ run, projectId: p.id })))))).flat();
    const taskTitle = new Map(tasks.map((t) => [t.id, t.titulo]));
    const ejecuciones = found
      .sort((a, b) => b.run.startedAt - a.run.startedAt)
      .slice(0, MAX_RUNS)
      .map(({ run, projectId }) => ({
        id: run.id,
        taskId: run.taskId,
        tarea: taskTitle.get(run.taskId) ?? null,
        projectId,
        proyecto: projectName.get(projectId) ?? '?',
        agentId: run.agentId,
        estado: run.estado,
        startedAt: run.startedAt,
        extracto: snippet([run.resumen, run.error, run.prompt].find((text) => has(text)) ?? null, q),
      }));

    return { q, tareas, archivadas: archived.tasks.map(task), proyectos, ejecuciones };
  }
}
