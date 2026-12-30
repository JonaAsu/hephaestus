import {
  InvalidTransitionError,
  NotFoundError,
  StaleStateError,
  type Approval,
  type ApprovalView,
  type Logger,
  type PermissionAsk,
  type PermissionReply,
  type RunEvent,
  type UnitOfWork,
} from '@aisd/core';
import type { RunEventBus } from '../events/bus';
import type { SettingsService } from './settings-service';
import { ConflictError } from './errors';

/** Tope de lo que se guarda y se le muestra a la persona de la entrada de una herramienta (p. ej. el contenido de un Write). */
const MAX_PREVIEW_CHARS = 20_000;

/** Solicitudes simultáneas por run: un agente que inunda de pedidos no debe llenar la base ni la pantalla. */
export const MAX_PENDING_PER_RUN = 20;

export interface ApprovalServiceDeps {
  uow: UnitOfWork;
  bus: RunEventBus;
  settings: SettingsService;
  logger: Logger;
  now?: () => number;
  /** Se registró una solicitud y un agente quedó esperando (para avisar afuera). No debe lanzar ni bloquear. */
  onRequested?: (approval: Approval) => void;
}

interface Waiter {
  runId: string;
  timer: NodeJS.Timeout;
  resolve: (reply: PermissionReply) => void;
}

/** Entrada de una herramienta acotada para guardarla y mostrarla: un archivo entero no debe viajar por la API. */
export function previewInput(input: unknown): unknown {
  if (input === undefined) return undefined;
  const text = JSON.stringify(input);
  if (text === undefined || text.length <= MAX_PREVIEW_CHARS) return input;
  return { _truncado: true, vista: `${text.slice(0, MAX_PREVIEW_CHARS)}…`, caracteres: text.length };
}

/**
 * Permisos interactivos: cuando un agente quiere usar una herramienta que ninguna política auto-aprueba, se deja
 * constancia (base de datos + evento del run), se le avisa a la persona y el agente espera la respuesta.
 *
 * Reglas (del plan, §7.11):
 *  - denegada o vencida ⇒ al agente se le responde *deny* y **el run continúa**; se cuenta en `runs.denegaciones`
 *    y, al terminar, la tarea va a Revisión en lugar de Hecha;
 *  - vence sola tras `aprobacionExpiraSeg`;
 *  - si el run se cancela o termina, toda solicitud pendiente pasa a `expirado` y el agente deja de esperar;
 *  - tras un crash, todo lo pendiente es huérfano (el agente murió con el servidor) y pasa a `expirado`.
 */
export class ApprovalService {
  private readonly waiters = new Map<string, Waiter>();

  constructor(private readonly deps: ApprovalServiceDeps) {}

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Cuántos agentes están esperando una respuesta ahora mismo. */
  get waiting(): number {
    return this.waiters.size;
  }

  /** Pide permiso en nombre de un run y espera la respuesta (o el vencimiento). Nunca rechaza. */
  async request(runId: string, ask: PermissionAsk): Promise<PermissionReply> {
    const { uow, settings, logger } = this.deps;
    const waitingForRun = [...this.waiters.values()].filter((w) => w.runId === runId).length;
    if (waitingForRun >= MAX_PENDING_PER_RUN) {
      logger.warn({ runId, tool: ask.tool }, 'demasiadas solicitudes de permiso pendientes en el run; se deniega');
      return { decision: 'denegar', motivo: `Hay demasiadas solicitudes de permiso pendientes (${MAX_PENDING_PER_RUN}).` };
    }
    try {
      const { aprobacionExpiraSeg } = await settings.get();
      const approval = await uow.repos.approvals.create({
        runId,
        tool: ask.tool,
        payload: { detalle: ask.detalle, input: previewInput(ask.input) },
        expiraAt: this.now() + aprobacionExpiraSeg * 1000,
      });
      await this.emit(runId, { tipo: 'permiso', solicitud: { id: approval.id, tool: ask.tool, detalle: ask.detalle } });
      try {
        this.deps.onRequested?.(approval);
      } catch (error) {
        logger.warn({ err: error, runId }, 'no se pudo avisar de la solicitud de permiso');
      }

      return await new Promise<PermissionReply>((resolve) => {
        const timer = setTimeout(
          () => void this.finalize(approval.id, 'expirado', `La solicitud venció sin respuesta (${aprobacionExpiraSeg} s).`, true).catch(() => undefined),
          aprobacionExpiraSeg * 1000,
        );
        timer.unref();
        this.waiters.set(approval.id, { runId, timer, resolve });
      });
    } catch (error) {
      // Si no se pudo ni registrar la solicitud, la respuesta segura es denegar: jamás permitir en silencio.
      logger.error({ err: error, runId, tool: ask.tool }, 'no se pudo registrar la solicitud de permiso; se deniega');
      return { decision: 'denegar', motivo: 'No se pudo registrar la solicitud de permiso.' };
    }
  }

  /** Respuesta de la persona. Falla con 409 si la solicitud ya estaba resuelta (p. ej. venció mientras miraba). */
  async decide(id: string, decision: 'permitir' | 'denegar', motivo?: string): Promise<Approval> {
    if ((await this.deps.uow.repos.approvals.get(id)) === null) throw new NotFoundError('solicitud de permiso', id);
    return this.finalize(id, decision === 'permitir' ? 'permitido' : 'denegado', decision === 'denegar' ? (motivo?.trim() || 'Denegado desde el dashboard') : undefined, true);
  }

  /** El run se cancela o terminó: lo pendiente expira y el agente deja de esperar. No cuenta como denegación. */
  async expireRun(runId: string, motivo: string): Promise<void> {
    const pending = (await this.deps.uow.repos.approvals.listByRun(runId)).filter((a) => a.estado === 'pendiente');
    for (const approval of pending) await this.finalize(approval.id, 'expirado', motivo, false).catch(() => undefined);
  }

  /** Arranque del servidor: todo lo que figure pendiente es huérfano. */
  async recoverAtBoot(): Promise<number> {
    const expired = await this.deps.uow.repos.approvals.expirePending({}, 'El servidor se reinició mientras la solicitud estaba pendiente.');
    if (expired.length > 0) this.deps.logger.warn({ cantidad: expired.length }, 'solicitudes de permiso huérfanas expiradas');
    return expired.length;
  }

  /** Apagado: nadie queda esperando una respuesta que ya no puede llegar. */
  async shutdown(): Promise<void> {
    for (const [id, waiter] of [...this.waiters]) await this.expireRun(waiter.runId, 'el servidor se detuvo').catch(() => this.waiters.delete(id));
  }

  async listPending(): Promise<ApprovalView[]> {
    return this.withContext(await this.deps.uow.repos.approvals.listPending());
  }

  listByRun(runId: string): Promise<Approval[]> {
    return this.deps.uow.repos.approvals.listByRun(runId);
  }

  // --- internos ---------------------------------------------------------------------------------

  private async finalize(id: string, estado: 'permitido' | 'denegado' | 'expirado', motivo: string | undefined, countDenial: boolean): Promise<Approval> {
    const { uow } = this.deps;
    let approval: Approval;
    try {
      approval = await uow.transaction(async (tx) => {
        const decided = await tx.approvals.decide(id, estado, motivo);
        if (countDenial && estado !== 'permitido') await tx.runs.addDenegacion(decided.runId);
        return decided;
      });
    } catch (error) {
      if (error instanceof InvalidTransitionError || error instanceof StaleStateError) {
        throw new ConflictError('La solicitud de permiso ya fue resuelta (puede haber vencido).');
      }
      throw error;
    }

    const waiter = this.waiters.get(id);
    if (waiter !== undefined) {
      clearTimeout(waiter.timer);
      this.waiters.delete(id);
    }
    try {
      await this.emit(approval.runId, { tipo: 'permiso_resuelto', id, decision: estado, ...(motivo === undefined ? {} : { motivo }) });
    } finally {
      // Pase lo que pase con el registro del evento, el agente tiene que recibir su respuesta.
      waiter?.resolve(estado === 'permitido' ? { decision: 'permitir' } : { decision: 'denegar', motivo: motivo ?? 'Denegado' });
    }
    return approval;
  }

  /** Deja el evento en el historial del run y lo empuja en vivo (primero se persiste, después se publica). */
  private async emit(runId: string, event: RunEvent): Promise<void> {
    try {
      const [row] = await this.deps.uow.repos.runEvents.append(runId, [{ tipo: event.tipo, payload: event }]);
      if (row !== undefined) this.deps.bus.publish(runId, { type: 'event', row });
    } catch (error) {
      this.deps.logger.warn({ err: error, runId, tipo: event.tipo }, 'no se pudo registrar el evento de permiso');
    }
  }

  private async withContext(approvals: readonly Approval[]): Promise<ApprovalView[]> {
    const { uow } = this.deps;
    const views: ApprovalView[] = [];
    for (const approval of approvals) {
      const run = await uow.repos.runs.get(approval.runId);
      if (run === null) continue;
      const task = await uow.repos.tasks.get(run.taskId);
      const project = task === null ? null : await uow.repos.projects.get(task.projectId);
      views.push({
        ...approval,
        run: { id: run.id, agentId: run.agentId, taskId: run.taskId },
        tarea: task === null ? null : { id: task.id, titulo: task.titulo },
        proyecto: project === null ? null : { id: project.id, nombre: project.nombre },
      });
    }
    return views;
  }
}
