import { and, asc, eq, inArray } from 'drizzle-orm';
import { compareTemplates, type AgentState, type AgentStateInput, type AgentStateRepo, type Policy, type PolicyRepo, type RoleTemplate, type RoleTemplateRepo, type SettingsRepo, type TemplateInput } from '@aisd/core';
import type { SqliteContext } from '../context';
import { agentState, policies, roleTemplates, settings } from '../schema';

/** En la columna, '' significa "cualquiera"; en el dominio es null. */
const fromColumn = (value: string): string | null => (value === '' ? null : value);

export class SqlitePolicyRepo implements PolicyRepo {
  constructor(private readonly ctx: SqliteContext) {}

  upsert(input: { agentId?: string; projectId?: string; autoApprove: string[] }): Promise<Policy> {
    const agentId = input.agentId ?? '';
    const projectId = input.projectId ?? '';
    return this.ctx.exec((db) => {
      const row = db
        .insert(policies)
        .values({ id: this.ctx.newId(), agentId, projectId, autoApprove: input.autoApprove })
        .onConflictDoUpdate({ target: [policies.agentId, policies.projectId], set: { autoApprove: input.autoApprove } })
        .returning()
        .get();
      return { id: row.id, agentId: fromColumn(row.agentId), projectId: fromColumn(row.projectId), autoApprove: row.autoApprove };
    });
  }

  resolve(agentId: string, projectId: string): Promise<string[]> {
    return this.ctx.exec((db) => {
      const candidates = db
        .select()
        .from(policies)
        .where(and(inArray(policies.agentId, ['', agentId]), inArray(policies.projectId, ['', projectId])))
        .all();
      // Especificidad: agente+proyecto (3) > solo proyecto (2) > solo agente (1) > global (0).
      const score = (p: { agentId: string; projectId: string }) => (p.projectId !== '' ? 2 : 0) + (p.agentId !== '' ? 1 : 0);
      const best = candidates.sort((a, b) => score(b) - score(a))[0];
      return best?.autoApprove ?? [];
    });
  }

  remove(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      db.delete(policies).where(eq(policies.id, id)).run();
    });
  }

  list(): Promise<Policy[]> {
    return this.ctx.exec((db) =>
      db
        .select()
        .from(policies)
        .all()
        .map((row) => ({ id: row.id, agentId: fromColumn(row.agentId), projectId: fromColumn(row.projectId), autoApprove: row.autoApprove })),
    );
  }
}

export class SqliteRoleTemplateRepo implements RoleTemplateRepo {
  constructor(private readonly ctx: SqliteContext) {}

  get(rol: string): Promise<RoleTemplate | null> {
    return this.ctx.exec((db) => db.select().from(roleTemplates).where(eq(roleTemplates.rol, rol)).get() ?? null);
  }

  list(): Promise<RoleTemplate[]> {
    return this.ctx.exec((db) => db.select().from(roleTemplates).orderBy(asc(roleTemplates.rol)).all().sort(compareTemplates));
  }

  upsert({ rol, titulo, descripcion, plantilla }: TemplateInput): Promise<RoleTemplate> {
    return this.ctx.exec((db) =>
      db
        .insert(roleTemplates)
        .values({ id: this.ctx.newId(), rol, titulo, descripcion, plantilla, updatedAt: this.ctx.now() })
        .onConflictDoUpdate({ target: roleTemplates.rol, set: { titulo, descripcion, plantilla, updatedAt: this.ctx.now() } })
        .returning()
        .get(),
    );
  }

  remove(rol: string): Promise<boolean> {
    return this.ctx.exec((db) => db.delete(roleTemplates).where(eq(roleTemplates.rol, rol)).run().changes > 0);
  }

  insertMissing(templates: readonly TemplateInput[]): Promise<number> {
    return this.ctx.exec((db) => {
      let inserted = 0;
      for (const template of templates) {
        inserted += db
          .insert(roleTemplates)
          .values({ id: this.ctx.newId(), ...template, updatedAt: this.ctx.now() })
          .onConflictDoNothing({ target: roleTemplates.rol })
          .run().changes;
      }
      return inserted;
    });
  }
}

export class SqliteSettingsRepo implements SettingsRepo {
  constructor(private readonly ctx: SqliteContext) {}

  get(key: string): Promise<string | null> {
    return this.ctx.exec((db) => db.select().from(settings).where(eq(settings.key, key)).get()?.value ?? null);
  }

  set(key: string, value: string): Promise<void> {
    return this.ctx.exec((db) => {
      db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
    });
  }

  all(): Promise<Record<string, string>> {
    return this.ctx.exec((db) => Object.fromEntries(db.select().from(settings).all().map((row) => [row.key, row.value])));
  }
}

export class SqliteAgentStateRepo implements AgentStateRepo {
  constructor(private readonly ctx: SqliteContext) {}

  get(agentId: string): Promise<AgentState | null> {
    return this.ctx.exec((db) => db.select().from(agentState).where(eq(agentState.agentId, agentId)).get() ?? null);
  }

  list(): Promise<AgentState[]> {
    return this.ctx.exec((db) => db.select().from(agentState).orderBy(asc(agentState.agentId)).all());
  }

  record(agentId: string, state: AgentStateInput): Promise<AgentState> {
    return this.ctx.exec((db) => {
      const values = { ...state, ultimoProbeAt: this.ctx.now() };
      return db.insert(agentState).values({ agentId, ...values }).onConflictDoUpdate({ target: agentState.agentId, set: values }).returning().get();
    });
  }
}
