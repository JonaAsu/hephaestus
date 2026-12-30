import { describe, expect, it } from 'vitest';
import type { ApprovalView } from '@aisd/core';
import { describePayload, formatCountdown, nextToShow, pruneDismissed, secondsLeft } from './approvals-model';

const view = (id: string, expiraAt = 0): ApprovalView =>
  ({ id, expiraAt, runId: 'r', tool: 'Bash', payload: null, estado: 'pendiente', solicitadoAt: 0, decididoAt: null, motivo: null, run: { id: 'r', agentId: 'claude', taskId: 't' }, tarea: null, proyecto: null }) as ApprovalView;

describe('secondsLeft / formatCountdown', () => {
  it('redondea hacia arriba y nunca baja de cero', () => {
    expect(secondsLeft({ expiraAt: 10_000 }, 0)).toBe(10);
    expect(secondsLeft({ expiraAt: 10_001 }, 0)).toBe(11);
    expect(secondsLeft({ expiraAt: 0 }, 5_000)).toBe(0);
  });
  it('formatea segundos y minutos', () => {
    expect(formatCountdown(0)).toBe('0 s');
    expect(formatCountdown(59)).toBe('59 s');
    expect(formatCountdown(60)).toBe('1 min 00 s');
    expect(formatCountdown(125)).toBe('2 min 05 s');
  });
});

describe('describePayload', () => {
  it('extrae el detalle y la entrada formateada', () => {
    expect(describePayload({ detalle: 'npm test', input: { command: 'npm test' } })).toEqual({ detalle: 'npm test', input: '{\n  "command": "npm test"\n}' });
  });
  it('tolera formas inesperadas sin romperse', () => {
    for (const bad of [null, undefined, 5, 'x', [], {}, { detalle: 3, input: null }]) expect(() => describePayload(bad)).not.toThrow();
    expect(describePayload(null)).toEqual({ detalle: '', input: null });
    expect(describePayload({ detalle: 'a' })).toEqual({ detalle: 'a', input: null });
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(describePayload({ detalle: 'a', input: circular })).toEqual({ detalle: 'a', input: null });
  });
});

describe('nextToShow / pruneDismissed', () => {
  const list = [view('a'), view('b'), view('c')];
  it('muestra la primera no descartada', () => {
    expect(nextToShow(list, new Set())?.id).toBe('a');
    expect(nextToShow(list, new Set(['a']))?.id).toBe('b');
    expect(nextToShow(list, new Set(['a', 'b', 'c']))).toBeUndefined();
    expect(nextToShow([], new Set())).toBeUndefined();
  });
  it('olvida las descartadas que ya no están pendientes, sin mutar', () => {
    const dismissed = new Set(['a', 'zzz']);
    expect([...pruneDismissed(dismissed, list)]).toEqual(['a']);
    expect(dismissed.size).toBe(2);
  });
});
