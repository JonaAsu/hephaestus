import { describe, expect, it } from 'vitest';
import type { Run, RunEventRow } from '@aisd/core';
import { initialStreamState, streamReducer, type StreamState } from './stream-state';

const row = (seq: number): RunEventRow => ({ id: `e${seq}`, runId: 'r', seq, ts: seq, tipo: 'texto', payload: { tipo: 'texto', texto: String(seq), parcial: false } });
const apply = (state: StreamState, ...rows: RunEventRow[]) => rows.reduce((s, r) => streamReducer(s, { type: 'frame', frame: { type: 'event', row: r } }), state);

describe('streamReducer', () => {
  it('acumula eventos en orden y recuerda el último seq', () => {
    const state = apply(initialStreamState, row(1), row(2), row(3));
    expect(state.events.map((e) => e.seq)).toEqual([1, 2, 3]);
    expect(state.lastSeq).toBe(3);
  });

  it('descarta eventos repetidos o anteriores (reconexión / solapamiento): idempotente', () => {
    const state = apply(initialStreamState, row(1), row(2), row(2), row(1), row(3));
    expect(state.events.map((e) => e.seq)).toEqual([1, 2, 3]);
  });

  it('un evento repetido devuelve el MISMO estado (sin re-render)', () => {
    const state = apply(initialStreamState, row(1));
    expect(streamReducer(state, { type: 'frame', frame: { type: 'event', row: row(1) } })).toBe(state);
  });

  it('guarda el último estado del run', () => {
    const run = { id: 'r', estado: 'ok' } as Run;
    expect(streamReducer(initialStreamState, { type: 'frame', frame: { type: 'run', run } }).run).toBe(run);
  });

  it('cambia el estado de conexión sin tocar los eventos', () => {
    const state = apply(initialStreamState, row(1));
    const next = streamReducer(state, { type: 'connection', value: 'reconectando' });
    expect(next.connection).toBe('reconectando');
    expect(next.events).toBe(state.events);
  });

  it('reset vuelve al estado inicial (cambio de run)', () => {
    expect(streamReducer(apply(initialStreamState, row(1)), { type: 'reset' })).toEqual(initialStreamState);
  });
});
