import { and, asc, eq, inArray } from 'drizzle-orm';
import { NotFoundError, StaleStateError, approvalMachine, type Approval, type ApprovalEstado, type ApprovalRepo, type NewApproval } from '@aisd/core';
import type { SqliteContext } from '../context';
import { approvals } from '../schema';

type Row = typeof approvals.$inferSelect;

const toApproval = (row: Row): Approval => ({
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

export class SqliteApprovalRepo implements ApprovalRepo {
  constructor(private readonly ctx: SqliteContext) {}

  create(input: NewApproval): Promise<Approval> {
    return this.ctx.exec((db) =>
      toApproval(
        db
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
          .returning()
          .get(),
      ),
    );
  }

  get(id: string): Promise<Approval | null> {
    return this.ctx.exec((db) => {
      const row = db.select().from(approvals).where(eq(approvals.id, id)).get();
      return row === undefined ? null : toApproval(row);
    });
  }

  listPending(): Promise<Approval[]> {
    return this.ctx.exec((db) => db.select().from(approvals).where(eq(approvals.estado, 'pendiente')).orderBy(asc(approvals.solicitadoAt), asc(approvals.id)).all().map(toApproval));
  }

  listByRun(runId: string): Promise<Approval[]> {
    return this.ctx.exec((db) => db.select().from(approvals).where(eq(approvals.runId, runId)).orderBy(asc(approvals.solicitadoAt), asc(approvals.id)).all().map(toApproval));
  }

  decide(id: string, to: Exclude<ApprovalEstado, 'pendiente'>, motivo?: string): Promise<Approval> {
    return this.ctx.exec((db) => {
      const current = db.select().from(approvals).where(eq(approvals.id, id)).get();
      if (current === undefined) throw new NotFoundError('aprobación', id);
      approvalMachine.assert(current.estado, to);
      // Compare-and-swap: si otro actor (el temporizador de expiración, otra pestaña) ya la resolvió, no se pisa.
      const updated = db
        .update(approvals)
        .set({ estado: to, decididoAt: this.ctx.now(), motivo: motivo ?? null })
        .where(and(eq(approvals.id, id), eq(approvals.estado, current.estado)))
        .returning()
        .get();
      if (updated === undefined) throw new StaleStateError('aprobación', id, current.estado);
      return toApproval(updated);
    });
  }

  expirePending(filter: { runId?: string }, motivo: string): Promise<Approval[]> {
    return this.ctx.exec((db) => {
      const pending = db
        .select()
        .from(approvals)
        .where(filter.runId === undefined ? eq(approvals.estado, 'pendiente') : and(eq(approvals.estado, 'pendiente'), eq(approvals.runId, filter.runId)))
        .all();
      if (pending.length === 0) return [];
      return db
        .update(approvals)
        .set({ estado: 'expirado', decididoAt: this.ctx.now(), motivo })
        .where(and(eq(approvals.estado, 'pendiente'), inArray(approvals.id, pending.map((p) => p.id))))
        .returning()
        .all()
        .map(toApproval);
    });
  }
}

