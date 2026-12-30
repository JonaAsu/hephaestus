import { describe, expect, it } from 'vitest';
import { cacheLabel, costLabel, equivalentLabel, formatTokens, queryString, rangeFor, runsSinValor, startOfLocalDay, timeLabel, tokensLabel } from './reports-model';

describe('rangeFor', () => {
  // 2026-10-22 15:30 hora local
  const now = new Date(2026, 9, 22, 15, 30).getTime();
  const day = (offset: number) => new Date(2026, 9, 22 + offset).getTime();

  it('"hoy" empieza a medianoche local', () => {
    expect(rangeFor('hoy', now)).toEqual({ desde: day(0) });
    expect(startOfLocalDay(now)).toBe(day(0));
  });
  it('"7 días" y "30 días" incluyen hoy (desde hace 6 y 29 días)', () => {
    expect(rangeFor('7d', now).desde).toBe(day(-6));
    expect(rangeFor('30d', now).desde).toBe(day(-29));
  });
  it('"todo" no limita', () => {
    expect(rangeFor('todo', now)).toEqual({});
  });
  it('no tiene límite superior (los runs de hoy entran)', () => {
    expect(rangeFor('7d', now)).not.toHaveProperty('hasta');
  });
});

describe('queryString', () => {
  it('arma la consulta solo con lo que hay', () => {
    expect(queryString({})).toBe('');
    expect(queryString({ desde: 5 })).toBe('?desde=5');
    expect(queryString({ desde: 5, hasta: 9 }, { formato: 'csv' })).toBe('?formato=csv&desde=5&hasta=9');
    expect(queryString({}, { formato: 'json' })).toBe('?formato=json');
  });
});

describe('costLabel y equivalentLabel', () => {
  it('"—" si ningún run lo informó: no es lo mismo que costó cero', () => {
    expect(costLabel({ runsConCosto: 0, costoUsd: 0 })).toBe('—');
    expect(equivalentLabel({ runsConEquivalente: 0, equivalenteUsd: 0 })).toBe('—');
  });
  it('lo pagado va tal cual; el equivalente de una suscripción, con «≈» (no es plata gastada)', () => {
    expect(costLabel({ runsConCosto: 2, costoUsd: 1.234 })).toBe('$1.23');
    expect(costLabel({ runsConCosto: 1, costoUsd: 0.0047 })).toBe('$0.0047');
    expect(equivalentLabel({ runsConEquivalente: 3, equivalenteUsd: 9.631 })).toBe('≈$9.63');
  });
  it('runsSinValor: los que no tienen ni costo ni equivalente', () => {
    expect(runsSinValor({ runs: 5, runsConCosto: 1, runsConEquivalente: 3 })).toBe(1);
    expect(runsSinValor({ runs: 2, runsConCosto: 1, runsConEquivalente: 1 })).toBe(0);
  });
});

describe('tokens y tiempo', () => {
  it('formatea magnitudes', () => {
    expect(formatTokens(950)).toBe('950');
    expect(formatTokens(1_500)).toBe('1.5 k');
    expect(formatTokens(48_000)).toBe('48 k');
    expect(formatTokens(2_400_000)).toBe('2.4 M');
  });
  it('los tokens comparables son la entrada nueva (sin la caché) y la salida', () => {
    expect(tokensLabel({ tokensIn: 0, tokensCache: 0, tokensOut: 0 })).toBe('—');
    expect(tokensLabel({ tokensIn: 1_500, tokensCache: 0, tokensOut: 800 })).toBe('1.5 k → 800');
    expect(tokensLabel({ tokensIn: 2_400_000, tokensCache: 2_352_000, tokensOut: 800 })).toBe('48 k → 800');
    expect(cacheLabel({ tokensCache: 0 })).toBe('—');
    expect(cacheLabel({ tokensCache: 2_352_000 })).toBe('2.4 M');
    expect(timeLabel({ tiempoMs: 0 })).toBe('—');
    expect(timeLabel({ tiempoMs: 65_000 })).toBe('1m 05s');
  });
});
