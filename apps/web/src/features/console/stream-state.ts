import type { Run, RunEventRow } from '@aisd/core';

export type Connection = 'conectando' | 'en vivo' | 'reconectando' | 'cerrado' | 'no-encontrado';

export interface StreamState {
  events: RunEventRow[];
  run: Run | null;
  connection: Connection;
  /** Mayor `seq` recibido: lo que se pide como `desdeSeq` al reconectar. */
  lastSeq: number;
}

export type Frame = { type: 'event'; row: RunEventRow } | { type: 'run'; run: Run };

export type StreamAction = { type: 'reset' } | { type: 'frame'; frame: Frame } | { type: 'connection'; value: Connection };

export const initialStreamState: StreamState = { events: [], run: null, connection: 'conectando', lastSeq: 0 };

/**
 * Reducer del stream de un run. Es idempotente respecto a los eventos: uno con `seq` ya visto se
 * descarta, así una reconexión (o un solapamiento histórico/vivo) nunca duplica líneas en la consola.
 */
export function streamReducer(state: StreamState, action: StreamAction): StreamState {
  switch (action.type) {
    case 'reset':
      return initialStreamState;
    case 'connection':
      return { ...state, connection: action.value };
    case 'frame': {
      if (action.frame.type === 'run') return { ...state, run: action.frame.run };
      const { row } = action.frame;
      if (row.seq <= state.lastSeq) return state;
      return { ...state, events: [...state.events, row], lastSeq: row.seq };
    }
  }
}
