import { createHmac, randomUUID } from 'node:crypto';
import type { Approval, Logger, UnitOfWork } from '@aisd/core';
import type { ChangeEvent } from './change-feed';
import type { SettingsService } from './settings-service';

/** Esperas entre reintentos: 3 reintentos después del primer intento. */
const BACKOFF_MS = [1_000, 5_000, 25_000] as const;
const TIMEOUT_MS = 5_000;
/** Avisos pendientes como máximo; si el destino está caído un buen rato, se descartan los más viejos. */
const MAX_PENDING = 200;

/** Largo máximo de lo que se cuenta de un permiso pedido (el comando o la ruta): es un aviso, no el detalle completo. */
const MAX_PERMISSION_DETAIL = 500;

export interface WebhookPayload {
  /** `permiso.pendiente`: un agente quedó esperando que alguien permita o deniegue una herramienta. */
  evento: ChangeEvent['tipo'] | 'permiso.pendiente';
  entrega: string;
  fecha: string;
  tarea: {
    id: string;
    titulo: string;
    estado: string;
    anterior: string | null;
    archivada: boolean;
    proyecto: { id: string; nombre: string | null };
  };
  /** Resumen del último run (ya redactado al guardarse), cuando la tarea llega a Revisión o Hecha. */
  resumen: string | null;
  /** Solo en `permiso.pendiente`: qué se pide y hasta cuándo se puede responder (después se deniega solo). */
  permiso?: { id: string; runId: string; herramienta: string; detalle: string; venceAt: string };
}

/** Firma: HMAC-SHA256 de `<fecha unix>.<cuerpo>` con el secreto. Incluir la fecha impide reenviar un aviso viejo como nuevo. */
export function signWebhook(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export interface WebhookDeps {
  uow: UnitOfWork;
  settings: SettingsService;
  logger: Logger;
  secret: () => string;
  fetchFn?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/**
 * Avisos salientes: un POST firmado por cada tarea creada o que cambia de estado. Best-effort a propósito: se encolan
 * en memoria, se mandan en orden y con reintentos; si el servidor se reinicia o el destino no vuelve, se pierden (la
 * fuente de verdad es la base: quien recibe puede reconsultar por la API o el MCP).
 */
export class WebhookNotifier {
  private readonly queue: WebhookPayload[] = [];
  private draining: Promise<void> | null = null;

  constructor(private readonly deps: WebhookDeps) {}

  /** Se engancha al feed: decide si el evento merece aviso y lo encola. Nunca bloquea al feed. */
  async handle(event: ChangeEvent): Promise<void> {
    if (event.tipo === 'tarea.actualizada') return;
    if ((await this.deps.settings.get()).webhookUrl === '') return;
    this.enqueue(await this.payload(event));
  }

  /**
   * Un agente quedó esperando un permiso: se avisa para que alguien responda antes de que venza (desde la UI, o con
   * `POST /api/v1/approvals/:id/decision`). Lo que se cuenta ya pasó por el redactor de secretos al guardarse.
   */
  async permission(approval: Approval): Promise<void> {
    if ((await this.deps.settings.get()).webhookUrl === '') return;
    const { repos } = this.deps.uow;
    const run = await repos.runs.get(approval.runId);
    const task = run === null ? null : await repos.tasks.get(run.taskId);
    if (task === null) return;
    const project = await repos.projects.get(task.projectId);
    const detalle = (approval.payload as { detalle?: unknown } | null)?.detalle;
    this.enqueue({
      evento: 'permiso.pendiente',
      entrega: randomUUID(),
      fecha: new Date(this.deps.now?.() ?? Date.now()).toISOString(),
      tarea: { id: task.id, titulo: task.titulo, estado: task.estado, anterior: null, archivada: task.archivadaAt !== null, proyecto: { id: task.projectId, nombre: project?.nombre ?? null } },
      resumen: null,
      permiso: { id: approval.id, runId: approval.runId, herramienta: approval.tool, detalle: (typeof detalle === 'string' ? detalle : '').slice(0, MAX_PERMISSION_DETAIL), venceAt: new Date(approval.expiraAt).toISOString() },
    });
  }

  private enqueue(payload: WebhookPayload): void {
    this.queue.push(payload);
    if (this.queue.length > MAX_PENDING) {
      this.queue.shift();
      this.deps.logger.warn({ pendientes: MAX_PENDING }, 'webhook: demasiados avisos pendientes, se descartó el más viejo');
    }
    this.draining ??= this.drain().finally(() => {
      this.draining = null;
    });
  }

  /** Espera a que se vacíe la cola (tests y apagado). */
  idle(): Promise<void> {
    return this.draining ?? Promise.resolve();
  }

  private async payload(event: Exclude<ChangeEvent, { tipo: 'tarea.actualizada' }>): Promise<WebhookPayload> {
    const { task } = event;
    const project = await this.deps.uow.repos.projects.get(task.projectId);
    let resumen: string | null = null;
    if (task.estado === 'revision' || task.estado === 'hecha') {
      const runs = await this.deps.uow.repos.runs.listByTask(task.id);
      resumen = runs.at(-1)?.resumen ?? null;
    }
    return {
      evento: event.tipo,
      entrega: randomUUID(),
      fecha: new Date(this.deps.now?.() ?? Date.now()).toISOString(),
      tarea: {
        id: task.id,
        titulo: task.titulo,
        estado: task.estado,
        anterior: event.tipo === 'tarea.estado' ? event.anterior : null,
        archivada: task.archivadaAt !== null,
        proyecto: { id: task.projectId, nombre: project?.nombre ?? null },
      },
      resumen,
    };
  }

  private async drain(): Promise<void> {
    for (let next = this.queue.shift(); next !== undefined; next = this.queue.shift()) await this.deliver(next);
  }

  private async deliver(payload: WebhookPayload): Promise<void> {
    const url = (await this.deps.settings.get()).webhookUrl;
    if (url === '') return; // se apagó mientras esperaba
    const body = JSON.stringify(payload);
    const fetchFn = this.deps.fetchFn ?? fetch;
    const sleep = this.deps.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms).unref()));

    for (let attempt = 0; ; attempt++) {
      const timestamp = String(Math.floor((this.deps.now?.() ?? Date.now()) / 1000));
      let retryable: boolean;
      let detail: string;
      try {
        const response = await fetchFn(url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-aisd-evento': payload.evento,
            'x-aisd-entrega': payload.entrega,
            'x-aisd-fecha': timestamp,
            'x-aisd-firma': signWebhook(this.deps.secret(), timestamp, body),
          },
          body,
          // Una redirección mandaría el aviso (y su firma) a otro lado: se trata como error.
          redirect: 'error',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return;
        retryable = response.status >= 500 || response.status === 429;
        detail = `HTTP ${response.status}`;
      } catch (error) {
        retryable = true;
        detail = error instanceof Error ? error.message : String(error);
      }
      const wait = BACKOFF_MS[attempt];
      if (!retryable || wait === undefined) {
        this.deps.logger.warn({ evento: payload.evento, entrega: payload.entrega, detalle: detail, intentos: attempt + 1 }, 'webhook: no se pudo entregar el aviso');
        return;
      }
      await sleep(wait);
    }
  }
}
