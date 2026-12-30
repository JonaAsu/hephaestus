import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { silentLogger, type Run, type RunEventRow, type UnitOfWork } from '@aisd/core';
import type { WebSocket } from 'ws';
import { RunEventBus } from '../events/bus';
import { createGate } from '../test/harness';
import { streamRun } from './ws';

/**
 * Prueba la propiedad central del stream: lo que se publica MIENTRAS se lee el histórico no se pierde
 * ni se duplica. Con sockets reales esa ventana es imposible de forzar de manera determinista, así que
 * se controla a mano: el histórico "tarda" hasta que el test lo libera.
 */

const row = (seq: number): RunEventRow => ({ id: `e${seq}`, runId: 'r1', seq, ts: seq, tipo: 'texto', payload: { seq } });
const run = (estado: Run['estado']): Run => ({ id: 'r1', estado }) as Run;

class FakeSocket extends EventEmitter {
  readyState = 1;
  frames: Array<{ type: string; row?: RunEventRow; run?: Run }> = [];
  closedWith: number | null = null;
  send(data: string): void {
    this.frames.push(JSON.parse(data));
  }
  close(code: number): void {
    this.readyState = 3;
    this.closedWith = code;
    this.emit('close');
  }
  seqs(): number[] {
    return this.frames.filter((f) => f.type === 'event').map((f) => f.row!.seq);
  }
}

async function setup(options: { backlog: RunEventRow[]; snapshot: Run }) {
  const bus = new RunEventBus();
  const backlogGate = createGate();
  const uow = {
    repos: {
      runs: { get: async () => options.snapshot },
      runEvents: {
        list: async (_id: string, o: { desdeSeq?: number }) => {
          await backlogGate.wait; // el histórico "tarda": los eventos nuevos se publican mientras tanto
          return options.backlog.filter((e) => e.seq > (o.desdeSeq ?? 0));
        },
      },
    },
  } as unknown as UnitOfWork;
  const socket = new FakeSocket();
  const done = streamRun(socket as unknown as WebSocket, 'r1', 0, { uow, bus, logger: silentLogger });
  // Ventana real: ya suscripto al bus, pero el histórico todavía no respondió. Todo evento publicado
  // acá se persistió antes (así funciona el worker) y puede o no estar en el histórico que está por llegar.
  await vi.waitFor(() => expect(bus.subscriberCount('r1')).toBe(1));
  return { bus, socket, done, releaseBacklog: backlogGate.open };
}

describe('streamRun — sin huecos ni duplicados durante el catch-up', () => {
  it('eventos publicados mientras se lee el histórico se entregan una sola vez y en orden', async () => {
    const { bus, socket, done, releaseBacklog } = await setup({ backlog: [row(1), row(2), row(3)], snapshot: run('corriendo') });

    // Mientras el histórico carga: el 3 ya está en la base (solapa) y el 4 y el 5 son nuevos.
    bus.publish('r1', { type: 'event', row: row(3) });
    bus.publish('r1', { type: 'event', row: row(4) });
    bus.publish('r1', { type: 'event', row: row(5) });
    releaseBacklog();
    await done;

    expect(socket.seqs()).toEqual([1, 2, 3, 4, 5]);
  });

  it('después del catch-up pasa a modo vivo y sigue entregando, ignorando repetidos', async () => {
    const { bus, socket, done, releaseBacklog } = await setup({ backlog: [row(1)], snapshot: run('corriendo') });
    releaseBacklog();
    await done;

    bus.publish('r1', { type: 'event', row: row(2) });
    bus.publish('r1', { type: 'event', row: row(2) }); // repetido
    bus.publish('r1', { type: 'event', row: row(3) });
    expect(socket.seqs()).toEqual([1, 2, 3]);
    expect(socket.closedWith).toBeNull();
  });

  it('si el run termina durante el catch-up, entrega TODOS los eventos antes de cerrar', async () => {
    const { bus, socket, done, releaseBacklog } = await setup({ backlog: [row(1)], snapshot: run('ok') });

    bus.publish('r1', { type: 'event', row: row(2) });
    bus.publish('r1', { type: 'run', run: run('ok') }); // se publica después de sus eventos
    releaseBacklog();
    await done;

    expect(socket.seqs()).toEqual([1, 2]);
    expect(socket.frames.at(-1)).toMatchObject({ type: 'run' });
    expect(socket.closedWith).toBe(1000);
  });

  it('un run ya terminado al conectar entrega el histórico y cierra', async () => {
    const { socket, done, releaseBacklog } = await setup({ backlog: [row(1), row(2)], snapshot: run('fallo') });
    releaseBacklog();
    await done;
    expect(socket.seqs()).toEqual([1, 2]);
    expect(socket.closedWith).toBe(1000);
  });

  it('una reconexión con desdeSeq no repite lo ya visto', async () => {
    const bus = new RunEventBus();
    const uow = {
      repos: {
        runs: { get: async () => run('ok') },
        runEvents: { list: async (_id: string, o: { desdeSeq?: number }) => [row(1), row(2), row(3), row(4)].filter((e) => e.seq > (o.desdeSeq ?? 0)) },
      },
    } as unknown as UnitOfWork;
    const socket = new FakeSocket();
    await streamRun(socket as unknown as WebSocket, 'r1', 2, { uow, bus, logger: silentLogger });
    expect(socket.seqs()).toEqual([3, 4]);
  });

  it('cerrar el socket antes de tiempo quita la suscripción del bus', async () => {
    const { bus, socket, done, releaseBacklog } = await setup({ backlog: [], snapshot: run('corriendo') });
    releaseBacklog();
    await done;
    expect(bus.subscriberCount('r1')).toBe(1);
    socket.close(1000);
    expect(bus.subscriberCount('r1')).toBe(0);
  });
});
