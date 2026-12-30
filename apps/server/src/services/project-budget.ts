import { NotFoundError, type Logger, type ProjectBudget, type UnitOfWork } from '@aisd/core';
import { ValidationError } from './errors';

const STORE_KEY = 'interno.presupuestos';
/** Tope de runs que se leen para sumar el mes de un proyecto (a esta escala nunca se alcanza). */
const MAX_RUNS = 100_000;
export const MAX_BUDGET_USD = 100_000;

type Store = Record<string, number>;

/** Primer instante del mes LOCAL de `ms`: el presupuesto se reinicia el día 1 de la persona, no el de UTC. */
export function startOfLocalMonth(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

/**
 * Presupuesto mensual por proyecto, en dólares. Cuenta el costo de TODOS los runs del proyecto que empezaron en el
 * mes en curso: lo facturado por API y también el equivalente de lo hecho con suscripción (es la única medida común
 * del consumo). Al alcanzarlo, las tareas del proyecto esperan en la cola (no se cancela lo que está corriendo).
 * Son pocos números: viven en un ajuste interno, por id de proyecto.
 */
export class ProjectBudgetService {
  private readonly now: () => number;

  constructor(private readonly deps: { uow: UnitOfWork; logger: Logger; now?: () => number }) {
    this.now = deps.now ?? Date.now;
  }

  private async load(): Promise<Store> {
    const raw = await this.deps.uow.repos.settings.get(STORE_KEY);
    if (raw === null) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] > 0));
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'no se pudieron leer los presupuestos de los proyectos');
      return {};
    }
  }

  private async spent(projectId: string, desde: number): Promise<number> {
    const { runs } = await this.deps.uow.repos.runs.listByProject(projectId, { desde, limit: MAX_RUNS, offset: 0 });
    return runs.reduce((sum, run) => sum + (run.costoUsd ?? 0), 0);
  }

  async get(projectId: string): Promise<ProjectBudget> {
    if ((await this.deps.uow.repos.projects.get(projectId)) === null) throw new NotFoundError('proyecto', projectId);
    const desde = startOfLocalMonth(this.now());
    const limiteUsd = (await this.load())[projectId] ?? null;
    const gastadoUsd = await this.spent(projectId, desde);
    return { limiteUsd, gastadoUsd, desde, agotado: limiteUsd !== null && gastadoUsd >= limiteUsd };
  }

  /** `null` quita el tope. */
  async set(projectId: string, limiteUsd: number | null): Promise<ProjectBudget> {
    if ((await this.deps.uow.repos.projects.get(projectId)) === null) throw new NotFoundError('proyecto', projectId);
    if (limiteUsd !== null && (!Number.isFinite(limiteUsd) || limiteUsd <= 0 || limiteUsd > MAX_BUDGET_USD)) {
      throw new ValidationError(`El presupuesto mensual tiene que ser mayor que 0 y de hasta ${MAX_BUDGET_USD} dólares (vacío = sin tope).`);
    }
    const store = await this.load();
    // De paso se descartan los de proyectos que ya no existen.
    const alive = new Set((await this.deps.uow.repos.projects.list()).map((p) => p.id));
    const next = Object.fromEntries(Object.entries(store).filter(([id]) => alive.has(id) && id !== projectId));
    if (limiteUsd !== null) next[projectId] = Math.round(limiteUsd * 100) / 100;
    await this.deps.uow.repos.settings.set(STORE_KEY, JSON.stringify(next));
    return this.get(projectId);
  }

  /** De estos proyectos, los que ya gastaron su tope del mes (los que no tienen tope nunca). */
  async exhausted(projectIds: readonly string[]): Promise<Set<string>> {
    const store = await this.load();
    const out = new Set<string>();
    const desde = startOfLocalMonth(this.now());
    for (const projectId of new Set(projectIds)) {
      const limite = store[projectId];
      if (limite !== undefined && (await this.spent(projectId, desde)) >= limite) out.add(projectId);
    }
    return out;
  }
}
