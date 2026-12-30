import type { CostReport, DateRange, EffectivenessReport, Run, RunUsageRow, UnitOfWork, UsageTotals } from '@aisd/core';
import { effectiveness } from './effectiveness';
import { ValidationError } from './errors';

export const EMPTY_TOTALS: UsageTotals = {
  runs: 0,
  ok: 0,
  fallidos: 0,
  costoUsd: 0,
  runsConCosto: 0,
  equivalenteUsd: 0,
  runsConEquivalente: 0,
  tokensIn: 0,
  tokensCache: 0,
  tokensOut: 0,
  tiempoMs: 0,
  denegaciones: 0,
};

const sum = (a: UsageTotals, b: UsageTotals): UsageTotals => ({
  runs: a.runs + b.runs,
  ok: a.ok + b.ok,
  fallidos: a.fallidos + b.fallidos,
  costoUsd: a.costoUsd + b.costoUsd,
  runsConCosto: a.runsConCosto + b.runsConCosto,
  equivalenteUsd: a.equivalenteUsd + b.equivalenteUsd,
  runsConEquivalente: a.runsConEquivalente + b.runsConEquivalente,
  tokensIn: a.tokensIn + b.tokensIn,
  tokensCache: a.tokensCache + b.tokensCache,
  tokensOut: a.tokensOut + b.tokensOut,
  tiempoMs: a.tiempoMs + b.tiempoMs,
  denegaciones: a.denegaciones + b.denegaciones,
});

const totalsOf = (row: RunUsageRow): UsageTotals => ({
  runs: row.runs,
  ok: row.ok,
  fallidos: row.fallidos,
  costoUsd: row.costoUsd,
  runsConCosto: row.runsConCosto,
  equivalenteUsd: row.equivalenteUsd,
  runsConEquivalente: row.runsConEquivalente,
  tokensIn: row.tokensIn,
  tokensCache: row.tokensCache,
  tokensOut: row.tokensOut,
  tiempoMs: row.tiempoMs,
  denegaciones: row.denegaciones,
});

/** Suma de filas de consumo (p. ej. las de un agente en todos sus proyectos). */
export const sumUsage = (rows: readonly RunUsageRow[]): UsageTotals => rows.reduce<UsageTotals>((acc, row) => sum(acc, totalsOf(row)), EMPTY_TOTALS);

/** Valor en precio de API: lo pagado más el equivalente de las suscripciones (para ordenar por consumo). */
const valorUsd = (t: UsageTotals): number => t.costoUsd + t.equivalenteUsd;

/** Lo que más consumió primero; a igual valor, lo que más corrió; a igual todo, por nombre (orden estable). */
function byUsage<T extends { total: UsageTotals; nombre: string }>(a: T, b: T): number {
  return valorUsd(b.total) - valorUsd(a.total) || b.total.runs - a.total.runs || a.nombre.localeCompare(b.nombre);
}

const byAgentUsage = (a: { agentId: string } & UsageTotals, b: { agentId: string } & UsageTotals): number =>
  valorUsd(b) - valorUsd(a) || b.runs - a.runs || a.agentId.localeCompare(b.agentId);

export type ExportFormat = 'csv' | 'json';

export interface ExportedRun {
  id: string;
  inicio: string;
  fin: string | null;
  dominio: string | null;
  proyecto: string | null;
  tarea: string | null;
  rol: string | null;
  agente: string;
  modelo: string;
  esfuerzo: string | null;
  estado: string;
  duracionSeg: number | null;
  costoUsd: number | null;
  /** `suscripcion`: el costo es el equivalente en precio de API, no lo pagado. */
  facturacion: string | null;
  tokensIn: number | null;
  tokensCache: number | null;
  tokensOut: number | null;
  denegaciones: number;
  sesion: string | null;
  cwd: string;
  resumen: string | null;
  error: string | null;
}

const CSV_COLUMNS: ReadonlyArray<keyof ExportedRun> = [
  'id', 'inicio', 'fin', 'dominio', 'proyecto', 'tarea', 'rol', 'agente', 'modelo', 'esfuerzo', 'estado',
  'duracionSeg', 'costoUsd', 'facturacion', 'tokensIn', 'tokensCache', 'tokensOut', 'denegaciones', 'sesion', 'cwd', 'resumen', 'error',
];
/** Los textos largos se acotan en el CSV (una hoja de cálculo no es el lugar para leer un informe de 50 KB). */
const CSV_TEXT_LIMIT = 2_000;

/**
 * Una celda de CSV. Un valor que empieza con `=`, `+`, `-`, `@`, tabulación o retorno lo interpretaría una hoja de
 * cálculo como FÓRMULA (inyección de fórmulas): lo que escribió un agente o el título de una tarea podría ejecutarse
 * al abrir el archivo. Se antepone un apóstrofo, que Excel y Sheets muestran como texto.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (text.length > CSV_TEXT_LIMIT) text = `${text.slice(0, CSV_TEXT_LIMIT)}…`;
  if (/^[=+\-@\t\r]/.test(text) && typeof value === 'string') text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Marca de orden de bytes UTF-8: hace que Excel abra el archivo con los acentos bien. */
const BOM = String.fromCharCode(0xfeff);

export function toCsv(rows: readonly ExportedRun[]): string {
  const lines = [CSV_COLUMNS.join(','), ...rows.map((row) => CSV_COLUMNS.map((c) => csvCell(row[c])).join(','))];
  // BOM para que Excel abra el archivo como UTF-8 (acentos); fin de línea CRLF por RFC 4180.
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

/** Informes de consumo y exportación de runs. Solo lectura. */
export class ReportService {
  constructor(private readonly deps: { uow: UnitOfWork }) {}

  /** Eficacia por agente + modelo y por plantilla (ver `effectiveness`). */
  async effectiveness(range: DateRange): Promise<EffectivenessReport> {
    this.assertRange(range);
    const { repos } = this.deps.uow;
    const runs = await repos.runs.listBetween(range);
    const steps = await repos.steps.listByTasks([...new Set(runs.map((r) => r.taskId))]);
    return { desde: range.desde ?? null, hasta: range.hasta ?? null, ...effectiveness(runs, steps) };
  }

  async costs(range: DateRange): Promise<CostReport> {
    this.assertRange(range);
    const { repos } = this.deps.uow;
    const [rows, projects, domains] = await Promise.all([repos.runs.usageSummary(range), repos.projects.list(), repos.domains.list()]);
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const domainById = new Map(domains.map((d) => [d.id, d]));

    const byDomain = new Map<string | null, Map<string, Array<{ agentId: string } & UsageTotals>>>();
    for (const row of rows) {
      const domainId = projectById.get(row.projectId)?.domainId ?? null;
      const projectsOfDomain = byDomain.get(domainId) ?? new Map();
      projectsOfDomain.set(row.projectId, [...(projectsOfDomain.get(row.projectId) ?? []), { agentId: row.agentId, ...totalsOf(row) }]);
      byDomain.set(domainId, projectsOfDomain);
    }

    const dominios: CostReport['dominios'] = [...byDomain].map(([domainId, projectsOfDomain]) => {
      const proyectos = [...projectsOfDomain].map(([projectId, agentes]) => ({
        projectId,
        nombre: projectById.get(projectId)?.nombre ?? '(proyecto eliminado)',
        total: agentes.reduce<UsageTotals>((acc, a) => sum(acc, a), EMPTY_TOTALS),
        agentes: [...agentes].sort(byAgentUsage),
      }));
      const domain = domainId === null ? undefined : domainById.get(domainId);
      return {
        domainId,
        nombre: domain?.nombre ?? '(sin dominio)',
        color: domain?.color ?? null,
        total: proyectos.reduce<UsageTotals>((acc, p) => sum(acc, p.total), EMPTY_TOTALS),
        proyectos: proyectos.sort(byUsage),
      };
    });

    const byAgent = new Map<string, UsageTotals>();
    for (const row of rows) byAgent.set(row.agentId, sum(byAgent.get(row.agentId) ?? EMPTY_TOTALS, totalsOf(row)));

    return {
      rango: { desde: range.desde ?? null, hasta: range.hasta ?? null },
      total: rows.reduce<UsageTotals>((acc, row) => sum(acc, totalsOf(row)), EMPTY_TOTALS),
      dominios: dominios.sort(byUsage),
      agentes: [...byAgent].map(([agentId, total]) => ({ agentId, ...total })).sort(byAgentUsage),
    };
  }

  /** Los runs del rango con los nombres de su dominio, proyecto, tarea y rol (los ids no le dicen nada a una hoja de cálculo). */
  async exportRuns(range: DateRange): Promise<ExportedRun[]> {
    this.assertRange(range);
    const { repos } = this.deps.uow;
    const runs = await repos.runs.listBetween(range);
    const taskIds = [...new Set(runs.map((r) => r.taskId))];
    const [tasks, steps, projects, domains] = await Promise.all([repos.tasks.listByIds(taskIds), repos.steps.listByTasks(taskIds), repos.projects.list(), repos.domains.list()]);
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const stepById = new Map(steps.map((s) => [s.id, s]));
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const domainById = new Map(domains.map((d) => [d.id, d]));

    return runs.map((run: Run): ExportedRun => {
      const task = taskById.get(run.taskId);
      const project = task === undefined ? undefined : projectById.get(task.projectId);
      return {
        id: run.id,
        inicio: new Date(run.startedAt).toISOString(),
        fin: run.endedAt === null ? null : new Date(run.endedAt).toISOString(),
        dominio: project === undefined ? null : (domainById.get(project.domainId)?.nombre ?? null),
        proyecto: project?.nombre ?? null,
        tarea: task?.titulo ?? null,
        rol: run.stepId === null ? null : (stepById.get(run.stepId)?.rol ?? null),
        agente: run.agentId,
        modelo: run.modelo,
        esfuerzo: run.esfuerzo,
        estado: run.estado,
        duracionSeg: run.endedAt === null ? null : Math.round(Math.max(0, run.endedAt - run.startedAt) / 100) / 10,
        costoUsd: run.costoUsd,
        facturacion: run.facturacion,
        tokensIn: run.tokensIn,
        tokensCache: run.tokensCacheLectura,
        tokensOut: run.tokensOut,
        denegaciones: run.denegaciones,
        sesion: run.sessionRef,
        cwd: run.cwd,
        resumen: run.resumen,
        error: run.error,
      };
    });
  }

  private assertRange(range: DateRange): void {
    assertRange(range);
  }
}

/** Un rango con las dos puntas debe ir hacia adelante (lo comparten Informes y el consumo de un proyecto). */
export function assertRange(range: DateRange): void {
  if (range.desde !== undefined && range.hasta !== undefined && range.desde >= range.hasta) {
    throw new ValidationError('El rango es inválido: "desde" debe ser anterior a "hasta".');
  }
}
