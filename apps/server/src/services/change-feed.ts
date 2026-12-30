import { createHash } from 'node:crypto';
import type { Logger, Task, TaskEstado, UnitOfWork } from '@aisd/core';

/** Lo que cambió en una tarea, visto desde afuera (avisos por webhook, espejo en el vault). */
export type ChangeEvent =
  | { tipo: 'tarea.creada'; task: Task }
  | { tipo: 'tarea.estado'; task: Task; anterior: TaskEstado }
  | { tipo: 'tarea.actualizada'; task: Task };

export type ChangeListener = (event: ChangeEvent) => void | Promise<void>;

const DEFAULT_POLL_MS = 3_000;
const PAGE = 500;
/**
 * Cuánto se relee hacia atrás en cada vuelta. Una transacción puede commitear con un `updatedAt` apenas anterior a
 * lo último leído; releer un margen y descartar lo ya visto (por versión) evita perderla.
 */
const OVERLAP_MS = 2_000;

interface Seen {
  estado: TaskEstado;
  /**
   * Huella del contenido. No alcanza con `updatedAt`: dos cambios en el mismo milisegundo (crear y pasar a Lista
   * enseguida) dejan la misma hora, y el segundo se perdería.
   */
  huella: string;
}

const fingerprint = (task: Task): string => createHash('sha256').update(JSON.stringify(task)).digest('base64');

/**
 * Feed de cambios de tareas por SONDEO de la base (`updated_at`), no por ganchos en cada servicio: así lo ve todo
 * —UI, MCP, worker, tareas programadas, archivado automático— sin que ningún camino nuevo se olvide de avisar.
 * Al arrancar toma la foto actual sin emitir nada (no se re-avisa lo viejo tras un reinicio).
 * Los cambios ocurridos con el servidor apagado no se avisan: la fuente de verdad sigue siendo la base.
 */
export class ChangeFeed {
  private readonly listeners = new Set<ChangeListener>();
  private readonly seen = new Map<string, Seen>();
  private cursor = 0;
  private timer: NodeJS.Timeout | undefined;
  private polling: Promise<void> | null = null;

  constructor(private readonly deps: { uow: UnitOfWork; logger: Logger; pollMs?: number }) {}

  subscribe(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Foto inicial (sin eventos) y arranque del sondeo. */
  async start(): Promise<void> {
    await this.read(false);
    this.timer = setInterval(() => void this.poll(), this.deps.pollMs ?? DEFAULT_POLL_MS);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer !== undefined) clearInterval(this.timer);
    this.timer = undefined;
  }

  /** Una vuelta de sondeo; si ya hay una en curso, devuelve esa (nunca dos a la vez). */
  poll(): Promise<void> {
    this.polling ??= this.read(true)
      .catch((error: unknown) => this.deps.logger.warn({ err: error }, 'el feed de cambios no pudo leer la base'))
      .finally(() => {
        this.polling = null;
      });
    return this.polling;
  }

  private async read(emit: boolean): Promise<void> {
    let since = Math.max(0, this.cursor - OVERLAP_MS);
    for (;;) {
      const page = await this.deps.uow.repos.tasks.listChangedSince(since, PAGE);
      for (const task of page) {
        const before = this.seen.get(task.id);
        const huella = fingerprint(task);
        if (before !== undefined && before.huella === huella) continue;
        this.seen.set(task.id, { estado: task.estado, huella });
        this.cursor = Math.max(this.cursor, task.updatedAt);
        if (!emit) continue;
        const event: ChangeEvent =
          before === undefined ? { tipo: 'tarea.creada', task } : before.estado !== task.estado ? { tipo: 'tarea.estado', task, anterior: before.estado } : { tipo: 'tarea.actualizada', task };
        await this.publish(event);
      }
      const last = page.at(-1);
      // Página llena: se sigue desde la última (estricto, sin margen). Si no avanza, se corta para no girar en falso.
      if (page.length < PAGE || last === undefined || last.updatedAt <= since) return;
      since = last.updatedAt;
    }
  }

  private async publish(event: ChangeEvent): Promise<void> {
    for (const listener of [...this.listeners]) {
      try {
        await listener(event);
      } catch (error) {
        // Un consumidor roto (vault sin permisos, webhook caído) no frena a los demás ni al feed.
        this.deps.logger.warn({ err: error, evento: event.tipo, taskId: event.task.id }, 'un consumidor del feed de cambios falló');
      }
    }
  }
}
