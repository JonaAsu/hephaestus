import { describe, expect, it } from 'vitest';
import { defaultSettings, SETTING_DEFS } from '@aisd/core';
import type { SettingDefinition } from '../../api/client';
import { diffDraft, draftFrom } from './settings-model';

const defs = SETTING_DEFS as unknown as Record<keyof typeof SETTING_DEFS, SettingDefinition>;
const saved = defaultSettings();

describe('draftFrom', () => {
  it('convierte los números a texto y deja los booleanos', () => {
    expect(draftFrom({ ...saved, paralelismo: 4, colaPausada: true })).toMatchObject({ paralelismo: '4', colaPausada: true });
  });
});

describe('diffDraft', () => {
  it('sin cambios, el parche es vacío', () => {
    expect(diffDraft(draftFrom(saved), saved, defs)).toEqual({ ok: true, patch: {} });
  });

  it('manda SOLO lo que cambió, con el tipo correcto', () => {
    const draft = { ...draftFrom(saved), paralelismo: '5', colaPausada: true };
    expect(diffDraft(draft, saved, defs)).toEqual({ ok: true, patch: { paralelismo: 5, colaPausada: true } });
  });

  it.each(['', '  ', 'abc', '2.5', '1e2x'])('marca "%s" como no entero', (value) => {
    const result = diffDraft({ ...draftFrom(saved), paralelismo: value }, saved, defs);
    expect(result).toMatchObject({ ok: false, errors: { paralelismo: 'Ingresá un número entero.' } });
  });

  it.each([['0', 1, 16], ['17', 1, 16], ['-3', 1, 16]])('marca "%s" fuera de rango', (value, min, max) => {
    expect(diffDraft({ ...draftFrom(saved), paralelismo: value }, saved, defs)).toMatchObject({
      ok: false,
      errors: { paralelismo: `Debe estar entre ${min} y ${max}.` },
    });
  });

  it('acepta los extremos del rango', () => {
    expect(diffDraft({ ...draftFrom(saved), paralelismo: '16' }, saved, defs)).toMatchObject({ ok: true, patch: { paralelismo: 16 } });
    expect(diffDraft({ ...draftFrom(saved), paralelismo: '1' }, saved, defs)).toMatchObject({ ok: true, patch: { paralelismo: 1 } });
  });

  it('reporta todos los campos inválidos a la vez', () => {
    const result = diffDraft({ ...draftFrom(saved), paralelismo: '0', retencionDias: 'x' }, saved, defs);
    expect(result.ok).toBe(false);
    expect(Object.keys((result as { errors: object }).errors).sort()).toEqual(['paralelismo', 'retencionDias']);
  });

  it('un 0 es válido donde el mínimo es 0 (presupuesto diario sin límite)', () => {
    expect(diffDraft({ ...draftFrom({ ...saved, presupuestoDiarioMin: 30 }), presupuestoDiarioMin: '0' }, { ...saved, presupuestoDiarioMin: 30 }, defs)).toEqual({
      ok: true,
      patch: { presupuestoDiarioMin: 0 },
    });
  });
});
