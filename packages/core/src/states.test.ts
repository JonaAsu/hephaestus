import { describe, expect, it } from 'vitest';
import {
  InvalidTransitionError,
  approvalMachine,
  runMachine,
  stepMachine,
  taskMachine,
  type StateMachine,
} from './states';

/** Para cada par (from,to) verifica que `can` coincida con la tabla esperada: ni más ni menos. */
function expectExactly<S extends string>(machine: StateMachine<S>, allowed: Record<S, readonly S[]>) {
  for (const from of machine.states) {
    for (const to of machine.states) {
      const expected = allowed[from].includes(to);
      expect(machine.can(from, to), `${machine.entity}: ${from} → ${to}`).toBe(expected);
    }
  }
}

describe('taskMachine', () => {
  it('permite exactamente las transiciones del diseño', () => {
    expectExactly(taskMachine, {
      backlog: ['lista', 'encolada'],
      lista: ['backlog', 'encolada'],
      encolada: ['lista', 'backlog', 'ejecutando'],
      ejecutando: ['hecha', 'fallida', 'revision', 'encolada'],
      revision: ['lista', 'backlog', 'encolada', 'hecha', 'fallida'],
      fallida: ['lista', 'backlog', 'encolada'],
      hecha: ['lista', 'backlog'],
    });
  });

  it('no deja saltar de backlog a ejecutando', () => {
    expect(() => taskMachine.assert('backlog', 'ejecutando')).toThrow(InvalidTransitionError);
  });

  it('no permite encolar dos veces (idempotencia): encolada → encolada es inválido', () => {
    expect(taskMachine.can('encolada', 'encolada')).toBe(false);
  });

  it('el mensaje de error nombra entidad y transición', () => {
    expect(() => taskMachine.assert('hecha', 'ejecutando')).toThrow('Transición inválida en tarea: hecha → ejecutando');
  });
});

describe('runMachine', () => {
  it('solo corriendo tiene salidas; el resto es terminal', () => {
    expectExactly(runMachine, {
      corriendo: ['ok', 'fallo', 'cancelado', 'interrumpido'],
      ok: [],
      fallo: [],
      cancelado: [],
      interrumpido: [],
    });
    expect(runMachine.isTerminal('ok')).toBe(true);
    expect(runMachine.isTerminal('corriendo')).toBe(false);
  });
});

describe('stepMachine', () => {
  it('permite reintento desde fallo/cancelado/saltado, y desde ok solo para repetir el paso que una verificación devolvió', () => {
    expectExactly(stepMachine, {
      pendiente: ['corriendo', 'saltado', 'cancelado'],
      corriendo: ['ok', 'fallo', 'cancelado'],
      ok: ['pendiente'],
      fallo: ['pendiente'],
      cancelado: ['pendiente'],
      saltado: ['pendiente'],
    });
  });
});

describe('approvalMachine', () => {
  it('una aprobación resuelta no cambia más', () => {
    expect(approvalMachine.isTerminal('permitido')).toBe(true);
    expect(approvalMachine.isTerminal('denegado')).toBe(true);
    expect(approvalMachine.isTerminal('expirado')).toBe(true);
    expect(approvalMachine.can('pendiente', 'expirado')).toBe(true);
  });
});
