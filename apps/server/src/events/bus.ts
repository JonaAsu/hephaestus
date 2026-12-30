import type { Run, RunEventRow } from '@aisd/core';

export type RunBusMessage = { type: 'event'; row: RunEventRow } | { type: 'run'; run: Run };

type Listener = (message: RunBusMessage) => void;

/**
 * Bus en memoria de los eventos de un run. La fuente de verdad es la base de datos: el bus solo
 * empuja en vivo lo que ya se persistió (se publica DESPUÉS del commit), y quien se suscribe hace
 * catch-up desde la base — ver el handler del WebSocket.
 */
export class RunEventBus {
  private readonly listeners = new Map<string, Set<Listener>>();

  subscribe(runId: string, listener: Listener): () => void {
    let set = this.listeners.get(runId);
    if (set === undefined) {
      set = new Set();
      this.listeners.set(runId, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) this.listeners.delete(runId);
    };
  }

  publish(runId: string, message: RunBusMessage): void {
    for (const listener of [...(this.listeners.get(runId) ?? [])]) {
      try {
        listener(message);
      } catch {
        // Un suscriptor roto (socket cerrado a medias) no debe afectar al run ni a los demás.
      }
    }
  }

  subscriberCount(runId: string): number {
    return this.listeners.get(runId)?.size ?? 0;
  }
}
