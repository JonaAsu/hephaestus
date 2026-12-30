import { existsSync } from 'node:fs';
import {
  NotFoundError,
  TASK_ESTADOS,
  type Project,
  type ProjectActivity,
  type ProjectAlert,
  type ProjectHistoryItem,
  type ProjectHistoryPage,
  type ProjectOverview,
  type ProjectRunsFilter,
  type ProjectSessionLink,
  type ProjectUsage,
  type ProjectUsageTotals,
  type Run,
  type TaskEstado,
  type UnitOfWork,
} from '@aisd/core';
import { assertRange } from './report-service';
import { ValidationError } from './errors';

const DIA_MS = 24 * 60 * 60 * 1000;
/** Ventana del resumen y rango por defecto del consumo. */
const VENTANA_MS = 30 * DIA_MS;
/** Tope del consumo por día: una entrada por fecha, así que un rango sin límite armaría listas enormes. */
const MAX_DIAS = 366;
/** Tope de runs que se leen para el consumo de un proyecto en un rango (a esta escala nunca se alcanza). */
const MAX_RUNS_CONSUMO = 100_000;

export interface HistoryServiceDeps {
  uow: UnitOfWork;
  /** ¿Existe esta carpeta? Inyectable en tests (la misma comprobación que `cwdExiste` del catálogo). */
  dirExists?: (path: string) => boolean;
  /** Reloj para las ventanas por defecto. Inyectable en tests. */
  now?: () => number;
}

/** YYYY-MM-DD en la hora LOCAL del servidor (es lo que la persona llama "ese día"). */
export function localDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Acumulador de consumo: cada costo solo suma lo informado y queda null si nadie lo informó (no es lo mismo que 0). */
interface Acc extends Omit<ProjectUsageTotals, 'costoUsd' | 'equivalenteUsd'> {
  costoUsd: number;
  runsConCosto: number;
  equivalenteUsd: number;
  runsConEquivalente: number;
  duracionMs: number;
}
const emptyAcc = (): Acc => ({ runs: 0, ok: 0, costoUsd: 0, runsConCosto: 0, equivalenteUsd: 0, runsConEquivalente: 0, tokensIn: 0, tokensCache: 0, tokensOut: 0, duracionMs: 0 });
function addRun(acc: Acc, run: Run): void {
  acc.runs += 1;
  if (run.estado === 'ok') acc.ok += 1;
  if (run.costoUsd !== null && run.facturacion === 'suscripcion') {
    acc.equivalenteUsd += run.costoUsd;
    acc.runsConEquivalente += 1;
  } else if (run.costoUsd !== null) {
    acc.costoUsd += run.costoUsd;
    acc.runsConCosto += 1;
  }
  acc.tokensIn += run.tokensIn ?? 0;
  acc.tokensCache += run.tokensCacheLectura ?? 0;
  acc.tokensOut += run.tokensOut ?? 0;
  if (run.endedAt !== null) acc.duracionMs += Math.max(0, run.endedAt - run.startedAt);
}
const totalsOf = (acc: Acc): ProjectUsageTotals => ({
  runs: acc.runs,
  ok: acc.ok,
  costoUsd: acc.runsConCosto === 0 ? null : acc.costoUsd,
  equivalenteUsd: acc.runsConEquivalente === 0 ? null : acc.equivalenteUsd,
  tokensIn: acc.tokensIn,
  tokensCache: acc.tokensCache,
  tokensOut: acc.tokensOut,
});

/**
 * Historial de ejecuciones por proyecto: lo que se le pidió a cada agente y su respuesta final, de lo más nuevo a lo
 * más viejo, para consultar un proyecto sin abrir la consola de cada tarea. Incluye las tareas archivadas y los runs
 * compactados por la retención (que conservan prompt y respuesta). La base es la fuente: el vault de notas es un
 * espejo opcional.
 */
export class HistoryService {
  private readonly dirExists: (path: string) => boolean;
  private readonly now: () => number;

  constructor(private readonly deps: HistoryServiceDeps) {
    this.dirExists = deps.dirExists ?? existsSync;
    this.now = deps.now ?? Date.now;
  }

  private async requireProject(projectId: string): Promise<Project> {
    const project = await this.deps.uow.repos.projects.get(projectId);
    if (project === null) throw new NotFoundError('proyecto', projectId);
    return project;
  }

  async projectHistory(projectId: string, filter: ProjectRunsFilter): Promise<ProjectHistoryPage> {
    const { repos } = this.deps.uow;
    const project = await this.requireProject(projectId);
    const [{ runs, total }, domain] = await Promise.all([repos.runs.listByProject(projectId, filter), repos.domains.get(project.domainId)]);

    const taskIds = [...new Set(runs.map((r) => r.taskId))];
    const [tasks, steps] = await Promise.all([Promise.all(taskIds.map((id) => repos.tasks.get(id))), repos.steps.listByTasks(taskIds)]);
    const taskById = new Map(tasks.flatMap((t) => (t === null ? [] : [[t.id, t] as const])));

    const items: ProjectHistoryItem[] = runs.map((run) => {
      const task = taskById.get(run.taskId);
      const taskSteps = steps.filter((s) => s.taskId === run.taskId);
      const step = run.stepId === null ? undefined : taskSteps.find((s) => s.id === run.stepId);
      const fallback = task === undefined ? null : (task.promptMejorado ?? task.descripcion);
      return {
        run: {
          id: run.id,
          agentId: run.agentId,
          sessionRef: run.sessionRef,
          modelo: run.modelo,
          esfuerzo: run.esfuerzo,
          estado: run.estado,
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          costoUsd: run.costoUsd,
          facturacion: run.facturacion,
          tokensIn: run.tokensIn,
          tokensOut: run.tokensOut,
          error: run.error,
          compactada: run.compactadaAt !== null,
        },
        prompt: run.prompt ?? (fallback === null || fallback.trim() === '' ? null : fallback),
        promptExacto: run.prompt !== null,
        respuesta: run.resumen,
        tarea: { id: run.taskId, titulo: task?.titulo ?? '?', estado: task?.estado ?? 'hecha', archivada: task?.archivadaAt != null, pedirSugerencias: task?.pedirSugerencias ?? false },
        paso: step === undefined ? null : { orden: step.orden, total: taskSteps.length, rol: step.rol },
      };
    });

    return {
      proyecto: { id: project.id, nombre: project.nombre, dominio: domain === null ? null : { nombre: domain.nombre, color: domain.color } },
      total,
      items,
    };
  }

  /**
   * Resumen del proyecto: tareas por estado, ejecuciones (de siempre), consumo de los últimos 30 días, el último run y
   * lo que le falta para poder despacharle tareas. `fallidos` cuenta igual que Informes (fallo, cancelado, interrumpido).
   */
  async overview(projectId: string): Promise<ProjectOverview> {
    const { repos } = this.deps.uow;
    const project = await this.requireProject(projectId);
    const desde = this.now() - VENTANA_MS;
    const [domain, components, tasks, archived, todo, recientes, ultimo] = await Promise.all([
      repos.domains.get(project.domainId),
      repos.components.listByProject(projectId),
      repos.tasks.list({ projectId }),
      repos.tasks.countArchivedByProject({ projectIds: [projectId] }),
      repos.runs.usageSummary({}),
      repos.runs.usageSummary({ desde }),
      repos.runs.listByProject(projectId, { limit: 1, offset: 0 }),
    ]);

    const tareas = Object.fromEntries(TASK_ESTADOS.map((e) => [e, 0])) as Record<TaskEstado, number>;
    for (const t of tasks) tareas[t.estado] += 1;

    const propios = todo.filter((r) => r.projectId === projectId);
    const total = propios.reduce((n, r) => n + r.runs, 0);
    const ok = propios.reduce((n, r) => n + r.ok, 0);
    const fallidos = propios.reduce((n, r) => n + r.fallidos, 0);

    const ventana = recientes.filter((r) => r.projectId === projectId);
    const conCosto = ventana.reduce((n, r) => n + r.runsConCosto, 0);
    const conEquivalente = ventana.reduce((n, r) => n + r.runsConEquivalente, 0);

    const run = ultimo.runs[0];
    const tarea = run === undefined ? null : await repos.tasks.get(run.taskId);

    const alertas: ProjectAlert[] = [];
    if (domain === null) alertas.push({ tipo: 'sinDominio', detalle: 'El dominio del proyecto ya no existe.' });
    if (components.length === 0) alertas.push({ tipo: 'sinComponentes', detalle: 'El proyecto no tiene componentes: los agentes no tienen una carpeta donde trabajar.' });
    for (const c of components) {
      if (!this.dirExists(c.cwd)) alertas.push({ tipo: 'cwdInexistente', detalle: `La carpeta de «${c.nombre}» no existe: ${c.cwd}` });
    }

    return {
      projectId,
      tareas,
      archivadas: archived.find((a) => a.projectId === projectId)?.total ?? 0,
      runs: { total, ok, fallidos, corriendo: Math.max(0, total - ok - fallidos) },
      ultimos30: {
        runs: ventana.reduce((n, r) => n + r.runs, 0),
        costoUsd: conCosto === 0 ? null : ventana.reduce((n, r) => n + r.costoUsd, 0),
        equivalenteUsd: conEquivalente === 0 ? null : ventana.reduce((n, r) => n + r.equivalenteUsd, 0),
        tokensIn: ventana.reduce((n, r) => n + r.tokensIn, 0),
        tokensCache: ventana.reduce((n, r) => n + r.tokensCache, 0),
        tokensOut: ventana.reduce((n, r) => n + r.tokensOut, 0),
      },
      ultimoRun: run === undefined ? null : { id: run.id, estado: run.estado, startedAt: run.startedAt, agentId: run.agentId, tareaTitulo: tarea?.titulo ?? '?' },
      alertas,
    };
  }

  /** Sesiones vinculadas al proyecto (también las que ya se reemplazaron): las activas primero, después la más nueva. */
  async sessions(projectId: string): Promise<ProjectSessionLink[]> {
    await this.requireProject(projectId);
    const bindings = await this.deps.uow.repos.bindings.listByProject(projectId);
    return [...bindings]
      .sort((a, b) => Number(b.activo) - Number(a.activo) || b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
      .map((b) => ({ id: b.id, agentId: b.agentId, sessionRef: b.sessionRef, cwd: b.cwd, titulo: b.titulo, activo: b.activo, updatedAt: b.updatedAt }));
  }

  /**
   * Consumo del proyecto en [desde, hasta) sobre el inicio de cada run (por defecto, los últimos 30 días): por día local
   * (todos los días del rango, también los vacíos) y por agente. El costo queda en null donde ningún run lo informó.
   */
  async usage(projectId: string, range: { desde?: number; hasta?: number }): Promise<ProjectUsage> {
    const hasta = range.hasta ?? this.now();
    const desde = range.desde ?? hasta - VENTANA_MS;
    assertRange({ desde, hasta });
    if (hasta - desde > MAX_DIAS * DIA_MS) throw new ValidationError(`El rango admite hasta ${MAX_DIAS} días.`);
    await this.requireProject(projectId);

    // Los días del rango, en hora local (avanzar la FECHA, no 24 h: los cambios de horario hacen días de 23 o 25 h).
    const dias: string[] = [];
    const cursor = new Date(desde);
    cursor.setHours(0, 0, 0, 0);
    const ultimoDia = localDay(hasta - 1);
    for (;;) {
      const dia = localDay(cursor.getTime());
      dias.push(dia);
      if (dia >= ultimoDia) break;
      cursor.setDate(cursor.getDate() + 1);
    }

    const { runs } = await this.deps.uow.repos.runs.listByProject(projectId, { desde, hasta, limit: MAX_RUNS_CONSUMO, offset: 0 });
    const porDia = new Map(dias.map((d) => [d, emptyAcc()]));
    const porAgente = new Map<string, Acc>();
    for (const run of runs) {
      const dia = porDia.get(localDay(run.startedAt));
      if (dia !== undefined) addRun(dia, run);
      const agente = porAgente.get(run.agentId) ?? emptyAcc();
      addRun(agente, run);
      porAgente.set(run.agentId, agente);
    }

    return {
      desde,
      hasta,
      porDia: dias.map((dia) => ({ dia, ...totalsOf(porDia.get(dia)!) })),
      porAgente: [...porAgente]
        .map(([agentId, acc]) => ({ agentId, ...totalsOf(acc), duracionMs: acc.duracionMs }))
        .sort((a, b) => b.runs - a.runs || a.agentId.localeCompare(b.agentId)),
    };
  }

  activity(): Promise<ProjectActivity[]> {
    return this.deps.uow.repos.runs.activityByProject();
  }
}
