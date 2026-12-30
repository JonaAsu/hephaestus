import { openAiRunCost, type Logger, type OpenAiPrice, type OpenAiPricesStatus, type OpenAiRunTokens, type UnitOfWork } from '@aisd/core';
import type { SettingsService } from './settings-service';

/**
 * Lista pública de precios de modelos que mantiene LiteLLM (la usan muchos proxys y herramientas de costos). OpenAI
 * no publica sus precios en un formato legible por máquina: esta es la fuente más completa y al día que hay.
 */
export const OPENAI_PRICES_URL = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';
/** Cada cuánto se vuelve a descargar (y cada cuánto el servidor revisa si toca). */
export const PRICES_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const STORE_KEY = 'interno.preciosOpenAI';
const FETCH_TIMEOUT_MS = 30_000;
/** El archivo pesa ~3 MB; un tope holgado evita que una respuesta rara agote la memoria. */
const MAX_BYTES = 32 * 1024 * 1024;
const INCLUIDOS = 'incluidos';

/** USD por millón de tokens, de la lista de LiteLLM al 2026-11-03. Se usan hasta la primera descarga. */
export const BUNDLED_OPENAI_PRICES: Readonly<Record<string, OpenAiPrice>> = {
  'gpt-6.1-sol': { entrada: 2, cacheLectura: 0.1, cacheEscritura: 2.5, salida: 10 },
  'gpt-6.1-terra': { entrada: 1, cacheLectura: 0.05, cacheEscritura: 1.25, salida: 5 },
  'gpt-6-sol': { entrada: 2, cacheLectura: 0.2, cacheEscritura: 2.5, salida: 10 },
  'gpt-6-astra': { entrada: 10, cacheLectura: 1, cacheEscritura: 12.5, salida: 50 },
  'gpt-6-luna': { entrada: 0.1, cacheLectura: 0.01, cacheEscritura: 0.125, salida: 0.5 },
};

interface Stored {
  actualizadoAt: number;
  fuente: string;
  modelos: Record<string, OpenAiPrice>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const price = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);
/** USD por token → por millón, sin el ruido de coma flotante (2e-6 × 1e6 = 1.9999999999999998). */
const perMillion = (usdPerToken: number): number => Math.round(usdPerToken * 1e12) / 1e6;

/**
 * Los modelos de OpenAI de la lista de LiteLLM: proveedor `openai`, sin prefijo de región o de otro proveedor
 * (`us.openai.…`, `azure/…`) y con precio de entrada y salida. Lo demás se descarta.
 */
export function parseLiteLlmPrices(raw: unknown): Record<string, OpenAiPrice> {
  const modelos: Record<string, OpenAiPrice> = {};
  if (!isRecord(raw)) return modelos;
  for (const [id, entry] of Object.entries(raw)) {
    if (!isRecord(entry) || entry['litellm_provider'] !== 'openai' || id.includes('/') || id.includes('.openai.')) continue;
    const entrada = price(entry['input_cost_per_token']);
    const salida = price(entry['output_cost_per_token']);
    if (entrada === null || salida === null) continue;
    const lectura = price(entry['cache_read_input_token_cost']);
    const escritura = price(entry['cache_creation_input_token_cost']);
    modelos[id.toLowerCase()] = {
      entrada: perMillion(entrada),
      // Sin precio de caché, la lectura se cobra como entrada (es lo que pasa en los modelos sin caché).
      cacheLectura: perMillion(lectura ?? entrada),
      ...(escritura === null ? {} : { cacheEscritura: perMillion(escritura) }),
      salida: perMillion(salida),
    };
  }
  return modelos;
}

export interface OpenAiPricesDeps {
  uow: UnitOfWork;
  settings: SettingsService;
  logger: Logger;
  fetchFn?: typeof fetch;
  now?: () => number;
  url?: string;
}

/**
 * Precios de OpenAI para calcular el valor de los runs de Codex. Se guardan en la base (ajuste interno) para que
 * sobrevivan a un reinicio sin red; hasta la primera descarga valen los incluidos en esta versión.
 */
export class OpenAiPrices {
  private stored: Stored | null = null;
  private loaded = false;
  private error: string | null = null;
  private inflight: Promise<OpenAiPricesStatus> | null = null;
  private readonly now: () => number;
  private readonly url: string;

  constructor(private readonly deps: OpenAiPricesDeps) {
    this.now = deps.now ?? Date.now;
    this.url = deps.url ?? OPENAI_PRICES_URL;
  }

  private async load(): Promise<void> {
    if (this.loaded) return;
    const text = await this.deps.uow.repos.settings.get(STORE_KEY);
    try {
      const parsed = text === null ? null : (JSON.parse(text) as Stored);
      if (parsed !== null && typeof parsed.actualizadoAt === 'number' && isRecord(parsed.modelos)) this.stored = parsed;
    } catch {
      // Un valor corrupto equivale a no haber descargado nunca.
    }
    this.loaded = true;
  }

  async priceOf(modelo: string): Promise<OpenAiPrice | null> {
    await this.load();
    const id = modelo.toLowerCase();
    return this.stored?.modelos[id] ?? BUNDLED_OPENAI_PRICES[id] ?? null;
  }

  /** Costo de un run a precio de API; null si el modelo no tiene precio. */
  async costOf(modelo: string, tokens: OpenAiRunTokens): Promise<number | null> {
    const precio = await this.priceOf(modelo);
    return precio === null ? null : openAiRunCost(precio, tokens);
  }

  async status(): Promise<OpenAiPricesStatus> {
    await this.load();
    const automatica = (await this.deps.settings.get()).preciosOpenAI;
    return {
      actualizadoAt: this.stored?.actualizadoAt ?? null,
      fuente: this.stored?.fuente ?? INCLUIDOS,
      modelos: Object.keys({ ...BUNDLED_OPENAI_PRICES, ...this.stored?.modelos }).length,
      automatica,
      error: this.error,
    };
  }

  /** Descarga la lista ahora. Un fallo no borra los precios que ya había: queda en `error` del estado. */
  refresh(): Promise<OpenAiPricesStatus> {
    // Dos pedidos a la vez (el diario y el botón) comparten la misma descarga.
    this.inflight ??= this.download().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** La descarga diaria: solo si el ajuste está encendido y la lista tiene más de un día. */
  async refreshIfStale(): Promise<void> {
    await this.load();
    if (!(await this.deps.settings.get()).preciosOpenAI) return;
    if (this.stored !== null && this.now() - this.stored.actualizadoAt < PRICES_MAX_AGE_MS) return;
    await this.refresh();
  }

  private async download(): Promise<OpenAiPricesStatus> {
    await this.load();
    try {
      const response = await (this.deps.fetchFn ?? fetch)(this.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new Error('la lista es demasiado grande');
      const text = await response.text();
      if (text.length > MAX_BYTES) throw new Error('la lista es demasiado grande');
      const modelos = parseLiteLlmPrices(JSON.parse(text));
      if (Object.keys(modelos).length === 0) throw new Error('la lista no trae modelos de OpenAI');
      const stored: Stored = { actualizadoAt: this.now(), fuente: this.url, modelos };
      await this.deps.uow.repos.settings.set(STORE_KEY, JSON.stringify(stored));
      this.stored = stored;
      this.error = null;
      this.deps.logger.info({ modelos: Object.keys(modelos).length }, 'Precios de OpenAI actualizados');
    } catch (cause) {
      this.error = cause instanceof Error ? cause.message : String(cause);
      this.deps.logger.warn({ err: cause }, 'No se pudieron descargar los precios de OpenAI');
    }
    return this.status();
  }
}
