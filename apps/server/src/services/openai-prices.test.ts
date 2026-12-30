import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@aisd/core';
import { openMemoryDatabase } from '../db/test-helpers';
import { BUNDLED_OPENAI_PRICES, OpenAiPrices, PRICES_MAX_AGE_MS, parseLiteLlmPrices } from './openai-prices';
import { SettingsService } from './settings-service';

/** Un pedazo con la forma de la lista de LiteLLM: modelos de OpenAI, de otros proveedores y entradas a medias. */
const LISTA = {
  sample_spec: { litellm_provider: 'one of …', input_cost_per_token: 0, output_cost_per_token: 0 },
  'gpt-6.1-sol': { litellm_provider: 'openai', input_cost_per_token: 3e-6, cache_read_input_token_cost: 3e-7, cache_creation_input_token_cost: 3.75e-6, output_cost_per_token: 1.5e-5 },
  'gpt-horno-mini': { litellm_provider: 'openai', input_cost_per_token: 2.5e-7, output_cost_per_token: 2e-6 },
  'us.openai.gpt-6.1-sol': { litellm_provider: 'openai', input_cost_per_token: 9, output_cost_per_token: 9 },
  'azure/gpt-6.1-sol': { litellm_provider: 'azure', input_cost_per_token: 9, output_cost_per_token: 9 },
  'claude-opus-5-5': { litellm_provider: 'anthropic', input_cost_per_token: 4e-6, output_cost_per_token: 2e-5 },
  'gpt-sin-salida': { litellm_provider: 'openai', input_cost_per_token: 1e-6 },
  'gpt-negativo': { litellm_provider: 'openai', input_cost_per_token: -1, output_cost_per_token: 1e-6 },
};

describe('parseLiteLlmPrices', () => {
  it('toma solo los modelos de OpenAI con entrada y salida, en USD por millón y sin ruido de coma flotante', () => {
    expect(parseLiteLlmPrices(LISTA)).toEqual({
      'gpt-6.1-sol': { entrada: 3, cacheLectura: 0.3, cacheEscritura: 3.75, salida: 15 },
      // Sin precio de caché, la lectura se cobra como entrada.
      'gpt-horno-mini': { entrada: 0.25, cacheLectura: 0.25, salida: 2 },
    });
  });

  it('cualquier otra cosa da una lista vacía', () => {
    expect(parseLiteLlmPrices(null)).toEqual({});
    expect(parseLiteLlmPrices([LISTA])).toEqual({});
    expect(parseLiteLlmPrices('gpt')).toEqual({});
  });
});

describe('OpenAiPrices', () => {
  let db: ReturnType<typeof openMemoryDatabase>;
  let settings: SettingsService;
  let now: number;
  let pedidos: string[];
  let respuesta: () => Response;

  const fetchFn = (async (url: string | URL | Request) => {
    pedidos.push(String(url));
    return respuesta();
  }) as typeof fetch;
  const make = () => new OpenAiPrices({ uow: db.uow, settings, logger: silentLogger, fetchFn, now: () => now, url: 'https://precios.test/lista.json' });

  beforeEach(() => {
    db = openMemoryDatabase();
    settings = new SettingsService(db.uow);
    now = 1_800_000_000_000;
    pedidos = [];
    respuesta = () => new Response(JSON.stringify(LISTA));
  });
  afterEach(() => db.close());

  it('sin descargar nunca: los precios incluidos en esta versión', async () => {
    const prices = make();
    expect(await prices.priceOf('GPT-6.1-SOL')).toEqual(BUNDLED_OPENAI_PRICES['gpt-6.1-sol']);
    expect(await prices.priceOf('gpt-horno-mini')).toBeNull();
    expect(await prices.status()).toEqual({ actualizadoAt: null, fuente: 'incluidos', modelos: Object.keys(BUNDLED_OPENAI_PRICES).length, automatica: true, error: null });
  });

  it('una descarga reemplaza los incluidos, se guarda en la base y sobrevive a un reinicio', async () => {
    const status = await make().refresh();
    expect(pedidos).toEqual(['https://precios.test/lista.json']);
    expect(status).toMatchObject({ actualizadoAt: now, fuente: 'https://precios.test/lista.json', error: null });

    const otraVez = make(); // un servidor nuevo: lee lo guardado, sin red
    expect(await otraVez.priceOf('gpt-6.1-sol')).toEqual({ entrada: 3, cacheLectura: 0.3, cacheEscritura: 3.75, salida: 15 });
    expect(await otraVez.priceOf('gpt-horno-mini')).toEqual({ entrada: 0.25, cacheLectura: 0.25, salida: 2 });
    // Los incluidos que la lista no trae siguen valiendo.
    expect(await otraVez.priceOf('gpt-6-luna')).toEqual(BUNDLED_OPENAI_PRICES['gpt-6-luna']);
    expect(await otraVez.costOf('gpt-6.1-sol', { tokensIn: 1_000_000, cacheLectura: 0, cacheEscritura: 0, tokensOut: 0 })).toBe(3);
    expect(pedidos).toHaveLength(1);
  });

  it('una descarga fallida conserva los precios anteriores y deja el error a la vista', async () => {
    const prices = make();
    await prices.refresh();
    for (const [mal, error] of [
      [() => new Response('nope', { status: 503 }), 'HTTP 503'],
      [() => new Response('{"no es json'), 'JSON'],
      [() => new Response(JSON.stringify({ 'claude-opus-5-5': LISTA['claude-opus-5-5'] })), 'no trae modelos de OpenAI'],
    ] as const) {
      respuesta = mal;
      now += 1;
      const status = await prices.refresh();
      expect(status.error).toContain(error);
      expect(status.actualizadoAt).toBe(1_800_000_000_000);
      expect((await prices.priceOf('gpt-6.1-sol'))?.entrada).toBe(3);
    }
    respuesta = () => new Response(JSON.stringify(LISTA));
    expect((await prices.refresh()).error).toBeNull();
  });

  it('dos pedidos a la vez comparten la descarga', async () => {
    const prices = make();
    await Promise.all([prices.refresh(), prices.refresh()]);
    expect(pedidos).toHaveLength(1);
  });

  it('la diaria: solo si pasó un día desde la última, y nunca con el ajuste apagado', async () => {
    const prices = make();
    await prices.refreshIfStale();
    expect(pedidos).toHaveLength(1);
    now += PRICES_MAX_AGE_MS - 1;
    await prices.refreshIfStale();
    expect(pedidos).toHaveLength(1);
    now += 1;
    await prices.refreshIfStale();
    expect(pedidos).toHaveLength(2);

    await settings.update({ preciosOpenAI: false });
    now += 2 * PRICES_MAX_AGE_MS;
    await prices.refreshIfStale();
    expect(pedidos).toHaveLength(2);
    expect((await prices.status()).automatica).toBe(false);
  });
});
