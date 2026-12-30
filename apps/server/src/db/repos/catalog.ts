import { and, asc, desc, eq, max } from 'drizzle-orm';
import { NotFoundError } from '@aisd/core';
import type {
  BindingRepo,
  SessionArchiveRepo,
  ComponentRepo,
  Domain,
  DomainRepo,
  Project,
  ProjectComponent,
  ProjectMap,
  ProjectMapInput,
  ProjectMapRepo,
  ProjectRepo,
  SessionBinding,
  SessionMemory,
  SessionMemoryInput,
  SessionMemoryRepo,
} from '@aisd/core';
import type { SqliteContext } from '../context';
import { components, domains, projectMaps, projects, sessionArchive, sessionBindings, sessionMemory } from '../schema';

export class SqliteDomainRepo implements DomainRepo {
  constructor(private readonly ctx: SqliteContext) {}

  list(): Promise<Domain[]> {
    return this.ctx.exec((db) => db.select().from(domains).orderBy(asc(domains.orden), asc(domains.nombre)).all());
  }

  get(id: string): Promise<Domain | null> {
    return this.ctx.exec((db) => db.select().from(domains).where(eq(domains.id, id)).get() ?? null);
  }

  findByNombre(nombre: string): Promise<Domain | null> {
    return this.ctx.exec((db) => db.select().from(domains).where(eq(domains.nombre, nombre)).get() ?? null);
  }

  update(id: string, patch: { nombre?: string; color?: string }): Promise<Domain> {
    return this.ctx.exec((db) => {
      const row = Object.keys(patch).length === 0 ? db.select().from(domains).where(eq(domains.id, id)).get() : db.update(domains).set(patch).where(eq(domains.id, id)).returning().get();
      if (row === undefined) throw new NotFoundError('dominio', id);
      return row;
    });
  }

  delete(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      db.delete(domains).where(eq(domains.id, id)).run();
    });
  }

  create(input: { nombre: string; color: string; orden?: number }): Promise<Domain> {
    return this.ctx.exec((db) => {
      const orden = input.orden ?? (db.select({ top: max(domains.orden) }).from(domains).get()?.top ?? -1) + 1;
      return db
        .insert(domains)
        .values({ id: this.ctx.newId(), nombre: input.nombre, color: input.color, orden })
        .returning()
        .get();
    });
  }
}

export class SqliteProjectRepo implements ProjectRepo {
  constructor(private readonly ctx: SqliteContext) {}

  list(domainId?: string): Promise<Project[]> {
    return this.ctx.exec((db) => {
      const query = db.select().from(projects);
      const rows = domainId === undefined ? query : query.where(eq(projects.domainId, domainId));
      return rows.orderBy(asc(projects.nombre)).all();
    });
  }

  get(id: string): Promise<Project | null> {
    return this.ctx.exec((db) => db.select().from(projects).where(eq(projects.id, id)).get() ?? null);
  }

  findByNombre(domainId: string, nombre: string): Promise<Project | null> {
    return this.ctx.exec(
      (db) =>
        db
          .select()
          .from(projects)
          .where(and(eq(projects.domainId, domainId), eq(projects.nombre, nombre)))
          .get() ?? null,
    );
  }

  create(input: { domainId: string; nombre: string; descripcion?: string }): Promise<Project> {
    return this.ctx.exec((db) =>
      db
        .insert(projects)
        .values({
          id: this.ctx.newId(),
          domainId: input.domainId,
          nombre: input.nombre,
          descripcion: input.descripcion ?? null,
          createdAt: this.ctx.now(),
        })
        .returning()
        .get(),
    );
  }

  update(id: string, patch: { nombre?: string; descripcion?: string | null; domainId?: string }): Promise<Project> {
    return this.ctx.exec((db) => {
      const row = Object.keys(patch).length === 0 ? db.select().from(projects).where(eq(projects.id, id)).get() : db.update(projects).set(patch).where(eq(projects.id, id)).returning().get();
      if (row === undefined) throw new NotFoundError('proyecto', id);
      return row;
    });
  }

  delete(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      db.delete(projects).where(eq(projects.id, id)).run();
    });
  }
}

export class SqliteComponentRepo implements ComponentRepo {
  constructor(private readonly ctx: SqliteContext) {}

  listByProject(projectId: string): Promise<ProjectComponent[]> {
    return this.ctx.exec((db) =>
      db.select().from(components).where(eq(components.projectId, projectId)).orderBy(asc(components.nombre)).all(),
    );
  }

  findByNombre(projectId: string, nombre: string): Promise<ProjectComponent | null> {
    return this.ctx.exec(
      (db) =>
        db
          .select()
          .from(components)
          .where(and(eq(components.projectId, projectId), eq(components.nombre, nombre)))
          .get() ?? null,
    );
  }

  create(input: Parameters<ComponentRepo['create']>[0]): Promise<ProjectComponent> {
    return this.ctx.exec((db) =>
      db
        .insert(components)
        .values({ id: this.ctx.newId(), projectId: input.projectId, nombre: input.nombre, tipo: input.tipo, cwd: input.cwd, url: input.url ?? null, verificacion: input.verificacion ?? null })
        .returning()
        .get(),
    );
  }

  get(id: string): Promise<ProjectComponent | null> {
    return this.ctx.exec((db) => db.select().from(components).where(eq(components.id, id)).get() ?? null);
  }

  update(id: string, patch: Parameters<ComponentRepo['update']>[1]): Promise<ProjectComponent> {
    return this.ctx.exec((db) => {
      const row = Object.keys(patch).length === 0 ? db.select().from(components).where(eq(components.id, id)).get() : db.update(components).set(patch).where(eq(components.id, id)).returning().get();
      if (row === undefined) throw new NotFoundError('componente', id);
      return row;
    });
  }

  delete(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      db.delete(components).where(eq(components.id, id)).run();
    });
  }
}

export class SqliteSessionArchiveRepo implements SessionArchiveRepo {
  constructor(private readonly ctx: SqliteContext) {}

  listRefs(agentId: string): Promise<string[]> {
    return this.ctx.exec((db) =>
      db
        .select({ sessionRef: sessionArchive.sessionRef })
        .from(sessionArchive)
        .where(eq(sessionArchive.agentId, agentId))
        .all()
        .map((row) => row.sessionRef),
    );
  }

  setArchived(agentId: string, sessionRef: string, archivada: boolean): Promise<void> {
    return this.ctx.exec((db) => {
      if (archivada) {
        db.insert(sessionArchive)
          .values({ id: this.ctx.newId(), agentId, sessionRef, archivadoAt: this.ctx.now() })
          .onConflictDoNothing()
          .run();
      } else {
        db.delete(sessionArchive)
          .where(and(eq(sessionArchive.agentId, agentId), eq(sessionArchive.sessionRef, sessionRef)))
          .run();
      }
    });
  }
}

export class SqliteSessionMemoryRepo implements SessionMemoryRepo {
  constructor(private readonly ctx: SqliteContext) {}

  get(agentId: string, sessionRef: string): Promise<SessionMemory | null> {
    return this.ctx.exec(
      (db) => db.select().from(sessionMemory).where(and(eq(sessionMemory.agentId, agentId), eq(sessionMemory.sessionRef, sessionRef))).get() ?? null,
    );
  }

  save(input: SessionMemoryInput): Promise<SessionMemory> {
    return this.ctx.exec((db) => {
      const { agentId, sessionRef, ...rest } = input;
      const values = { ...rest, actualizadaAt: this.ctx.now() };
      return db
        .insert(sessionMemory)
        .values({ id: this.ctx.newId(), agentId, sessionRef, ...values })
        .onConflictDoUpdate({ target: [sessionMemory.agentId, sessionMemory.sessionRef], set: values })
        .returning()
        .get();
    });
  }

  listByProject(projectId: string, limit: number): Promise<SessionMemory[]> {
    return this.ctx.exec((db) =>
      db.select().from(sessionMemory).where(eq(sessionMemory.projectId, projectId)).orderBy(desc(sessionMemory.actualizadaAt), asc(sessionMemory.id)).limit(limit).all(),
    );
  }

  savedAtByAgent(agentId: string): Promise<Map<string, number>> {
    return this.ctx.exec(
      (db) =>
        new Map(
          db
            .select({ sessionRef: sessionMemory.sessionRef, actualizadaAt: sessionMemory.actualizadaAt })
            .from(sessionMemory)
            .where(eq(sessionMemory.agentId, agentId))
            .all()
            .map((row) => [row.sessionRef, row.actualizadaAt]),
        ),
    );
  }
}

export class SqliteBindingRepo implements BindingRepo {
  constructor(private readonly ctx: SqliteContext) {}

  activeFor(agentId: string, projectId: string): Promise<SessionBinding | null> {
    return this.ctx.exec(
      (db) =>
        db
          .select()
          .from(sessionBindings)
          .where(
            and(
              eq(sessionBindings.agentId, agentId),
              eq(sessionBindings.projectId, projectId),
              eq(sessionBindings.activo, true),
            ),
          )
          .get() ?? null,
    );
  }

  listActive(): Promise<SessionBinding[]> {
    return this.ctx.exec((db) =>
      db.select().from(sessionBindings).where(eq(sessionBindings.activo, true)).orderBy(asc(sessionBindings.updatedAt)).all(),
    );
  }

  get(id: string): Promise<SessionBinding | null> {
    return this.ctx.exec((db) => db.select().from(sessionBindings).where(eq(sessionBindings.id, id)).get() ?? null);
  }

  listByProject(projectId: string): Promise<SessionBinding[]> {
    return this.ctx.exec((db) =>
      db.select().from(sessionBindings).where(eq(sessionBindings.projectId, projectId)).orderBy(asc(sessionBindings.updatedAt)).all(),
    );
  }

  bind(input: Parameters<BindingRepo['bind']>[0]): Promise<SessionBinding> {
    return this.ctx.exec((db) =>
      // Dos escrituras que deben ser atómicas: desactivar el anterior e insertar el nuevo.
      db.transaction((tx) => {
        const now = this.ctx.now();
        tx.update(sessionBindings)
          .set({ activo: false, updatedAt: now })
          .where(
            and(
              eq(sessionBindings.agentId, input.agentId),
              eq(sessionBindings.projectId, input.projectId),
              eq(sessionBindings.activo, true),
            ),
          )
          .run();
        return tx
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
          .returning()
          .get();
      }),
    );
  }

  deactivate(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      db.update(sessionBindings).set({ activo: false, updatedAt: this.ctx.now() }).where(eq(sessionBindings.id, id)).run();
    });
  }
}

export class SqliteProjectMapRepo implements ProjectMapRepo {
  constructor(private readonly ctx: SqliteContext) {}

  get(componentId: string): Promise<ProjectMap | null> {
    return this.ctx.exec((db) => db.select().from(projectMaps).where(eq(projectMaps.componentId, componentId)).get() ?? null);
  }

  listByProject(projectId: string): Promise<ProjectMap[]> {
    return this.ctx.exec((db) => db.select().from(projectMaps).where(eq(projectMaps.projectId, projectId)).orderBy(asc(projectMaps.generadaAt), asc(projectMaps.id)).all());
  }

  save(input: ProjectMapInput): Promise<ProjectMap> {
    return this.ctx.exec((db) => {
      const { componentId, ...rest } = input;
      const values = { ...rest, generadaAt: this.ctx.now() };
      return db
        .insert(projectMaps)
        .values({ id: this.ctx.newId(), componentId, ...values })
        .onConflictDoUpdate({ target: projectMaps.componentId, set: values })
        .returning()
        .get();
    });
  }
}
