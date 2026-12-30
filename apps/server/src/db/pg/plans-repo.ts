import { and, asc, desc, eq, max, ne, sql } from 'drizzle-orm';
import { NotFoundError, VERIFICATION_AGENT, type NewPlan, type NewPlanMessage, type PlanMessage, type PlanMessagePatch, type Plan, type PlanCost, type PlanPatch, type PlanRepo, type PlanVersion, type PlanVersionOrigen } from '@aisd/core';
import { changesOf, type PgContext } from './context';
import { planMessages, planVersions, plans, runs, tasks } from './schema';

/** Suma de costos de una tabla que guarda `costo_usd` y `facturacion`: lo pagado y el equivalente de suscripción, aparte. */
const costColumns = (costo: typeof runs.costoUsd | typeof planMessages.costoUsd, facturacion: typeof runs.facturacion | typeof planMessages.facturacion) => ({
  costoUsd: sql<number>`coalesce(sum(case when ${facturacion} = 'suscripcion' then null else ${costo} end), 0)`.mapWith(Number),
  equivalenteUsd: sql<number>`coalesce(sum(case when ${facturacion} = 'suscripcion' then ${costo} end), 0)`.mapWith(Number),
  sinInformar: sql<number>`count(case when ${costo} is null then 1 end)`.mapWith(Number),
});

export class PgPlanRepo implements PlanRepo {
  constructor(private readonly ctx: PgContext) {}

  create(input: NewPlan): Promise<Plan> {
    return this.ctx.exec((db) =>
      db.transaction(async (tx) => {
        const now = this.ctx.now();
        const [plan] = await tx
          .insert(plans)
          .values({ ...input, id: this.ctx.newId(), estado: 'borrador', version: 1, createdAt: now, updatedAt: now })
          .returning();
        await tx.insert(planVersions).values({ id: this.ctx.newId(), planId: plan!.id, numero: 1, contenido: input.contenido, origen: 'manual', createdAt: now });
        return plan!;
      }),
    );
  }

  get(id: string): Promise<Plan | null> {
    return this.ctx.exec(async (db) => (await db.select().from(plans).where(eq(plans.id, id)))[0] ?? null);
  }

  list(filter: { projectId?: string } = {}): Promise<Plan[]> {
    return this.ctx.exec((db) =>
      db
        .select()
        .from(plans)
        .where(filter.projectId === undefined ? undefined : eq(plans.projectId, filter.projectId))
        .orderBy(desc(plans.updatedAt), desc(plans.id)),
    );
  }

  update(id: string, patch: PlanPatch): Promise<Plan> {
    return this.ctx.exec(async (db) => {
      const [row] = await db.update(plans).set({ ...patch, updatedAt: this.ctx.now() }).where(eq(plans.id, id)).returning();
      if (row === undefined) throw new NotFoundError('plan', id);
      return row;
    });
  }

  remove(id: string): Promise<void> {
    return this.ctx.exec(async (db) => {
      if (changesOf(await db.delete(plans).where(eq(plans.id, id))) !== 1) throw new NotFoundError('plan', id);
    });
  }

  addVersion(input: { planId: string; numero: number; contenido: Plan['contenido']; origen: PlanVersionOrigen }): Promise<PlanVersion> {
    return this.ctx.exec(async (db) => (await db.insert(planVersions).values({ ...input, id: this.ctx.newId(), createdAt: this.ctx.now() }).returning())[0]!);
  }

  listVersions(planId: string): Promise<PlanVersion[]> {
    return this.ctx.exec((db) => db.select().from(planVersions).where(eq(planVersions.planId, planId)).orderBy(desc(planVersions.numero), asc(planVersions.id)));
  }

  getVersion(planId: string, numero: number): Promise<PlanVersion | null> {
    return this.ctx.exec(async (db) => (await db.select().from(planVersions).where(and(eq(planVersions.planId, planId), eq(planVersions.numero, numero))))[0] ?? null);
  }

  addMessage(input: NewPlanMessage): Promise<PlanMessage> {
    return this.ctx.exec(async (db) => {
      // Siempre después del último: el mensaje y su respuesta se crean en el mismo milisegundo y el id no desempata.
      const ultimo = (await db.select({ at: max(planMessages.createdAt) }).from(planMessages).where(eq(planMessages.planId, input.planId)))[0]?.at ?? 0;
      return (await db.insert(planMessages).values({ ...input, id: this.ctx.newId(), createdAt: Math.max(this.ctx.now(), Number(ultimo) + 1) }).returning())[0]!;
    });
  }

  updateMessage(id: string, patch: PlanMessagePatch): Promise<PlanMessage> {
    return this.ctx.exec(async (db) => {
      const [row] = await db.update(planMessages).set(patch).where(eq(planMessages.id, id)).returning();
      if (row === undefined) throw new NotFoundError('mensaje', id);
      return row;
    });
  }

  listMessages(planId: string): Promise<PlanMessage[]> {
    return this.ctx.exec((db) => db.select().from(planMessages).where(eq(planMessages.planId, planId)).orderBy(asc(planMessages.createdAt), asc(planMessages.id)));
  }

  isThinking(planId: string): Promise<boolean> {
    return this.ctx.exec(async (db) => (await db.select({ id: planMessages.id }).from(planMessages).where(and(eq(planMessages.planId, planId), eq(planMessages.estado, 'pensando'))).limit(1)).length > 0);
  }

  interruptThinking(): Promise<number> {
    return this.ctx.exec(async (db) => changesOf(await db.update(planMessages).set({ estado: 'interrumpido', aviso: 'El servidor se detuvo mientras respondía.', endedAt: this.ctx.now() }).where(eq(planMessages.estado, 'pensando'))));
  }

  cost(planId: string): Promise<PlanCost> {
    return this.ctx.exec(async (db) => {
      // Una verificación no usa modelo: no tener costo no es que falte.
      const { sinInformar: deTareas, ...tareas } = (await db.select(costColumns(runs.costoUsd, runs.facturacion)).from(runs).innerJoin(tasks, eq(runs.taskId, tasks.id)).where(and(eq(tasks.planId, planId), ne(runs.agentId, VERIFICATION_AGENT), ne(runs.estado, 'corriendo'))))[0]!;
      const { sinInformar: deMensajes, ...conversacion } = (await db.select(costColumns(planMessages.costoUsd, planMessages.facturacion)).from(planMessages).where(and(eq(planMessages.planId, planId), eq(planMessages.autor, 'planificador'), ne(planMessages.estado, 'pensando'))))[0]!;
      return { tareas, conversacion, sinInformar: deTareas + deMensajes };
    });
  }
}
