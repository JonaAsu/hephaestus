import type { WebSocket } from 'ws';
import { runMachine, type Logger, type UnitOfWork } from '@aisd/core';
import type { RunBusMessage, RunEventBus } from '../events/bus';

const WS_OPEN = 1;

export const WS_CLOSE_NOT_FOUND = 4404;

const CATCH_UP_PAGE = 1000;

/**
 * Entrega los eventos de un run a un socket: primero el histórico desde `desdeSeq` (catch-up) y luego
 * el vivo, SIN huecos ni duplicados.
 *
 * El truco está en el orden: (1) suscribirse al bus acumulando en un buffer, (2) leer el histórico de
 * la base, (3) volcar el buffer descartando lo que el histórico ya cubrió (seq <= último enviado),
 * (4) recién entonces pasar a modo vivo. Los pasos (3) y (4) ocurren en el mismo tick sin `await` en el
 * medio, así que ningún evento puede colarse entre el volcado y el cambio de modo.
 */
export async function streamRun(
  socket: WebSocket,
  runId: string,
  desdeSeq: number,
  deps: { uow: UnitOfWork; bus: RunEventBus; logger: Logger },
): Promise<void> {
  const { uow, bus, logger } = deps;
  const send = (message: object): void => {
    if (socket.readyState === WS_OPEN) socket.send(JSON.stringify(message));
  };

  // Se anota el cierre ANTES del primer await: si el socket se cae mientras se lee, no queda ninguna suscripción colgada.
  let closed = false;
  socket.on('close', () => {
    closed = true;
  });

  const initial = await uow.repos.runs.get(runId);
  if (closed) return;
  if (initial === null) {
    socket.close(WS_CLOSE_NOT_FOUND, 'run no encontrado');
    return;
  }

  let live = false;
  let lastSeq = desdeSeq;
  const buffer: RunBusMessage[] = [];

  const deliver = (message: RunBusMessage): void => {
    if (message.type === 'event') {
      if (message.row.seq <= lastSeq) return; // ya cubierto por el histórico
      lastSeq = message.row.seq;
      send({ type: 'event', row: message.row });
      return;
    }
    send({ type: 'run', run: message.run });
    // El mensaje de run terminal se publica DESPUÉS de todos sus eventos: cerrar acá no pierde nada.
    if (runMachine.isTerminal(message.run.estado)) socket.close(1000, 'run terminado');
  };
  const drain = (): void => {
    while (buffer.length > 0) deliver(buffer.shift()!);
  };

  const unsubscribe = bus.subscribe(runId, (message) => (live ? deliver(message) : buffer.push(message)));
  socket.on('close', unsubscribe);
  if (closed) {
    unsubscribe();
    return;
  }
  socket.on('error', (error) => logger.debug({ err: error, runId }, 'error de socket de run'));

  try {
    // Por páginas: un run con cientos de miles de eventos no se carga entero en memoria.
    for (;;) {
      const page = await uow.repos.runEvents.list(runId, { desdeSeq: lastSeq, limit: CATCH_UP_PAGE });
      for (const row of page) deliver({ type: 'event', row });
      if (page.length < CATCH_UP_PAGE || closed) break;
    }
    drain();

    // Estado actual del run (puede haber cambiado mientras se leía el histórico).
    const snapshot = await uow.repos.runs.get(runId);
    if (snapshot !== null) send({ type: 'run', run: snapshot });
    drain();
    live = true;

    if (snapshot !== null && runMachine.isTerminal(snapshot.estado)) socket.close(1000, 'run terminado');
  } catch (error) {
    logger.error({ err: error, runId }, 'falló el stream del run');
    socket.close(1011, 'error interno');
  }
}
