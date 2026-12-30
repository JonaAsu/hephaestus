import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, max, ne, notInArray, sql } from 'drizzle-orm';
import {
  NotFoundError,
  StaleStateError,
  type ArchiveFilter,
  runMachine,
  stepMachine,
  taskMachine,
  type DateRange,
  type Facturacion,
  type NewRun,
  type NewRunEvent,
  type ProjectActivityRow,
  type ProjectRunsFilter,
  type NewStep,
  type Run,
  type RunEstado,
  type RunEventRepo,
  type RunEventRow,
  type RunFinish,
  type RunRepo,
  type RunUsageRow,
  type StepEstado,
  type TaskPlanRef,
  type PermisoModo,
  type StepRepo,
  type TaskCommit,
  type TaskCommitRepo,
  type Task,
  type TaskEstado,
  type TaskFilter,
  type TaskRepo,
  type TaskStep,
} from '@aisd/core';
import type { Db, SqliteContext } from '../context';
import { runEvents, runs, taskCommits, taskSteps, tasks } from '../schema';

/** Runs hechos con una suscripción: su costo es el equivalente en precio de API, no lo pagado. */
const porSuscripcion = sql`${runs.facturacion} = 'suscripcion'`;

export class SqliteTaskRepo implements TaskRepo {
  constructor(private readonly ctx: SqliteContext) {}

  create(input: { projectId: string; titulo: string; descripcion: string; componentIds?: string[]; revisarCambios?: boolean; usarMapa?: boolean; pedirSugerencias?: boolean; aislar?: boolean; criterios?: string; repetirCadaDias?: number | null; repetida?: boolean; plan?: TaskPlanRef }): Promise<Task> {
    return this.ctx.exec((db) => {
      const now = this.ctx.now();
      const orden = (db.select({ top: max(tasks.orden) }).from(tasks).where(eq(tasks.projectId, input.projectId)).get()?.top ?? -1) + 1;
      return db
        .insert(tasks)
        .values({
          id: this.ctx.newId(),
          projectId: input.projectId,
          titulo: input.titulo,
          descripcion: input.descripcion,
          estado: 'backlog',
          orden,
          componentIds: input.componentIds ?? [],
          revisarCambios: input.revisarCambios ?? false,
          usarMapa: input.usarMapa ?? false,
          pedirSugerencias: input.pedirSugerencias ?? false,
          aislar: input.aislar ?? false,
          criterios: input.criterios ?? '',
          repetirCadaDias: input.repetirCadaDias ?? null,
          planId: input.plan?.id ?? null,
          planFase: input.plan?.fase ?? null,
          planClave: input.plan?.clave ?? null,
          planOrden: input.plan?.orden ?? null,
          createdAt: now,
          updatedAt: now,
        })
        .returning()
        .get();
    });
  }

  get(id: string): Promise<Task | null> {
    return this.ctx.exec((db) => db.select().from(tasks).where(eq(tasks.id, id)).get() ?? null);
  }

  listByPlans(planIds: readonly string[]): Promise<Task[]> {
    if (planIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) => db.select().from(tasks).where(inArray(tasks.planId, [...new Set(planIds)])).orderBy(asc(tasks.planId), asc(tasks.planOrden), asc(tasks.id)).all());
  }

  deleteUnrun(id: string): Promise<boolean> {
    return this.ctx.exec((db) => {
      const result = db.delete(tasks).where(and(eq(tasks.id, id), inArray(tasks.estado, ['backlog', 'lista']), notInArray(tasks.id, db.select({ id: runs.taskId }).from(runs).where(eq(runs.taskId, id))))).run();
      return result.changes === 1;
    });
  }

  setPlanPlace(id: string, place: { fase: string; orden: number } | null): Promise<void> {
    return this.ctx.exec((db) => {
      const set = place === null ? { planId: null, planFase: null, planClave: null, planOrden: null } : { planFase: place.fase, planOrden: place.orden };
      if (db.update(tasks).set(set).where(eq(tasks.id, id)).run().changes !== 1) throw new NotFoundError('tarea', id);
    });
  }

  listByIds(ids: readonly string[]): Promise<Task[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) => db.select().from(tasks).where(inArray(tasks.id, [...new Set(ids)])).all());
  }

  list(filter: TaskFilter = {}): Promise<Task[]> {
    return this.ctx.exec((db) => {
      // Las archivadas están FUERA del tablero y de la cola: ninguna lectura operativa las ve.
      const conditions = [
        isNull(tasks.archivadaAt),
        filter.projectId === undefined ? undefined : eq(tasks.projectId, filter.projectId),
        filter.estado === undefined ? undefined : eq(tasks.estado, filter.estado),
      ].filter((c) => c !== undefined);
      return db
        .select()
        .from(tasks)
        .where(and(...conditions))
        .orderBy(asc(tasks.orden), asc(tasks.createdAt))
        .all();
    });
  }

  listChangedSince(sinceMs: number, limit: number): Promise<Task[]> {
    return this.ctx.exec((db) =>
      db.select().from(tasks).where(gt(tasks.updatedAt, sinceMs)).orderBy(asc(tasks.updatedAt), asc(tasks.id)).limit(limit).all(),
    );
  }

  update(id: string, patch: { titulo?: string; descripcion?: string; orden?: number; componentIds?: string[]; programadaAt?: number | null; promptMejorado?: string | null; revisarCambios?: boolean; usarMapa?: boolean; pedirSugerencias?: boolean; aislar?: boolean; criterios?: string; repetirCadaDias?: number | null; repetida?: boolean }): Promise<Task> {
    return this.ctx.exec((db) => {
      const row = db
        .update(tasks)
        .set({ ...patch, updatedAt: this.ctx.now() })
        .where(eq(tasks.id, id))
        .returning()
        .get();
      if (row === undefined) throw new NotFoundError('tarea', id);
      return row;
    });
  }

  relate(ids: readonly string[]): Promise<string> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const relacionId = this.ctx.newId();
        const now = this.ctx.now();
        const previos = new Set<string>();
        ids.forEach((id, index) => {
          const current = tx.select().from(tasks).where(eq(tasks.id, id)).get();
          if (current === undefined) throw new NotFoundError('tarea', id);
          if (current.relacionId !== null && current.relacionId !== relacionId) previos.add(current.relacionId);
          tx.update(tasks).set({ relacionId, relacionOrden: index + 1, updatedAt: now }).where(eq(tasks.id, id)).run();
        });
        // Un grupo anterior que quedó con una sola tarea ya no relaciona nada: se disuelve.
        for (const grupo of previos) this.dissolveIfSingle(tx, grupo, now);
        return relacionId;
      }),
    );
  }

  unrelate(id: string): Promise<void> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const current = tx.select().from(tasks).where(eq(tasks.id, id)).get();
        if (current === undefined) throw new NotFoundError('tarea', id);
        if (current.relacionId === null) return;
        const now = this.ctx.now();
        tx.update(tasks).set({ relacionId: null, relacionOrden: null, updatedAt: now }).where(eq(tasks.id, id)).run();
        this.dissolveIfSingle(tx, current.relacionId, now);
      }),
    );
  }

  setArchived(id: string, archivada: boolean): Promise<Task> {
    return this.ctx.exec((db) => {
      const now = this.ctx.now();
      const row = db.update(tasks).set({ archivadaAt: archivada ? now : null, updatedAt: now }).where(eq(tasks.id, id)).returning().get();
      if (row === undefined) throw new NotFoundError('tarea', id);
      return row;
    });
  }

  archiveDoneBefore(cutoff: number): Promise<number> {
    return this.ctx.exec(
      (db) =>
        db
          .update(tasks)
          .set({ archivadaAt: this.ctx.now(), updatedAt: this.ctx.now() }) // como setArchived: el feed de cambios (vault, avisos) lo ve
          .where(and(eq(tasks.estado, 'hecha'), isNull(tasks.archivadaAt), lt(tasks.updatedAt, cutoff)))
          .run().changes,
    );
  }

  countArchivedByProject(filter: Pick<ArchiveFilter, 'texto' | 'projectIds'>): Promise<Array<{ projectId: string; total: number }>> {
    return this.ctx.exec((db) =>
      db
        .select({ projectId: tasks.projectId, total: sql<number>`count(*)` })
        .from(tasks)
        .where(and(...this.archiveConditions(filter)))
        .groupBy(tasks.projectId)
        .all(),
    );
  }

  private archiveConditions(filter: Pick<ArchiveFilter, 'texto' | 'projectIds' | 'projectId'>) {
    // LIKE sin comodines del usuario: % y _ se escapan para que "50%" busque literalmente eso.
    const texto = filter.texto?.trim().replace(/[\\%_]/g, (c: string) => `\\${c}`);
    return [
      isNotNull(tasks.archivadaAt),
      filter.projectId === undefined ? undefined : eq(tasks.projectId, filter.projectId),
      filter.projectIds === undefined ? undefined : inArray(tasks.projectId, [...filter.projectIds]),
      texto === undefined || texto === ''
        ? undefined
        : sql`(aisd_lower(${tasks.titulo}) LIKE aisd_lower(${'%' + texto + '%'}) ESCAPE '\\' OR aisd_lower(${tasks.descripcion}) LIKE aisd_lower(${'%' + texto + '%'}) ESCAPE '\\')`,
    ].filter((c) => c !== undefined);
  }

  listArchived(filter: ArchiveFilter): Promise<{ tasks: Task[]; total: number }> {
    return this.ctx.exec((db) => {
      const where = and(...this.archiveConditions(filter));
      const total = db.select({ n: sql<number>`count(*)` }).from(tasks).where(where).get()?.n ?? 0;
      const rows = db.select().from(tasks).where(where).orderBy(desc(tasks.archivadaAt), desc(tasks.createdAt)).limit(filter.limit).offset(filter.offset).all();
      return { tasks: rows, total };
    });
  }

  removeComponentId(projectId: string, componentId: string): Promise<number> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const affected = tx.select().from(tasks).where(eq(tasks.projectId, projectId)).all().filter((t) => t.componentIds.includes(componentId));
        const now = this.ctx.now();
        for (const task of affected) {
          tx.update(tasks).set({ componentIds: task.componentIds.filter((c) => c !== componentId), updatedAt: now }).where(eq(tasks.id, task.id)).run();
        }
        return affected.length;
      }),
    );
  }

  /** Dentro de una transacción: si al grupo le queda una sola tarea, deja de ser una relación. */
  private dissolveIfSingle(tx: Pick<Db, 'select' | 'update'>, relacionId: string, now: number): void {
    const miembros = tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.relacionId, relacionId)).all();
    if (miembros.length === 1) {
      tx.update(tasks).set({ relacionId: null, relacionOrden: null, updatedAt: now }).where(eq(tasks.id, miembros[0]!.id)).run();
    }
  }

  transition(id: string, to: TaskEstado): Promise<Task> {
    return this.ctx.exec((db) => {
      const current = db.select().from(tasks).where(eq(tasks.id, id)).get();
      if (current === undefined) throw new NotFoundError('tarea', id);
      taskMachine.assert(current.estado, to);

      const now = this.ctx.now();
      let enqueuedAt = current.enqueuedAt;
      // Pasar de ejecutando a encolada es la CONTINUACIÓN de un pipeline: conserva su lugar en el FIFO (si pasara
      // al final, otra tarea del proyecto podría colarse entre dos pasos y tocar el árbol de trabajo del handoff).
      if (to === 'encolada' && current.estado !== 'ejecutando') enqueuedAt = now;
      else if (current.estado === 'encolada' && (to === 'lista' || to === 'backlog')) enqueuedAt = null;

      // Compare-and-swap sobre el estado leído: si otro actor lo cambió, no se pisa en silencio.
      const updated = db
        .update(tasks)
        .set({ estado: to, enqueuedAt, updatedAt: now })
        .where(and(eq(tasks.id, id), eq(tasks.estado, current.estado)))
        .returning()
        .get();
      if (updated === undefined) throw new StaleStateError('tarea', id, current.estado);
      return updated;
    });
  }

  listEnqueued(): Promise<Task[]> {
    return this.ctx.exec((db) =>
      db
        .select()
        .from(tasks)
        .where(eq(tasks.estado, 'encolada'))
        .orderBy(asc(tasks.enqueuedAt), asc(tasks.createdAt))
        .all(),
    );
  }
}

/** Filtro de rango sobre `runs.startedAt`: desde inclusive, hasta exclusive. */
function rangeFilter(range: DateRange) {
  const conditions = [
    ...(range.desde === undefined ? [] : [gte(runs.startedAt, range.desde)]),
    ...(range.hasta === undefined ? [] : [lt(runs.startedAt, range.hasta)]),
  ];
  return conditions.length === 0 ? undefined : and(...conditions);
}

export class SqliteTaskCommitRepo implements TaskCommitRepo {
  constructor(private readonly ctx: SqliteContext) {}

  add(input: Omit<TaskCommit, 'id' | 'createdAt'>): Promise<TaskCommit> {
    return this.ctx.exec((db) =>
      db
        .insert(taskCommits)
        .values({ ...input, id: this.ctx.newId(), createdAt: this.ctx.now() })
        .returning()
        .get(),
    );
  }

  listByTask(taskId: string): Promise<TaskCommit[]> {
    return this.ctx.exec((db) => db.select().from(taskCommits).where(eq(taskCommits.taskId, taskId)).orderBy(asc(taskCommits.createdAt), asc(taskCommits.id)).all());
  }
}

export class SqliteStepRepo implements StepRepo {
  constructor(private readonly ctx: SqliteContext) {}

  replaceForTask(taskId: string, steps: NewStep[]): Promise<TaskStep[]> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const existing = tx.select().from(taskSteps).where(eq(taskSteps.taskId, taskId)).all();
        const started = existing.find((s) => s.estado !== 'pendiente');
        if (started !== undefined) {
          throw new Error(`No se pueden reemplazar los pasos de la tarea ${taskId}: el paso ${started.orden} ya está "${started.estado}"`);
        }
        tx.delete(taskSteps).where(eq(taskSteps.taskId, taskId)).run();
        if (steps.length === 0) return [];
        return tx
          .insert(taskSteps)
          .values(
            steps.map((step, index) => ({
              id: this.ctx.newId(),
              taskId,
              orden: index + 1,
              agentId: step.agentId,
              rol: step.rol,
              modelo: step.modelo,
              esfuerzo: step.esfuerzo ?? null,
              sessionRef: step.sessionRef ?? null,
              budgetUsd: step.budgetUsd ?? null,
              fork: step.fork ?? false,
              permisos: step.permisos ?? null,
              instrucciones: step.instrucciones ?? null,
              tipo: step.tipo ?? ('agente' as const),
              estado: 'pendiente' as const,
            })),
          )
          .returning()
          .all()
          .sort((a, b) => a.orden - b.orden);
      }),
    );
  }

  resetForTask(taskId: string): Promise<TaskStep[]> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        // Los cambios pedidos en revisiones eran sobre la ejecución anterior: empezar de nuevo los descarta.
        const existing = tx
          .select()
          .from(taskSteps)
          .where(eq(taskSteps.taskId, taskId))
          .orderBy(asc(taskSteps.orden))
          .all()
          .filter((step) => step.instrucciones === null);
        tx.delete(taskSteps).where(eq(taskSteps.taskId, taskId)).run();
        if (existing.length === 0) return [];
        return tx
          .insert(taskSteps)
          .values(
            existing.map((step) => ({
              id: this.ctx.newId(),
              taskId,
              orden: step.orden,
              agentId: step.agentId,
              rol: step.rol,
              modelo: step.modelo,
              esfuerzo: step.esfuerzo,
              // La sesión elegida explícitamente por la persona se conserva; no la que se usó al ejecutar.
              sessionRef: step.sessionRef,
              budgetUsd: step.budgetUsd,
              fork: step.fork,
              permisos: step.permisos,
              tipo: step.tipo,
              estado: 'pendiente' as const,
            })),
          )
          .returning()
          .all()
          .sort((a, b) => a.orden - b.orden);
      }),
    );
  }

  append(taskId: string, step: NewStep): Promise<TaskStep> {
    return this.ctx.exec((db) => {
      const orden = (db.select({ top: max(taskSteps.orden) }).from(taskSteps).where(eq(taskSteps.taskId, taskId)).get()?.top ?? 0) + 1;
      return db
        .insert(taskSteps)
        .values({
          id: this.ctx.newId(),
          taskId,
          orden,
          agentId: step.agentId,
          rol: step.rol,
          modelo: step.modelo,
          esfuerzo: step.esfuerzo ?? null,
          sessionRef: step.sessionRef ?? null,
          budgetUsd: step.budgetUsd ?? null,
          fork: step.fork ?? false,
          permisos: step.permisos ?? null,
          instrucciones: step.instrucciones ?? null,
          tipo: step.tipo ?? ('agente' as const),
          estado: 'pendiente',
        })
        .returning()
        .get();
    });
  }

  resumeUnfinished(taskId: string): Promise<TaskStep[]> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const steps = tx.select().from(taskSteps).where(eq(taskSteps.taskId, taskId)).orderBy(asc(taskSteps.orden)).all();
        return steps.map((step) => {
          if (step.estado === 'ok' || step.estado === 'pendiente') return step;
          stepMachine.assert(step.estado, 'pendiente'); // un paso "corriendo" no se puede reanudar: falla en vez de pisarse
          // Reanudar a mano da vueltas nuevas: la persona ya miró por qué la verificación no pasaba.
          return tx.update(taskSteps).set({ estado: 'pendiente', vueltas: 0 }).where(eq(taskSteps.id, step.id)).returning().get();
        });
      }),
    );
  }

  setCorreccion(id: string, correccion: string | null): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(taskSteps).set({ correccion }).where(eq(taskSteps.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('paso', id);
    });
  }

  loopBack(gateId: string, targetId: string, correccion: string): Promise<TaskStep[]> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const gate = tx.select().from(taskSteps).where(eq(taskSteps.id, gateId)).get();
        if (gate === undefined) throw new NotFoundError('paso', gateId);
        const steps = tx.select().from(taskSteps).where(eq(taskSteps.taskId, gate.taskId)).orderBy(asc(taskSteps.orden)).all();
        const target = steps.find((s) => s.id === targetId);
        if (target === undefined || target.orden >= gate.orden) throw new NotFoundError('paso', targetId);
        return steps.map((step) => {
          if (step.orden < target.orden || step.orden > gate.orden) return step;
          if (step.estado !== 'pendiente') stepMachine.assert(step.estado, 'pendiente');
          return tx
            .update(taskSteps)
            .set({ estado: 'pendiente', ...(step.id === target.id ? { correccion } : {}), ...(step.id === gate.id ? { vueltas: gate.vueltas + 1 } : {}) })
            .where(eq(taskSteps.id, step.id))
            .returning()
            .get();
        });
      }),
    );
  }

  listByTask(taskId: string): Promise<TaskStep[]> {
    return this.ctx.exec((db) => db.select().from(taskSteps).where(eq(taskSteps.taskId, taskId)).orderBy(asc(taskSteps.orden)).all());
  }

  listByTasks(taskIds: readonly string[]): Promise<TaskStep[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) =>
      db.select().from(taskSteps).where(inArray(taskSteps.taskId, [...taskIds])).orderBy(asc(taskSteps.taskId), asc(taskSteps.orden)).all(),
    );
  }

  setSession(id: string, sessionRef: string | null): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(taskSteps).set({ sessionRef }).where(eq(taskSteps.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('paso', id);
    });
  }

  switchAgent(id: string, to: { agentId: string; modelo: string; esfuerzo: string | null; permisos: PermisoModo | null }): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(taskSteps).set({ agentId: to.agentId, modelo: to.modelo, esfuerzo: to.esfuerzo, permisos: to.permisos, sessionRef: null, fork: false }).where(eq(taskSteps.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('paso', id);
    });
  }

  setFork(id: string, fork: boolean): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(taskSteps).set({ fork }).where(eq(taskSteps.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('paso', id);
    });
  }

  transition(id: string, to: StepEstado): Promise<TaskStep> {
    return this.ctx.exec((db) => {
      const current = db.select().from(taskSteps).where(eq(taskSteps.id, id)).get();
      if (current === undefined) throw new NotFoundError('paso', id);
      stepMachine.assert(current.estado, to);
      const updated = db
        .update(taskSteps)
        .set({ estado: to })
        .where(and(eq(taskSteps.id, id), eq(taskSteps.estado, current.estado)))
        .returning()
        .get();
      if (updated === undefined) throw new StaleStateError('paso', id, current.estado);
      return updated;
    });
  }
}

export class SqliteRunRepo implements RunRepo {
  constructor(private readonly ctx: SqliteContext) {}

  create(input: NewRun): Promise<Run> {
    return this.ctx.exec((db) =>
      db
        .insert(runs)
        .values({
          id: this.ctx.newId(),
          taskId: input.taskId,
          stepId: input.stepId ?? null,
          agentId: input.agentId,
          sessionRef: input.sessionRef ?? null,
          cwd: input.cwd,
          modelo: input.modelo,
          esfuerzo: input.esfuerzo ?? null,
          estado: 'corriendo',
          claveSerializacion: input.claveSerializacion,
          prompt: input.prompt ?? null,
          facturacion: input.facturacion ?? null,
          startedAt: this.ctx.now(),
        })
        .returning()
        .get(),
    );
  }

  get(id: string): Promise<Run | null> {
    return this.ctx.exec((db) => db.select().from(runs).where(eq(runs.id, id)).get() ?? null);
  }

  listByEstado(estado: RunEstado): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(eq(runs.estado, estado)).orderBy(asc(runs.startedAt)).all());
  }

  listByTask(taskId: string): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(eq(runs.taskId, taskId)).orderBy(asc(runs.startedAt)).all());
  }

  latestByTasks(taskIds: readonly string[]): Promise<Run[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) => {
      const rows = db.select().from(runs).where(inArray(runs.taskId, [...taskIds])).orderBy(desc(runs.startedAt)).all();
      // Ordenadas de más nueva a más vieja: la primera de cada tarea es la última ejecutada.
      const latest = new Map<string, Run>();
      for (const row of rows) if (!latest.has(row.taskId)) latest.set(row.taskId, row);
      return [...latest.values()];
    });
  }

  usageSummary(range: DateRange): Promise<RunUsageRow[]> {
    return this.ctx.exec((db) => {
      const rows = db
        .select({
          projectId: tasks.projectId,
          agentId: runs.agentId,
          runs: sql<number>`count(*)`,
          ok: sql<number>`coalesce(sum(case when ${runs.estado} = 'ok' then 1 else 0 end), 0)`,
          fallidos: sql<number>`coalesce(sum(case when ${runs.estado} in ('fallo', 'cancelado', 'interrumpido') then 1 else 0 end), 0)`,
          costoUsd: sql<number>`coalesce(sum(case when ${porSuscripcion} then null else ${runs.costoUsd} end), 0)`,
          runsConCosto: sql<number>`count(case when ${porSuscripcion} then null else ${runs.costoUsd} end)`,
          equivalenteUsd: sql<number>`coalesce(sum(case when ${porSuscripcion} then ${runs.costoUsd} end), 0)`,
          runsConEquivalente: sql<number>`count(case when ${porSuscripcion} then ${runs.costoUsd} end)`,
          tokensIn: sql<number>`coalesce(sum(${runs.tokensIn}), 0)`,
          tokensCache: sql<number>`coalesce(sum(${runs.tokensCacheLectura}), 0)`,
          tokensOut: sql<number>`coalesce(sum(${runs.tokensOut}), 0)`,
          tiempoMs: sql<number>`coalesce(sum(case when ${runs.endedAt} is not null then ${runs.endedAt} - ${runs.startedAt} else 0 end), 0)`,
          denegaciones: sql<number>`coalesce(sum(${runs.denegaciones}), 0)`,
        })
        .from(runs)
        .innerJoin(tasks, eq(runs.taskId, tasks.id))
        .where(rangeFilter(range))
        .groupBy(tasks.projectId, runs.agentId)
        .all();
      return rows.map((row) => ({ ...row, tiempoMs: Math.max(0, row.tiempoMs) }));
    });
  }

  listBetween(range: DateRange): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(rangeFilter(range)).orderBy(asc(runs.startedAt), asc(runs.id)).all());
  }

  wallTimeSince(sinceMs: number, nowMs: number): Promise<number> {
    return this.ctx.exec((db) => {
      // Un run activo (sin endedAt) cuenta hasta ahora; nunca negativo si el reloj retrocede. Se suma en la base.
      const row = db
        .select({ ms: sql<number>`coalesce(sum(max(0, coalesce(${runs.endedAt}, ${nowMs}) - ${runs.startedAt})), 0)` })
        .from(runs)
        .where(gte(runs.startedAt, sinceMs))
        .get();
      return Number(row?.ms ?? 0);
    });
  }

  compactFinishedBefore(beforeMs: number): Promise<string[]> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const ids = tx
          .select({ id: runs.id })
          .from(runs)
          .where(and(lt(runs.endedAt, beforeMs), ne(runs.estado, 'corriendo'), isNull(runs.compactadaAt)))
          .all()
          .map((r) => r.id);
        const now = this.ctx.now();
        // De a tandas: SQLite limita la cantidad de parámetros por sentencia.
        for (let i = 0; i < ids.length; i += 500) {
          const batch = ids.slice(i, i + 500);
          tx.delete(runEvents).where(inArray(runEvents.runId, batch)).run();
          tx.update(runs).set({ compactadaAt: now }).where(inArray(runs.id, batch)).run();
        }
        return ids;
      }),
    );
  }

  listByProject(projectId: string, filter: ProjectRunsFilter): Promise<{ runs: Run[]; total: number }> {
    return this.ctx.exec((db) => {
      // LIKE sin comodines del usuario: % y _ se escapan para que "50%" busque literalmente eso.
      const texto = filter.texto?.trim().replace(/[\\%_]/g, (c: string) => `\\${c}`);
      const like = texto === undefined || texto === '' ? undefined : `%${texto}%`;
      const where = and(
        eq(tasks.projectId, projectId),
        filter.estado === undefined ? undefined : eq(runs.estado, filter.estado),
        filter.agentId === undefined ? undefined : eq(runs.agentId, filter.agentId),
        filter.taskId === undefined ? undefined : eq(runs.taskId, filter.taskId),
        rangeFilter(filter),
        like === undefined
          ? undefined
          : sql`(aisd_lower(${runs.prompt}) LIKE aisd_lower(${like}) ESCAPE '\\' OR aisd_lower(${runs.resumen}) LIKE aisd_lower(${like}) ESCAPE '\\' OR aisd_lower(${runs.error}) LIKE aisd_lower(${like}) ESCAPE '\\' OR aisd_lower(${tasks.titulo}) LIKE aisd_lower(${like}) ESCAPE '\\')`,
      );
      const total = db.select({ n: sql<number>`count(*)` }).from(runs).innerJoin(tasks, eq(runs.taskId, tasks.id)).where(where).get()?.n ?? 0;
      const rows = db
        .select({ run: runs })
        .from(runs)
        .innerJoin(tasks, eq(runs.taskId, tasks.id))
        .where(where)
        .orderBy(desc(runs.startedAt), desc(runs.id))
        .limit(filter.limit)
        .offset(filter.offset)
        .all();
      return { runs: rows.map((r) => r.run), total };
    });
  }

  activityByProject(): Promise<ProjectActivityRow[]> {
    return this.ctx.exec((db) =>
      db
        .select({ projectId: tasks.projectId, ultimaAt: max(runs.startedAt), runs: sql<number>`count(*)` })
        .from(runs)
        .innerJoin(tasks, eq(runs.taskId, tasks.id))
        .groupBy(tasks.projectId)
        .all()
        .map((r) => ({ projectId: r.projectId, ultimaAt: Number(r.ultimaAt ?? 0), runs: Number(r.runs) })),
    );
  }

  setProcess(id: string, proc: { pid: number; procStartedAt: number }): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(runs).set({ pid: proc.pid, procStartedAt: proc.procStartedAt }).where(eq(runs.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('run', id);
    });
  }

  setSessionRef(id: string, sessionRef: string): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(runs).set({ sessionRef }).where(eq(runs.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('run', id);
    });
  }

  contextBySession(agentId: string): Promise<Map<string, number>> {
    return this.ctx.exec((db) => {
      const rows = db
        .select({ sessionRef: runs.sessionRef, contextoTokens: runs.contextoTokens })
        .from(runs)
        .where(and(eq(runs.agentId, agentId), isNotNull(runs.sessionRef), isNotNull(runs.contextoTokens)))
        .orderBy(desc(runs.startedAt))
        .all();
      return latestPerSession(rows);
    });
  }

  listBySession(agentId: string, sessionRef: string): Promise<Run[]> {
    return this.ctx.exec((db) =>
      db.select().from(runs).where(and(eq(runs.agentId, agentId), eq(runs.sessionRef, sessionRef))).orderBy(asc(runs.startedAt)).all(),
    );
  }

  setGitBaseRef(id: string, ref: string): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db.update(runs).set({ gitBaseRef: ref }).where(eq(runs.id, id)).run();
      if (result.changes !== 1) throw new NotFoundError('run', id);
    });
  }

  fillFacturacion(agentId: string, facturacion: Facturacion): Promise<number> {
    return this.ctx.exec((db) => db.update(runs).set({ facturacion }).where(and(eq(runs.agentId, agentId), isNull(runs.facturacion))).run().changes);
  }

  listSinCosto(agentIds: readonly string[]): Promise<Run[]> {
    if (agentIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) =>
      db
        .select()
        .from(runs)
        .where(and(inArray(runs.agentId, [...agentIds]), ne(runs.estado, 'corriendo'), isNull(runs.costoUsd), isNotNull(runs.tokensIn)))
        .orderBy(asc(runs.startedAt))
        .all(),
    );
  }

  setCostoCalculado(id: string, costoUsd: number): Promise<boolean> {
    return this.ctx.exec((db) => db.update(runs).set({ costoUsd }).where(and(eq(runs.id, id), isNull(runs.costoUsd))).run().changes === 1);
  }

  addDenegacion(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      const result = db
        .update(runs)
        .set({ denegaciones: sql`${runs.denegaciones} + 1` })
        .where(eq(runs.id, id))
        .run();
      if (result.changes !== 1) throw new NotFoundError('run', id);
    });
  }

  finish(id: string, to: Exclude<RunEstado, 'corriendo'>, data: RunFinish = {}): Promise<Run> {
    return this.ctx.exec((db) => {
      runMachine.assert('corriendo', to);
      const updated = db
        .update(runs)
        .set({
          estado: to,
          endedAt: this.ctx.now(),
          exitCode: data.exitCode ?? null,
          costoUsd: data.costoUsd ?? null,
          tokensIn: data.tokensIn ?? null,
          tokensOut: data.tokensOut ?? null,
          tokensCacheLectura: data.tokensCacheLectura ?? null,
          tokensCacheEscritura: data.tokensCacheEscritura ?? null,
          contextoTokens: data.contextoTokens ?? null,
          resumen: data.resumen ?? null,
          error: data.error ?? null,
        })
        .where(and(eq(runs.id, id), eq(runs.estado, 'corriendo')))
        .returning()
        .get();
      if (updated !== undefined) return updated;

      // No actualizó: o no existe, o ya estaba en un estado terminal (cancelación vs. fin natural).
      const existing = db.select({ estado: runs.estado }).from(runs).where(eq(runs.id, id)).get();
      if (existing === undefined) throw new NotFoundError('run', id);
      throw new StaleStateError('run', id, 'corriendo');
    });
  }
}

export class SqliteRunEventRepo implements RunEventRepo {
  constructor(private readonly ctx: SqliteContext) {}

  append(runId: string, events: NewRunEvent[]): Promise<RunEventRow[]> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        if (events.length === 0) return [];
        let seq = tx.select({ top: max(runEvents.seq) }).from(runEvents).where(eq(runEvents.runId, runId)).get()?.top ?? 0;
        const now = this.ctx.now();
        // Un solo INSERT de varias filas (antes, uno por evento).
        const rows = events.map((event) => ({ id: this.ctx.newId(), runId, seq: (seq += 1), ts: event.ts ?? now, tipo: event.tipo, payload: event.payload }));
        return tx.insert(runEvents).values(rows).returning().all().sort((a, b) => a.seq - b.seq);
      }),
    );
  }

  list(runId: string, options: { desdeSeq?: number; limit?: number } = {}): Promise<RunEventRow[]> {
    return this.ctx.exec((db) => {
      const query = db
        .select()
        .from(runEvents)
        .where(and(eq(runEvents.runId, runId), gt(runEvents.seq, options.desdeSeq ?? 0)))
        .orderBy(asc(runEvents.seq));
      return (options.limit === undefined ? query : query.limit(options.limit)).all();
    });
  }

  lastSeq(runId: string): Promise<number> {
    return this.ctx.exec((db) => db.select({ top: max(runEvents.seq) }).from(runEvents).where(eq(runEvents.runId, runId)).get()?.top ?? 0);
  }
}

/** Filas ordenadas del run más nuevo al más viejo → el contexto del más nuevo de cada sesión. */
function latestPerSession(rows: Array<{ sessionRef: string | null; contextoTokens: number | null }>): Map<string, number> {
  const map = new Map<string, number>();
  for (const row of rows) {
    if (row.sessionRef !== null && row.contextoTokens !== null && !map.has(row.sessionRef)) map.set(row.sessionRef, row.contextoTokens);
  }
  return map;
}
