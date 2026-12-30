import { asc, desc, eq, and, max, ne, sql } from 'drizzle-orm';
import { NotFoundError, VERIFICATION_AGENT, type NewPlan, type NewPlanMessage, type PlanMessage, type PlanMessagePatch, type Plan, type PlanCost, type PlanPatch, type PlanRepo, type PlanVersion, type PlanVersionOrigen } from '@aisd/core';
import type { SqliteContext } from '../context';
import { planMessages, planVersions, plans, runs, tasks } from '../schema';

/** Suma de costos de una tabla que guarda `costo_usd` y `facturacion`: lo pagado y el equivalente de suscripción, aparte. */
const costColumns = (costo: typeof runs.costoUsd | typeof planMessages.costoUsd, facturacion: typeof runs.facturacion | typeof planMessages.facturacion) => ({
  costoUsd: sql<number>`coalesce(sum(case when ${facturacion} = 'suscripcion' then null else ${costo} end), 0)`.mapWith(Number),
  equivalenteUsd: sql<number>`coalesce(sum(case when ${facturacion} = 'suscripcion' then ${costo} end), 0)`.mapWith(Number),
  sinInformar: sql<number>`count(case when ${costo} is null then 1 end)`.mapWith(Number),
});

export class SqlitePlanRepo implements PlanRepo {
  constructor(private readonly ctx: SqliteContext) {}

  create(input: NewPlan): Promise<Plan> {
    return this.ctx.exec((db) =>
      db.transaction((tx) => {
        const now = this.ctx.now();
        const plan = tx
          .insert(plans)
          .values({ ...input, id: this.ctx.newId(), estado: 'borrador', version: 1, createdAt: now, updatedAt: now })
          .returning()
          .get();
        tx.insert(planVersions).values({ id: this.ctx.newId(), planId: plan.id, numero: 1, contenido: input.contenido, origen: 'manual', createdAt: now }).run();
        return plan;
      }),
    );
  }

  get(id: string): Promise<Plan | null> {
    return this.ctx.exec((db) => db.select().from(plans).where(eq(plans.id, id)).get() ?? null);
  }

  list(filter: { projectId?: string } = {}): Promise<Plan[]> {
    return this.ctx.exec((db) =>
      db
        .select()
        .from(plans)
        .where(filter.projectId === undefined ? undefined : eq(plans.projectId, filter.projectId))
        .orderBy(desc(plans.updatedAt), desc(plans.id))
        .all(),
    );
  }

  update(id: string, patch: PlanPatch): Promise<Plan> {
    return this.ctx.exec((db) => {
      const row = db.update(plans).set({ ...patch, updatedAt: this.ctx.now() }).where(eq(plans.id, id)).returning().get();
      if (row === undefined) throw new NotFoundError('plan', id);
      return row;
    });
  }

  remove(id: string): Promise<void> {
    return this.ctx.exec((db) => {
      if (db.delete(plans).where(eq(plans.id, id)).run().changes !== 1) throw new NotFoundError('plan', id);
    });
  }

  addVersion(input: { planId: string; numero: number; contenido: Plan['contenido']; origen: PlanVersionOrigen }): Promise<PlanVersion> {
    return this.ctx.exec((db) => db.insert(planVersions).values({ ...input, id: this.ctx.newId(), createdAt: this.ctx.now() }).returning().get());
  }

  listVersions(planId: string): Promise<PlanVersion[]> {
    return this.ctx.exec((db) => db.select().from(planVersions).where(eq(planVersions.planId, planId)).orderBy(desc(planVersions.numero), asc(planVersions.id)).all());
  }

  getVersion(planId: string, numero: number): Promise<PlanVersion | null> {
    return this.ctx.exec((db) => db.select().from(planVersions).where(and(eq(planVersions.planId, planId), eq(planVersions.numero, numero))).get() ?? null);
  }

  addMessage(input: NewPlanMessage): Promise<PlanMessage> {
    return this.ctx.exec((db) => {
      // Siempre después del último: el mensaje y su respuesta se crean en el mismo milisegundo y el id no desempata.
      const ultimo = db.select({ at: max(planMessages.createdAt) }).from(planMessages).where(eq(planMessages.planId, input.planId)).get()?.at ?? 0;
      return db.insert(planMessages).values({ ...input, id: this.ctx.newId(), createdAt: Math.max(this.ctx.now(), ultimo + 1) }).returning().get();
    });
  }

  updateMessage(id: string, patch: PlanMessagePatch): Promise<PlanMessage> {
    return this.ctx.exec((db) => {
      const row = db.update(planMessages).set(patch).where(eq(planMessages.id, id)).returning().get();
      if (row === undefined) throw new NotFoundError('mensaje', id);
      return row;
    });
  }

  listMessages(planId: string): Promise<PlanMessage[]> {
    return this.ctx.exec((db) => db.select().from(planMessages).where(eq(planMessages.planId, planId)).orderBy(asc(planMessages.createdAt), asc(planMessages.id)).all());
  }

  isThinking(planId: string): Promise<boolean> {
    return this.ctx.exec((db) => db.select({ id: planMessages.id }).from(planMessages).where(and(eq(planMessages.planId, planId), eq(planMessages.estado, 'pensando'))).limit(1).get() !== undefined);
  }

  interruptThinking(): Promise<number> {
    return this.ctx.exec((db) => db.update(planMessages).set({ estado: 'interrumpido', aviso: 'El servidor se detuvo mientras respondía.', endedAt: this.ctx.now() }).where(eq(planMessages.estado, 'pensando')).run().changes);
  }

  cost(planId: string): Promise<PlanCost> {
    return this.ctx.exec((db) => {
      // Una verificación no usa modelo: no tener costo no es que falte.
      const { sinInformar: deTareas, ...tareas } = db.select(costColumns(runs.costoUsd, runs.facturacion)).from(runs).innerJoin(tasks, eq(runs.taskId, tasks.id)).where(and(eq(tasks.planId, planId), ne(runs.agentId, VERIFICATION_AGENT), ne(runs.estado, 'corriendo'))).get()!;
      const { sinInformar: deMensajes, ...conversacion } = db.select(costColumns(planMessages.costoUsd, planMessages.facturacion)).from(planMessages).where(and(eq(planMessages.planId, planId), eq(planMessages.autor, 'planificador'), ne(planMessages.estado, 'pensando'))).get()!;
      return { tareas, conversacion, sinInformar: deTareas + deMensajes };
    });
  }
}
