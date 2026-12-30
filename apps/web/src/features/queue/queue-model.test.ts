import { describe, expect, it } from 'vitest';
import type { QueueEntry } from '@aisd/core';
import { PAUSE_LABEL, budgetPercent, canRunAsFork, reasonText, waitLabel } from './queue-model';

const entry = (razon: QueueEntry['razon'], detalle?: string): QueueEntry => ({
  taskId: 't',
  titulo: 'T',
  proyecto: { id: 'p', nombre: 'P' },
  agentId: 'claude',
  posicion: 1,
  razon,
  ...(detalle === undefined ? {} : { detalle }),
});

const ALL: QueueEntry['razon'][] = ['proyecto-ocupado', 'sesion-ocupada', 'sesion-terminal', 'capacidad', 'pausada', 'presupuesto-diario', 'sin-destino'];

describe('waitLabel / reasonText', () => {
  it.each(ALL)('hay una etiqueta corta y una explicación para "%s"', (razon) => {
    expect(waitLabel(razon).length).toBeGreaterThan(3);
    expect(reasonText(entry(razon), { paralelismo: 3 }).length).toBeGreaterThan(10);
  });

  it('la sesión en terminal incluye el detalle de quién la tiene abierta', () => {
    expect(reasonText(entry('sesion-terminal', 'abierta en claude-vscode (pid 7, idle)'), { paralelismo: 3 })).toContain('abierta en claude-vscode (pid 7, idle)');
    expect(reasonText(entry('sesion-terminal'), { paralelismo: 3 })).not.toContain('undefined');
  });

  it('la espera por capacidad nombra el límite configurado', () => {
    expect(reasonText(entry('capacidad'), { paralelismo: 2 })).toContain('2 runs en paralelo');
  });

  it('sin destino muestra el motivo, o uno genérico', () => {
    expect(reasonText(entry('sin-destino', 'El agente "x" no está disponible.'), { paralelismo: 3 })).toBe('El agente "x" no está disponible.');
    expect(reasonText(entry('sin-destino'), { paralelismo: 3 })).toMatch(/No se pudo determinar/);
  });
});

describe('canRunAsFork', () => {
  it('solo se ofrece la copia cuando la causa es una sesión abierta en terminal', () => {
    expect(ALL.filter(canRunAsFork)).toEqual(['sesion-terminal']);
  });
});

describe('budgetPercent', () => {
  it('es null sin presupuesto configurado', () => {
    expect(budgetPercent({ usoDiarioMin: 50, presupuestoDiarioMin: 0 })).toBeNull();
  });

  it('calcula el porcentaje y nunca pasa de 100', () => {
    expect(budgetPercent({ usoDiarioMin: 15, presupuestoDiarioMin: 60 })).toBe(25);
    expect(budgetPercent({ usoDiarioMin: 0, presupuestoDiarioMin: 60 })).toBe(0);
    expect(budgetPercent({ usoDiarioMin: 500, presupuestoDiarioMin: 60 })).toBe(100);
  });
});

describe('PAUSE_LABEL', () => {
  it('explica cada motivo de pausa', () => {
    expect(PAUSE_LABEL.manual).toMatch(/a mano/);
    expect(PAUSE_LABEL['presupuesto-diario']).toMatch(/presupuesto/);
  });
});
