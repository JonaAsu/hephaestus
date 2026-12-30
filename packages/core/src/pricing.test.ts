import { describe, expect, it } from 'vitest';
import { messageCost, openAiRunCost, priceOf, promptTokens } from './pricing';

const uso = (u: Partial<Parameters<typeof messageCost>[1]>) => ({ entrada: 0, salida: 0, cacheLectura: 0, cacheEscritura5m: 0, cacheEscritura1h: 0, ...u });

describe('precios de modelos', () => {
  it('elige el prefijo más específico', () => {
    expect(priceOf('claude-sonnet-5-5')?.entrada).toBe(2);
    expect(priceOf('claude-opus-5-5')?.entrada).toBe(4);
    expect(priceOf('claude-opus-5')?.entrada).toBe(5);
    expect(priceOf('claude-fable-5-1')?.cacheLectura).toBe(0.25);
    expect(priceOf('claude-fable-5')?.cacheLectura).toBe(1);
    expect(priceOf('gpt-5')).toBeNull();
  });

  it('cobra la escritura de caché 1,25× (5 min) y 2× (1 h) la entrada', () => {
    expect(messageCost('claude-opus-5-5', uso({ cacheEscritura5m: 1_000_000 }))).toBeCloseTo(5, 10);
    expect(messageCost('claude-opus-5-5', uso({ cacheEscritura1h: 1_000_000 }))).toBeCloseTo(8, 10);
    expect(messageCost('claude-opus-5-5', uso({ cacheLectura: 1_000_000, salida: 1_000_000 }))).toBeCloseTo(20.2, 10);
  });

  it('reproduce un run real de Haiku 5.5 con contexto largo (lo que informó la CLI: 0,2230)', () => {
    const u = uso({ entrada: 6, salida: 676, cacheLectura: 399_960, cacheEscritura1h: 201_319 });
    expect(promptTokens(u)).toBe(601_285);
    expect(messageCost('claude-haiku-5-5', u)).toBeCloseTo(0.223, 3);
  });

  it('el umbral de contexto largo es por llamada', () => {
    expect(messageCost('claude-haiku-5-5', uso({ entrada: 100_000 }))).toBeCloseTo(0.01, 10);
    expect(messageCost('claude-haiku-5-5', uso({ entrada: 100_001 }))).toBeCloseTo(0.0500005, 10);
  });

  it('un modelo sin precio no tiene costo', () => {
    expect(messageCost('modelo-futuro', uso({ entrada: 10 }))).toBeNull();
  });
});

describe('openAiRunCost', () => {
  const precio = { entrada: 2, cacheLectura: 0.1, cacheEscritura: 2.5, salida: 10 };

  it('la entrada de OpenAI ya incluye la caché: solo lo nuevo se cobra como entrada', () => {
    // 100k nuevos × 2 + 800k leídos × 0,1 + 100k escritos × 2,5 + 10k de salida × 10, por millón.
    expect(openAiRunCost(precio, { tokensIn: 1_000_000, cacheLectura: 800_000, cacheEscritura: 100_000, tokensOut: 10_000 })).toBeCloseTo(0.63, 10);
  });

  it('sin precio de escritura en caché se cobra como entrada; la caché nunca deja entrada negativa', () => {
    const { cacheEscritura: _, ...sinEscritura } = precio;
    expect(openAiRunCost(sinEscritura, { tokensIn: 100, cacheLectura: 0, cacheEscritura: 100, tokensOut: 0 })).toBeCloseTo(0.0002, 12);
    expect(openAiRunCost(precio, { tokensIn: 10, cacheLectura: 50, cacheEscritura: 0, tokensOut: 0 })).toBeCloseTo(0.000005, 12);
  });
});
