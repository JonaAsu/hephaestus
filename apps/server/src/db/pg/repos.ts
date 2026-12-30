import { PgPlanRepo } from './plans-repo';
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, isNull, lt, max, ne, notInArray, sql } from 'drizzle-orm';
import {
  compareTemplates,
  NotFoundError,
  StaleStateError,
  approvalMachine,
  runMachine,
  stepMachine,
  taskMachine,
  type AgentState,
  type AgentStateInput,
  type AgentStateRepo,
  type Approval,
  type ApprovalEstado,
  type ApprovalRepo,
  type ArchiveFilter,
  type BindingRepo,
  type ComponentRepo,
  type DateRange,
  type Facturacion,
  type Domain,
  type DomainRepo,
  type NewApproval,
  type NewRun,
  type NewRunEvent,
  type ProjectActivityRow,
  type ProjectRunsFilter,
  type NewStep,
  type Policy,
  type PolicyRepo,
  type Project,
  type ProjectComponent,
  type ProjectMap,
  type ProjectMapInput,
  type ProjectMapRepo,
  type ProjectRepo,
  type Repos,
  type RoleTemplate,
  type RoleTemplateRepo,
  type TemplateInput,
  type Run,
  type RunEstado,
  type RunEventRepo,
  type RunEventRow,
  type RunFinish,
  type RunRepo,
  type RunUsageRow,
  type SessionArchiveRepo,
  type SessionBinding,
  type SessionMemory,
  type SessionMemoryInput,
  type SessionMemoryRepo,
  type SettingsRepo,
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
import { changesOf, type PgContext } from './context';
import {
  agentState,
  approvals,
  components,
  domains,
  policies,
  projects,
  roleTemplates,
  runEvents,
  runs,
  sessionArchive,
  sessionBindings,
  projectMaps,
  sessionMemory,
  taskCommits,
  settings,
  taskSteps,
  tasks,
} from './schema';

/**
 * Port PostgreSQL de `../repos/*`: mismos métodos, misma semántica, validados por la MISMA suite de
 * contratos (`describeRepoContract`) contra un Postgres real. Diferencias de dialecto encapsuladas acá:
 * `await` en vez de `.all()/.get()/.run()`, `rowCount` en vez de `.changes`, `ILIKE` en vez del LIKE
 * insensible de SQLite, y los agregados castean (`::int`/`::float8`) porque en PG `sum()` devuelve texto.
 */

const first = <T>(rows: T[]): T | undefined => rows[0];

/** Runs hechos con una suscripción: su costo es el equivalente en precio de API, no lo pagado. */
const porSuscripcion = sql`${runs.facturacion} = 'suscripcion'`;

export class PgDomainRepo implements DomainRepo {
  constructor(private readonly ctx: PgContext) {}

  list(): Promise<Domain[]> {
    return this.ctx.exec((db) => db.select().from(domains).orderBy(asc(domains.orden), asc(domains.nombre)));
  }

  get(id: string): Promise<Domain | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(domains).where(eq(domains.id, id))) ?? null);
  }

  findByNombre(nombre: string): Promise<Domain | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(domains).where(eq(domains.nombre, nombre))) ?? null);
  }

  create(input: { nombre: string; color: string; orden?: number }): Promise<Domain> {
    return this.ctx.exec(async (db) => {
      const top = first(await db.select({ top: max(domains.orden) }).from(domains))?.top ?? -1;
      const orden = input.orden ?? top + 1;
      return first(await db.insert(domains).values({ id: this.ctx.newId(), nombre: input.nombre, color: input.color, orden }).returning())!;
    });
  }

  update(id: string, patch: { nombre?: string; color?: string }): Promise<Domain> {
    return this.ctx.exec(async (db) => {
      const row =
        Object.keys(patch).length === 0
          ? first(await db.select().from(domains).where(eq(domains.id, id)))
          : first(await db.update(domains).set(patch).where(eq(domains.id, id)).returning());
      if (row === undefined) throw new NotFoundError('dominio', id);
      return row;
    });
  }

  delete(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      await db.delete(domains).where(eq(domains.id, id));
    });
  }
}

export class PgProjectRepo implements ProjectRepo {
  constructor(private readonly ctx: PgContext) {}

  list(domainId?: string): Promise<Project[]> {
    return this.ctx.exec((db) => {
      const query = db.select().from(projects);
      const rows = domainId === undefined ? query : query.where(eq(projects.domainId, domainId));
      return rows.orderBy(asc(projects.nombre));
    });
  }

  get(id: string): Promise<Project | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(projects).where(eq(projects.id, id))) ?? null);
  }

  findByNombre(domainId: string, nombre: string): Promise<Project | null> {
    return this.ctx.exec(
      async (db) => first(await db.select().from(projects).where(and(eq(projects.domainId, domainId), eq(projects.nombre, nombre)))) ?? null,
    );
  }

  create(input: { domainId: string; nombre: string; descripcion?: string }): Promise<Project> {
    return this.ctx.exec(async (db) =>
      first(
        await db
          .insert(projects)
          .values({
            id: this.ctx.newId(),
            domainId: input.domainId,
            nombre: input.nombre,
            descripcion: input.descripcion ?? null,
            createdAt: this.ctx.now(),
          })
          .returning(),
      )!,
    );
  }

  update(id: string, patch: { nombre?: string; descripcion?: string | null; domainId?: string }): Promise<Project> {
    return this.ctx.exec(async (db) => {
      const row =
        Object.keys(patch).length === 0
          ? first(await db.select().from(projects).where(eq(projects.id, id)))
          : first(await db.update(projects).set(patch).where(eq(projects.id, id)).returning());
      if (row === undefined) throw new NotFoundError('proyecto', id);
      return row;
    });
  }

  delete(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      await db.delete(projects).where(eq(projects.id, id));
    });
  }
}

export class PgComponentRepo implements ComponentRepo {
  constructor(private readonly ctx: PgContext) {}

  listByProject(projectId: string): Promise<ProjectComponent[]> {
    return this.ctx.exec((db) => db.select().from(components).where(eq(components.projectId, projectId)).orderBy(asc(components.nombre)));
  }

  get(id: string): Promise<ProjectComponent | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(components).where(eq(components.id, id))) ?? null);
  }

  findByNombre(projectId: string, nombre: string): Promise<ProjectComponent | null> {
    return this.ctx.exec(
      async (db) => first(await db.select().from(components).where(and(eq(components.projectId, projectId), eq(components.nombre, nombre)))) ?? null,
    );
  }

  create(input: Parameters<ComponentRepo['create']>[0]): Promise<ProjectComponent> {
    return this.ctx.exec(async (db) =>
      first(
        await db
          .insert(components)
          .values({ id: this.ctx.newId(), projectId: input.projectId, nombre: input.nombre, tipo: input.tipo, cwd: input.cwd, url: input.url ?? null, verificacion: input.verificacion ?? null })
          .returning(),
      )!,
    );
  }

  update(id: string, patch: Parameters<ComponentRepo['update']>[1]): Promise<ProjectComponent> {
    return this.ctx.exec(async (db) => {
      const row =
        Object.keys(patch).length === 0
          ? first(await db.select().from(components).where(eq(components.id, id)))
          : first(await db.update(components).set(patch).where(eq(components.id, id)).returning());
      if (row === undefined) throw new NotFoundError('componente', id);
      return row;
    });
  }

  delete(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      await db.delete(components).where(eq(components.id, id));
    });
  }
}

export class PgSessionArchiveRepo implements SessionArchiveRepo {
  constructor(private readonly ctx: PgContext) {}

  listRefs(agentId: string): Promise<string[]> {
    return this.ctx.exec(async (db) =>
      (await db.select({ sessionRef: sessionArchive.sessionRef }).from(sessionArchive).where(eq(sessionArchive.agentId, agentId))).map(
        (row) => row.sessionRef,
      ),
    );
  }

  setArchived(agentId: string, sessionRef: string, archivada: boolean): Promise<void> {
    return this.ctx.exec(async (db) => {
      if (archivada) {
        await db
          .insert(sessionArchive)
          .values({ id: this.ctx.newId(), agentId, sessionRef, archivadoAt: this.ctx.now() })
          .onConflictDoNothing();
      } else {
        await db.delete(sessionArchive).where(and(eq(sessionArchive.agentId, agentId), eq(sessionArchive.sessionRef, sessionRef)));
      }
    });
  }
}

export class PgSessionMemoryRepo implements SessionMemoryRepo {
  constructor(private readonly ctx: PgContext) {}

  get(agentId: string, sessionRef: string): Promise<SessionMemory | null> {
    return this.ctx.exec(
      async (db) => (await db.select().from(sessionMemory).where(and(eq(sessionMemory.agentId, agentId), eq(sessionMemory.sessionRef, sessionRef))))[0] ?? null,
    );
  }

  save(input: SessionMemoryInput): Promise<SessionMemory> {
    return this.ctx.exec(async (db) => {
      const { agentId, sessionRef, ...rest } = input;
      const values = { ...rest, actualizadaAt: this.ctx.now() };
      const [row] = await db
        .insert(sessionMemory)
        .values({ id: this.ctx.newId(), agentId, sessionRef, ...values })
        .onConflictDoUpdate({ target: [sessionMemory.agentId, sessionMemory.sessionRef], set: values })
        .returning();
      return row!;
    });
  }

  listByProject(projectId: string, limit: number): Promise<SessionMemory[]> {
    return this.ctx.exec((db) =>
      db.select().from(sessionMemory).where(eq(sessionMemory.projectId, projectId)).orderBy(desc(sessionMemory.actualizadaAt), asc(sessionMemory.id)).limit(limit),
    );
  }

  savedAtByAgent(agentId: string): Promise<Map<string, number>> {
    return this.ctx.exec(
      async (db) =>
        new Map(
          (await db.select({ sessionRef: sessionMemory.sessionRef, actualizadaAt: sessionMemory.actualizadaAt }).from(sessionMemory).where(eq(sessionMemory.agentId, agentId))).map(
            (row) => [row.sessionRef, row.actualizadaAt],
          ),
        ),
    );
  }
}

export class PgProjectMapRepo implements ProjectMapRepo {
  constructor(private readonly ctx: PgContext) {}

  get(componentId: string): Promise<ProjectMap | null> {
    return this.ctx.exec(async (db) => (await db.select().from(projectMaps).where(eq(projectMaps.componentId, componentId)))[0] ?? null);
  }

  listByProject(projectId: string): Promise<ProjectMap[]> {
    return this.ctx.exec((db) => db.select().from(projectMaps).where(eq(projectMaps.projectId, projectId)).orderBy(asc(projectMaps.generadaAt), asc(projectMaps.id)));
  }

  save(input: ProjectMapInput): Promise<ProjectMap> {
    return this.ctx.exec(async (db) => {
      const { componentId, ...rest } = input;
      const values = { ...rest, generadaAt: this.ctx.now() };
      const [row] = await db
        .insert(projectMaps)
        .values({ id: this.ctx.newId(), componentId, ...values })
        .onConflictDoUpdate({ target: projectMaps.componentId, set: values })
        .returning();
      return row!;
    });
  }
}

export class PgBindingRepo implements BindingRepo {
  constructor(private readonly ctx: PgContext) {}

  activeFor(agentId: string, projectId: string): Promise<SessionBinding | null> {
    return this.ctx.exec(
      async (db) =>
        first(
          await db
            .select()
            .from(sessionBindings)
            .where(and(eq(sessionBindings.agentId, agentId), eq(sessionBindings.projectId, projectId), eq(sessionBindings.activo, true))),
        ) ?? null,
    );
  }

  listActive(): Promise<SessionBinding[]> {
    return this.ctx.exec((db) => db.select().from(sessionBindings).where(eq(sessionBindings.activo, true)).orderBy(asc(sessionBindings.updatedAt)));
  }

  get(id: string): Promise<SessionBinding | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(sessionBindings).where(eq(sessionBindings.id, id))) ?? null);
  }

  listByProject(projectId: string): Promise<SessionBinding[]> {
    return this.ctx.exec((db) =>
      db.select().from(sessionBindings).where(eq(sessionBindings.projectId, projectId)).orderBy(asc(sessionBindings.updatedAt)),
    );
  }

  bind(input: Parameters<BindingRepo['bind']>[0]): Promise<SessionBinding> {
    // Dos escrituras que deben ser atómicas: desactivar el anterior e insertar el nuevo.
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const now = this.ctx.now();
        await db
          .update(sessionBindings)
          .set({ activo: false, updatedAt: now })
          .where(
            and(eq(sessionBindings.agentId, input.agentId), eq(sessionBindings.projectId, input.projectId), eq(sessionBindings.activo, true)),
          );
        return first(
          await db
            .insert(sessionBindings)
            .values({
              id: this.ctx.newId(),
              agentId: input.agentId,
              projectId: input.projectId,
              sessionRef: input.sessionRef,
              cwd: input.cwd,
              titulo: input.titulo ?? null,
              activo: true,
              updatedAt: now,
            })
            .returning(),
        )!;
      }),
    );
  }

  deactivate(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      await db.update(sessionBindings).set({ activo: false, updatedAt: this.ctx.now() }).where(eq(sessionBindings.id, id));
    });
  }
}

export class PgTaskRepo implements TaskRepo {
  constructor(private readonly ctx: PgContext) {}

  create(input: { projectId: string; titulo: string; descripcion: string; componentIds?: string[]; revisarCambios?: boolean; usarMapa?: boolean; pedirSugerencias?: boolean; aislar?: boolean; criterios?: string; repetirCadaDias?: number | null; repetida?: boolean; plan?: TaskPlanRef }): Promise<Task> {
    return this.ctx.exec(async (db) => {
      const now = this.ctx.now();
      const top = first(await db.select({ top: max(tasks.orden) }).from(tasks).where(eq(tasks.projectId, input.projectId)))?.top ?? -1;
      return first(
        await db
          .insert(tasks)
          .values({
            id: this.ctx.newId(),
            projectId: input.projectId,
            titulo: input.titulo,
            descripcion: input.descripcion,
            estado: 'backlog',
            orden: top + 1,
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
          .returning(),
      )!;
    });
  }

  get(id: string): Promise<Task | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(tasks).where(eq(tasks.id, id))) ?? null);
  }

  listByPlans(planIds: readonly string[]): Promise<Task[]> {
    if (planIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) => db.select().from(tasks).where(inArray(tasks.planId, [...new Set(planIds)])).orderBy(asc(tasks.planId), asc(tasks.planOrden), asc(tasks.id)));
  }

  deleteUnrun(id: string): Promise<boolean> {
    return this.ctx.exec(async (db) => {
      const result = await db.delete(tasks).where(and(eq(tasks.id, id), inArray(tasks.estado, ['backlog', 'lista']), notInArray(tasks.id, db.select({ id: runs.taskId }).from(runs).where(eq(runs.taskId, id)))));
      return changesOf(result) === 1;
    });
  }

  setPlanPlace(id: string, place: { fase: string; orden: number } | null): Promise<void> {
    return this.ctx.exec(async (db) => {
      const set = place === null ? { planId: null, planFase: null, planClave: null, planOrden: null } : { planFase: place.fase, planOrden: place.orden };
      if (changesOf(await db.update(tasks).set(set).where(eq(tasks.id, id))) !== 1) throw new NotFoundError('tarea', id);
    });
  }

  listByIds(ids: readonly string[]): Promise<Task[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) => db.select().from(tasks).where(inArray(tasks.id, [...new Set(ids)])));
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
        .orderBy(asc(tasks.orden), asc(tasks.createdAt));
    });
  }

  listChangedSince(sinceMs: number, limit: number): Promise<Task[]> {
    return this.ctx.exec((db) =>
      db.select().from(tasks).where(gt(tasks.updatedAt, sinceMs)).orderBy(asc(tasks.updatedAt), asc(tasks.id)).limit(limit),
    );
  }

  update(
    id: string,
    patch: { titulo?: string; descripcion?: string; orden?: number; componentIds?: string[]; programadaAt?: number | null; promptMejorado?: string | null; revisarCambios?: boolean; usarMapa?: boolean; pedirSugerencias?: boolean; aislar?: boolean; criterios?: string; repetirCadaDias?: number | null; repetida?: boolean },
  ): Promise<Task> {
    return this.ctx.exec(async (db) => {
      const row = first(
        await db
          .update(tasks)
          .set({ ...patch, updatedAt: this.ctx.now() })
          .where(eq(tasks.id, id))
          .returning(),
      );
      if (row === undefined) throw new NotFoundError('tarea', id);
      return row;
    });
  }

  relate(ids: readonly string[]): Promise<string> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const relacionId = this.ctx.newId();
        const now = this.ctx.now();
        const previos = new Set<string>();
        for (const [index, id] of ids.entries()) {
          const current = first(await db.select().from(tasks).where(eq(tasks.id, id)));
          if (current === undefined) throw new NotFoundError('tarea', id);
          if (current.relacionId !== null && current.relacionId !== relacionId) previos.add(current.relacionId);
          await db.update(tasks).set({ relacionId, relacionOrden: index + 1, updatedAt: now }).where(eq(tasks.id, id));
        }
        // Un grupo anterior que quedó con una sola tarea ya no relaciona nada: se disuelve.
        for (const grupo of previos) await this.dissolveIfSingle(db, grupo, now);
        return relacionId;
      }),
    );
  }

  unrelate(id: string): Promise<void> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const current = first(await db.select().from(tasks).where(eq(tasks.id, id)));
        if (current === undefined) throw new NotFoundError('tarea', id);
        if (current.relacionId === null) return;
        const now = this.ctx.now();
        await db.update(tasks).set({ relacionId: null, relacionOrden: null, updatedAt: now }).where(eq(tasks.id, id));
        await this.dissolveIfSingle(db, current.relacionId, now);
      }),
    );
  }

  setArchived(id: string, archivada: boolean): Promise<Task> {
    return this.ctx.exec(async (db) => {
      const now = this.ctx.now();
      const row = first(
        await db
          .update(tasks)
          .set({ archivadaAt: archivada ? now : null, updatedAt: now })
          .where(eq(tasks.id, id))
          .returning(),
      );
      if (row === undefined) throw new NotFoundError('tarea', id);
      return row;
    });
  }

  archiveDoneBefore(cutoff: number): Promise<number> {
    return this.ctx.exec(async (db) =>
      changesOf(
        await db
          .update(tasks)
          .set({ archivadaAt: this.ctx.now(), updatedAt: this.ctx.now() }) // como setArchived: el feed de cambios (vault, avisos) lo ve
          .where(and(eq(tasks.estado, 'hecha'), isNull(tasks.archivadaAt), lt(tasks.updatedAt, cutoff))),
      ),
    );
  }

  countArchivedByProject(filter: Pick<ArchiveFilter, 'texto' | 'projectIds'>): Promise<Array<{ projectId: string; total: number }>> {
    return this.ctx.exec((db) =>
      db
        .select({ projectId: tasks.projectId, total: sql<number>`count(*)::int` })
        .from(tasks)
        .where(and(...this.archiveConditions(filter)))
        .groupBy(tasks.projectId),
    );
  }

  private archiveConditions(filter: Pick<ArchiveFilter, 'texto' | 'projectIds' | 'projectId'>) {
    // ILIKE: el LIKE de PG distingue mayúsculas (el de SQLite no); % y _ del usuario se escapan.
    const texto = filter.texto?.trim().replace(/[\\%_]/g, (c: string) => `\\${c}`);
    return [
      isNotNull(tasks.archivadaAt),
      filter.projectId === undefined ? undefined : eq(tasks.projectId, filter.projectId),
      filter.projectIds === undefined ? undefined : inArray(tasks.projectId, [...filter.projectIds]),
      texto === undefined || texto === ''
        ? undefined
        : sql`(${tasks.titulo} ILIKE ${'%' + texto + '%'} ESCAPE '\\' OR ${tasks.descripcion} ILIKE ${'%' + texto + '%'} ESCAPE '\\')`,
    ].filter((c) => c !== undefined);
  }

  listArchived(filter: ArchiveFilter): Promise<{ tasks: Task[]; total: number }> {
    return this.ctx.exec(async (db) => {
      const where = and(...this.archiveConditions(filter));
      const total = first(await db.select({ n: sql<number>`count(*)::int` }).from(tasks).where(where))?.n ?? 0;
      const rows = await db
        .select()
        .from(tasks)
        .where(where)
        .orderBy(desc(tasks.archivadaAt), desc(tasks.createdAt))
        .limit(filter.limit)
        .offset(filter.offset);
      return { tasks: rows, total };
    });
  }

  removeComponentId(projectId: string, componentId: string): Promise<number> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const affected = (await db.select().from(tasks).where(eq(tasks.projectId, projectId))).filter((t) => t.componentIds.includes(componentId));
        const now = this.ctx.now();
        for (const task of affected) {
          await db
            .update(tasks)
            .set({ componentIds: task.componentIds.filter((c) => c !== componentId), updatedAt: now })
            .where(eq(tasks.id, task.id));
        }
        return affected.length;
      }),
    );
  }

  /** Dentro de una transacción: si al grupo le queda una sola tarea, deja de ser una relación. */
  private async dissolveIfSingle(db: Parameters<Parameters<PgContext['exec']>[0]>[0], relacionId: string, now: number): Promise<void> {
    const miembros = await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.relacionId, relacionId));
    if (miembros.length === 1) {
      await db.update(tasks).set({ relacionId: null, relacionOrden: null, updatedAt: now }).where(eq(tasks.id, miembros[0]!.id));
    }
  }

  transition(id: string, to: TaskEstado): Promise<Task> {
    return this.ctx.exec(async (db) => {
      const current = first(await db.select().from(tasks).where(eq(tasks.id, id)));
      if (current === undefined) throw new NotFoundError('tarea', id);
      taskMachine.assert(current.estado, to);

      const now = this.ctx.now();
      let enqueuedAt = current.enqueuedAt;
      // Pasar de ejecutando a encolada es la CONTINUACIÓN de un pipeline: conserva su lugar en el FIFO.
      if (to === 'encolada' && current.estado !== 'ejecutando') enqueuedAt = now;
      else if (current.estado === 'encolada' && (to === 'lista' || to === 'backlog')) enqueuedAt = null;

      // Compare-and-swap sobre el estado leído: si otro actor lo cambió, no se pisa en silencio.
      const updated = first(
        await db
          .update(tasks)
          .set({ estado: to, enqueuedAt, updatedAt: now })
          .where(and(eq(tasks.id, id), eq(tasks.estado, current.estado)))
          .returning(),
      );
      if (updated === undefined) throw new StaleStateError('tarea', id, current.estado);
      return updated;
    });
  }

  listEnqueued(): Promise<Task[]> {
    return this.ctx.exec((db) =>
      db.select().from(tasks).where(eq(tasks.estado, 'encolada')).orderBy(asc(tasks.enqueuedAt), asc(tasks.createdAt)),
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

export class PgTaskCommitRepo implements TaskCommitRepo {
  constructor(private readonly ctx: PgContext) {}

  add(input: Omit<TaskCommit, 'id' | 'createdAt'>): Promise<TaskCommit> {
    return this.ctx.exec(async (db) => first(await db.insert(taskCommits).values({ ...input, id: this.ctx.newId(), createdAt: this.ctx.now() }).returning())!);
  }

  listByTask(taskId: string): Promise<TaskCommit[]> {
    return this.ctx.exec((db) => db.select().from(taskCommits).where(eq(taskCommits.taskId, taskId)).orderBy(asc(taskCommits.createdAt), asc(taskCommits.id)));
  }
}

export class PgStepRepo implements StepRepo {
  constructor(private readonly ctx: PgContext) {}

  replaceForTask(taskId: string, steps: NewStep[]): Promise<TaskStep[]> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const existing = await db.select().from(taskSteps).where(eq(taskSteps.taskId, taskId));
        const started = existing.find((s) => s.estado !== 'pendiente');
        if (started !== undefined) {
          throw new Error(`No se pueden reemplazar los pasos de la tarea ${taskId}: el paso ${started.orden} ya está "${started.estado}"`);
        }
        await db.delete(taskSteps).where(eq(taskSteps.taskId, taskId));
        if (steps.length === 0) return [];
        const rows = await db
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
          .returning();
        return rows.sort((a, b) => a.orden - b.orden);
      }),
    );
  }

  resetForTask(taskId: string): Promise<TaskStep[]> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        // Los cambios pedidos en revisiones eran sobre la ejecución anterior: empezar de nuevo los descarta.
        const existing = (await db.select().from(taskSteps).where(eq(taskSteps.taskId, taskId)).orderBy(asc(taskSteps.orden))).filter(
          (step) => step.instrucciones === null,
        );
        await db.delete(taskSteps).where(eq(taskSteps.taskId, taskId));
        if (existing.length === 0) return [];
        const rows = await db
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
          .returning();
        return rows.sort((a, b) => a.orden - b.orden);
      }),
    );
  }

  append(taskId: string, step: NewStep): Promise<TaskStep> {
    return this.ctx.exec(async (db) => {
      const top = first(await db.select({ top: max(taskSteps.orden) }).from(taskSteps).where(eq(taskSteps.taskId, taskId)))?.top ?? 0;
      return first(
        await db
          .insert(taskSteps)
          .values({
            id: this.ctx.newId(),
            taskId,
            orden: top + 1,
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
          .returning(),
      )!;
    });
  }

  resumeUnfinished(taskId: string): Promise<TaskStep[]> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const steps = await db.select().from(taskSteps).where(eq(taskSteps.taskId, taskId)).orderBy(asc(taskSteps.orden));
        const result: TaskStep[] = [];
        for (const step of steps) {
          if (step.estado === 'ok' || step.estado === 'pendiente') {
            result.push(step);
            continue;
          }
          stepMachine.assert(step.estado, 'pendiente'); // un paso "corriendo" no se puede reanudar
          // Reanudar a mano da vueltas nuevas: la persona ya miró por qué la verificación no pasaba.
          result.push(first(await db.update(taskSteps).set({ estado: 'pendiente', vueltas: 0 }).where(eq(taskSteps.id, step.id)).returning())!);
        }
        return result;
      }),
    );
  }

  setCorreccion(id: string, correccion: string | null): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(taskSteps).set({ correccion }).where(eq(taskSteps.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('paso', id);
    });
  }

  loopBack(gateId: string, targetId: string, correccion: string): Promise<TaskStep[]> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const gate = first(await db.select().from(taskSteps).where(eq(taskSteps.id, gateId)));
        if (gate === undefined) throw new NotFoundError('paso', gateId);
        const steps = await db.select().from(taskSteps).where(eq(taskSteps.taskId, gate.taskId)).orderBy(asc(taskSteps.orden));
        const target = steps.find((s) => s.id === targetId);
        if (target === undefined || target.orden >= gate.orden) throw new NotFoundError('paso', targetId);
        const result: TaskStep[] = [];
        for (const step of steps) {
          if (step.orden < target.orden || step.orden > gate.orden) {
            result.push(step);
            continue;
          }
          if (step.estado !== 'pendiente') stepMachine.assert(step.estado, 'pendiente');
          result.push(
            first(
              await db
                .update(taskSteps)
                .set({ estado: 'pendiente', ...(step.id === target.id ? { correccion } : {}), ...(step.id === gate.id ? { vueltas: gate.vueltas + 1 } : {}) })
                .where(eq(taskSteps.id, step.id))
                .returning(),
            )!,
          );
        }
        return result;
      }),
    );
  }

  listByTask(taskId: string): Promise<TaskStep[]> {
    return this.ctx.exec((db) => db.select().from(taskSteps).where(eq(taskSteps.taskId, taskId)).orderBy(asc(taskSteps.orden)));
  }

  listByTasks(taskIds: readonly string[]): Promise<TaskStep[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) =>
      db.select().from(taskSteps).where(inArray(taskSteps.taskId, [...taskIds])).orderBy(asc(taskSteps.taskId), asc(taskSteps.orden)),
    );
  }

  setSession(id: string, sessionRef: string | null): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(taskSteps).set({ sessionRef }).where(eq(taskSteps.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('paso', id);
    });
  }

  switchAgent(id: string, to: { agentId: string; modelo: string; esfuerzo: string | null; permisos: PermisoModo | null }): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(taskSteps).set({ agentId: to.agentId, modelo: to.modelo, esfuerzo: to.esfuerzo, permisos: to.permisos, sessionRef: null, fork: false }).where(eq(taskSteps.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('paso', id);
    });
  }

  setFork(id: string, fork: boolean): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(taskSteps).set({ fork }).where(eq(taskSteps.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('paso', id);
    });
  }

  transition(id: string, to: StepEstado): Promise<TaskStep> {
    return this.ctx.exec(async (db) => {
      const current = first(await db.select().from(taskSteps).where(eq(taskSteps.id, id)));
      if (current === undefined) throw new NotFoundError('paso', id);
      stepMachine.assert(current.estado, to);
      const updated = first(
        await db
          .update(taskSteps)
          .set({ estado: to })
          .where(and(eq(taskSteps.id, id), eq(taskSteps.estado, current.estado)))
          .returning(),
      );
      if (updated === undefined) throw new StaleStateError('paso', id, current.estado);
      return updated;
    });
  }
}

export class PgRunRepo implements RunRepo {
  constructor(private readonly ctx: PgContext) {}

  create(input: NewRun): Promise<Run> {
    return this.ctx.exec(async (db) =>
      first(
        await db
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
          .returning(),
      )!,
    );
  }

  get(id: string): Promise<Run | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(runs).where(eq(runs.id, id))) ?? null);
  }

  listByEstado(estado: RunEstado): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(eq(runs.estado, estado)).orderBy(asc(runs.startedAt)));
  }

  listByTask(taskId: string): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(eq(runs.taskId, taskId)).orderBy(asc(runs.startedAt)));
  }

  latestByTasks(taskIds: readonly string[]): Promise<Run[]> {
    if (taskIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec(async (db) => {
      const rows = await db.select().from(runs).where(inArray(runs.taskId, [...taskIds])).orderBy(desc(runs.startedAt));
      const latest = new Map<string, Run>();
      for (const row of rows) if (!latest.has(row.taskId)) latest.set(row.taskId, row);
      return [...latest.values()];
    });
  }

  usageSummary(range: DateRange): Promise<RunUsageRow[]> {
    return this.ctx.exec(async (db) => {
      const rows = await db
        .select({
          projectId: tasks.projectId,
          agentId: runs.agentId,
          runs: sql<number>`count(*)::int`,
          ok: sql<number>`coalesce(sum(case when ${runs.estado} = 'ok' then 1 else 0 end), 0)::int`,
          fallidos: sql<number>`coalesce(sum(case when ${runs.estado} in ('fallo', 'cancelado', 'interrumpido') then 1 else 0 end), 0)::int`,
          costoUsd: sql<number>`coalesce(sum(case when ${porSuscripcion} then null else ${runs.costoUsd} end), 0)::float8`,
          runsConCosto: sql<number>`count(case when ${porSuscripcion} then null else ${runs.costoUsd} end)::int`,
          equivalenteUsd: sql<number>`coalesce(sum(case when ${porSuscripcion} then ${runs.costoUsd} end), 0)::float8`,
          runsConEquivalente: sql<number>`count(case when ${porSuscripcion} then ${runs.costoUsd} end)::int`,
          tokensIn: sql<number>`coalesce(sum(${runs.tokensIn}), 0)::float8`,
          tokensCache: sql<number>`coalesce(sum(${runs.tokensCacheLectura}), 0)::float8`,
          tokensOut: sql<number>`coalesce(sum(${runs.tokensOut}), 0)::float8`,
          tiempoMs: sql<number>`coalesce(sum(case when ${runs.endedAt} is not null then ${runs.endedAt} - ${runs.startedAt} else 0 end), 0)::float8`,
          denegaciones: sql<number>`coalesce(sum(${runs.denegaciones}), 0)::int`,
        })
        .from(runs)
        .innerJoin(tasks, eq(runs.taskId, tasks.id))
        .where(rangeFilter(range))
        .groupBy(tasks.projectId, runs.agentId);
      return rows.map((row) => ({ ...row, tiempoMs: Math.max(0, row.tiempoMs) }));
    });
  }

  listBetween(range: DateRange): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(rangeFilter(range)).orderBy(asc(runs.startedAt), asc(runs.id)));
  }

  wallTimeSince(sinceMs: number, nowMs: number): Promise<number> {
    return this.ctx.exec(async (db) => {
      // Un run activo (sin endedAt) cuenta hasta ahora; nunca negativo si el reloj retrocede. Se suma en la base.
      const row = first(
        await db
          .select({ ms: sql<number>`coalesce(sum(greatest(0, coalesce(${runs.endedAt}, ${nowMs}::bigint) - ${runs.startedAt})), 0)::float8` })
          .from(runs)
          .where(gte(runs.startedAt, sinceMs)),
      );
      return Number(row?.ms ?? 0);
    });
  }

  compactFinishedBefore(beforeMs: number): Promise<string[]> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        const ids = (
          await db
            .select({ id: runs.id })
            .from(runs)
            .where(and(lt(runs.endedAt, beforeMs), ne(runs.estado, 'corriendo'), isNull(runs.compactadaAt)))
        ).map((r) => r.id);
        const now = this.ctx.now();
        for (let i = 0; i < ids.length; i += 500) {
          const batch = ids.slice(i, i + 500);
          await db.delete(runEvents).where(inArray(runEvents.runId, batch));
          await db.update(runs).set({ compactadaAt: now }).where(inArray(runs.id, batch));
        }
        return ids;
      }),
    );
  }

  listByProject(projectId: string, filter: ProjectRunsFilter): Promise<{ runs: Run[]; total: number }> {
    return this.ctx.exec(async (db) => {
      // ILIKE: el LIKE de PG distingue mayúsculas (el de SQLite no); % y _ del usuario se escapan.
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
          : sql`(${runs.prompt} ILIKE ${like} ESCAPE '\\' OR ${runs.resumen} ILIKE ${like} ESCAPE '\\' OR ${runs.error} ILIKE ${like} ESCAPE '\\' OR ${tasks.titulo} ILIKE ${like} ESCAPE '\\')`,
      );
      const total = first(await db.select({ n: sql<number>`count(*)::int` }).from(runs).innerJoin(tasks, eq(runs.taskId, tasks.id)).where(where))?.n ?? 0;
      const rows = await db
        .select({ run: runs })
        .from(runs)
        .innerJoin(tasks, eq(runs.taskId, tasks.id))
        .where(where)
        .orderBy(desc(runs.startedAt), desc(runs.id))
        .limit(filter.limit)
        .offset(filter.offset);
      return { runs: rows.map((r) => r.run), total };
    });
  }

  activityByProject(): Promise<ProjectActivityRow[]> {
    return this.ctx.exec(async (db) =>
      (
        await db
          .select({ projectId: tasks.projectId, ultimaAt: max(runs.startedAt), runs: sql<number>`count(*)::int` })
          .from(runs)
          .innerJoin(tasks, eq(runs.taskId, tasks.id))
          .groupBy(tasks.projectId)
      ).map((r) => ({ projectId: r.projectId, ultimaAt: Number(r.ultimaAt ?? 0), runs: Number(r.runs) })),
    );
  }

  setProcess(id: string, proc: { pid: number; procStartedAt: number }): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(runs).set({ pid: proc.pid, procStartedAt: proc.procStartedAt }).where(eq(runs.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('run', id);
    });
  }

  setSessionRef(id: string, sessionRef: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(runs).set({ sessionRef }).where(eq(runs.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('run', id);
    });
  }

  contextBySession(agentId: string): Promise<Map<string, number>> {
    return this.ctx.exec(async (db) => {
      const rows = await db
        .select({ sessionRef: runs.sessionRef, contextoTokens: runs.contextoTokens })
        .from(runs)
        .where(and(eq(runs.agentId, agentId), isNotNull(runs.sessionRef), isNotNull(runs.contextoTokens)))
        .orderBy(desc(runs.startedAt));
      const map = new Map<string, number>();
      for (const row of rows) {
        if (row.sessionRef !== null && row.contextoTokens !== null && !map.has(row.sessionRef)) map.set(row.sessionRef, row.contextoTokens);
      }
      return map;
    });
  }

  listBySession(agentId: string, sessionRef: string): Promise<Run[]> {
    return this.ctx.exec((db) => db.select().from(runs).where(and(eq(runs.agentId, agentId), eq(runs.sessionRef, sessionRef))).orderBy(asc(runs.startedAt)));
  }

  setGitBaseRef(id: string, ref: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db.update(runs).set({ gitBaseRef: ref }).where(eq(runs.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('run', id);
    });
  }

  fillFacturacion(agentId: string, facturacion: Facturacion): Promise<number> {
    return this.ctx.exec(async (db) => changesOf(await db.update(runs).set({ facturacion }).where(and(eq(runs.agentId, agentId), isNull(runs.facturacion)))));
  }

  listSinCosto(agentIds: readonly string[]): Promise<Run[]> {
    if (agentIds.length === 0) return Promise.resolve([]);
    return this.ctx.exec((db) =>
      db
        .select()
        .from(runs)
        .where(and(inArray(runs.agentId, [...agentIds]), ne(runs.estado, 'corriendo'), isNull(runs.costoUsd), isNotNull(runs.tokensIn)))
        .orderBy(asc(runs.startedAt)),
    );
  }

  setCostoCalculado(id: string, costoUsd: number): Promise<boolean> {
    return this.ctx.exec(async (db) => changesOf(await db.update(runs).set({ costoUsd }).where(and(eq(runs.id, id), isNull(runs.costoUsd)))) === 1);
  }

  addDenegacion(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      const result = await db
        .update(runs)
        .set({ denegaciones: sql`${runs.denegaciones} + 1` })
        .where(eq(runs.id, id));
      if (changesOf(result) !== 1) throw new NotFoundError('run', id);
    });
  }

  finish(id: string, to: Exclude<RunEstado, 'corriendo'>, data: RunFinish = {}): Promise<Run> {
    return this.ctx.exec(async (db) => {
      runMachine.assert('corriendo', to);
      const updated = first(
        await db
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
          .returning(),
      );
      if (updated !== undefined) return updated;

      const existing = first(await db.select({ estado: runs.estado }).from(runs).where(eq(runs.id, id)));
      if (existing === undefined) throw new NotFoundError('run', id);
      throw new StaleStateError('run', id, 'corriendo');
    });
  }
}

export class PgRunEventRepo implements RunEventRepo {
  constructor(private readonly ctx: PgContext) {}

  append(runId: string, events: NewRunEvent[]): Promise<RunEventRow[]> {
    return this.ctx.transaction(async () =>
      this.ctx.exec(async (db) => {
        if (events.length === 0) return [];
        let seq = first(await db.select({ top: max(runEvents.seq) }).from(runEvents).where(eq(runEvents.runId, runId)))?.top ?? 0;
        const now = this.ctx.now();
        // Un solo INSERT de varias filas (antes, una ida y vuelta por evento).
        const rows = events.map((event) => ({ id: this.ctx.newId(), runId, seq: (seq += 1), ts: event.ts ?? now, tipo: event.tipo, payload: event.payload }));
        return (await db.insert(runEvents).values(rows).returning()).sort((a, b) => a.seq - b.seq);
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
      return options.limit === undefined ? query : query.limit(options.limit);
    });
  }

  lastSeq(runId: string): Promise<number> {
    return this.ctx.exec(async (db) => first(await db.select({ top: max(runEvents.seq) }).from(runEvents).where(eq(runEvents.runId, runId)))?.top ?? 0);
  }
}

/** En la columna, '' significa "cualquiera"; en el dominio es null. */
const fromColumn = (value: string): string | null => (value === '' ? null : value);

export class PgPolicyRepo implements PolicyRepo {
  constructor(private readonly ctx: PgContext) {}

  upsert(input: { agentId?: string; projectId?: string; autoApprove: string[] }): Promise<Policy> {
    const agentId = input.agentId ?? '';
    const projectId = input.projectId ?? '';
    return this.ctx.exec(async (db) => {
      const row = first(
        await db
          .insert(policies)
          .values({ id: this.ctx.newId(), agentId, projectId, autoApprove: input.autoApprove })
          .onConflictDoUpdate({ target: [policies.agentId, policies.projectId], set: { autoApprove: input.autoApprove } })
          .returning(),
      )!;
      return { id: row.id, agentId: fromColumn(row.agentId), projectId: fromColumn(row.projectId), autoApprove: row.autoApprove };
    });
  }

  resolve(agentId: string, projectId: string): Promise<string[]> {
    return this.ctx.exec(async (db) => {
      const candidates = await db
        .select()
        .from(policies)
        .where(and(inArray(policies.agentId, ['', agentId]), inArray(policies.projectId, ['', projectId])));
      const score = (p: { agentId: string; projectId: string }) => (p.projectId !== '' ? 2 : 0) + (p.agentId !== '' ? 1 : 0);
      const best = candidates.sort((a, b) => score(b) - score(a))[0];
      return best?.autoApprove ?? [];
    });
  }

  remove(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      await db.delete(policies).where(eq(policies.id, id));
    });
  }

  list(): Promise<Policy[]> {
    return this.ctx.exec(async (db) =>
      (await db.select().from(policies)).map((row) => ({
        id: row.id,
        agentId: fromColumn(row.agentId),
        projectId: fromColumn(row.projectId),
        autoApprove: row.autoApprove,
      })),
    );
  }
}

export class PgRoleTemplateRepo implements RoleTemplateRepo {
  constructor(private readonly ctx: PgContext) {}

  get(rol: string): Promise<RoleTemplate | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(roleTemplates).where(eq(roleTemplates.rol, rol))) ?? null);
  }

  list(): Promise<RoleTemplate[]> {
    return this.ctx.exec(async (db) => (await db.select().from(roleTemplates).orderBy(asc(roleTemplates.rol))).sort(compareTemplates));
  }

  upsert({ rol, titulo, descripcion, plantilla }: TemplateInput): Promise<RoleTemplate> {
    return this.ctx.exec(async (db) =>
      first(
        await db
          .insert(roleTemplates)
          .values({ id: this.ctx.newId(), rol, titulo, descripcion, plantilla, updatedAt: this.ctx.now() })
          .onConflictDoUpdate({ target: roleTemplates.rol, set: { titulo, descripcion, plantilla, updatedAt: this.ctx.now() } })
          .returning(),
      )!,
    );
  }

  remove(rol: string): Promise<boolean> {
    return this.ctx.exec(async (db) => changesOf(await db.delete(roleTemplates).where(eq(roleTemplates.rol, rol))) > 0);
  }

  insertMissing(templates: readonly TemplateInput[]): Promise<number> {
    return this.ctx.exec(async (db) => {
      let inserted = 0;
      for (const template of templates) {
        inserted += changesOf(
          await db
            .insert(roleTemplates)
            .values({ id: this.ctx.newId(), ...template, updatedAt: this.ctx.now() })
            .onConflictDoNothing({ target: roleTemplates.rol }),
        );
      }
      return inserted;
    });
  }
}

export class PgSettingsRepo implements SettingsRepo {
  constructor(private readonly ctx: PgContext) {}

  get(key: string): Promise<string | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(settings).where(eq(settings.key, key)))?.value ?? null);
  }

  set(key: string, value: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } });
    });
  }

  all(): Promise<Record<string, string>> {
    return this.ctx.exec(async (db) => Object.fromEntries((await db.select().from(settings)).map((row) => [row.key, row.value])));
  }
}

export class PgAgentStateRepo implements AgentStateRepo {
  constructor(private readonly ctx: PgContext) {}

  get(agentId: string): Promise<AgentState | null> {
    return this.ctx.exec(async (db) => first(await db.select().from(agentState).where(eq(agentState.agentId, agentId))) ?? null);
  }

  list(): Promise<AgentState[]> {
    return this.ctx.exec((db) => db.select().from(agentState).orderBy(asc(agentState.agentId)));
  }

  record(agentId: string, state: AgentStateInput): Promise<AgentState> {
    return this.ctx.exec(async (db) => {
      const values = { ...state, ultimoProbeAt: this.ctx.now() };
      return first(
        await db.insert(agentState).values({ agentId, ...values }).onConflictDoUpdate({ target: agentState.agentId, set: values }).returning(),
      )!;
    });
  }
}

type ApprovalRow = typeof approvals.$inferSelect;

const toApproval = (row: ApprovalRow): Approval => ({
  id: row.id,
  runId: row.runId,
  tool: row.tool,
  payload: row.payloadJson,
  estado: row.estado,
  solicitadoAt: row.solicitadoAt,
  expiraAt: row.expiraAt,
  decididoAt: row.decididoAt,
  motivo: row.motivo,
});

export class PgApprovalRepo implements ApprovalRepo {
  constructor(private readonly ctx: PgContext) {}

  create(input: NewApproval): Promise<Approval> {
    return this.ctx.exec(async (db) =>
      toApproval(
        first(
          await db
            .insert(approvals)
            .values({
              id: this.ctx.newId(),
              runId: input.runId,
              tool: input.tool,
              payloadJson: input.payload ?? null,
              estado: 'pendiente',
              solicitadoAt: this.ctx.now(),
              expiraAt: input.expiraAt,
            })
            .returning(),
        )!,
      ),
    );
  }

  get(id: string): Promise<Approval | null> {
    return this.ctx.exec(async (db) => {
      const row = first(await db.select().from(approvals).where(eq(approvals.id, id)));
      return row === undefined ? null : toApproval(row);
    });
  }

  listPending(): Promise<Approval[]> {
    return this.ctx.exec(async (db) =>
      (await db.select().from(approvals).where(eq(approvals.estado, 'pendiente')).orderBy(asc(approvals.solicitadoAt), asc(approvals.id))).map(
        toApproval,
      ),
    );
  }

  listByRun(runId: string): Promise<Approval[]> {
    return this.ctx.exec(async (db) =>
      (await db.select().from(approvals).where(eq(approvals.runId, runId)).orderBy(asc(approvals.solicitadoAt), asc(approvals.id))).map(toApproval),
    );
  }

  decide(id: string, to: Exclude<ApprovalEstado, 'pendiente'>, motivo?: string): Promise<Approval> {
    return this.ctx.exec(async (db) => {
      const current = first(await db.select().from(approvals).where(eq(approvals.id, id)));
      if (current === undefined) throw new NotFoundError('aprobación', id);
      approvalMachine.assert(current.estado, to);
      const updated = first(
        await db
          .update(approvals)
          .set({ estado: to, decididoAt: this.ctx.now(), motivo: motivo ?? null })
          .where(and(eq(approvals.id, id), eq(approvals.estado, current.estado)))
          .returning(),
      );
      if (updated === undefined) throw new StaleStateError('aprobación', id, current.estado);
      return toApproval(updated);
    });
  }

  expirePending(filter: { runId?: string }, motivo: string): Promise<Approval[]> {
    return this.ctx.exec(async (db) => {
      const pending = await db
        .select()
        .from(approvals)
        .where(filter.runId === undefined ? eq(approvals.estado, 'pendiente') : and(eq(approvals.estado, 'pendiente'), eq(approvals.runId, filter.runId)));
      if (pending.length === 0) return [];
      const rows = await db
        .update(approvals)
        .set({ estado: 'expirado', decididoAt: this.ctx.now(), motivo })
        .where(and(eq(approvals.estado, 'pendiente'), inArray(approvals.id, pending.map((p) => p.id))))
        .returning();
      return rows.map(toApproval);
    });
  }
}

export function createPgRepos(context: PgContext): Repos {
  return {
    domains: new PgDomainRepo(context),
    projects: new PgProjectRepo(context),
    components: new PgComponentRepo(context),
    bindings: new PgBindingRepo(context),
    sessionArchive: new PgSessionArchiveRepo(context),
    sessionMemory: new PgSessionMemoryRepo(context),
    projectMaps: new PgProjectMapRepo(context),
    taskCommits: new PgTaskCommitRepo(context),
    plans: new PgPlanRepo(context),
    tasks: new PgTaskRepo(context),
    steps: new PgStepRepo(context),
    runs: new PgRunRepo(context),
    runEvents: new PgRunEventRepo(context),
    policies: new PgPolicyRepo(context),
    roleTemplates: new PgRoleTemplateRepo(context),
    settings: new PgSettingsRepo(context),
    agentStates: new PgAgentStateRepo(context),
    approvals: new PgApprovalRepo(context),
  };
}
