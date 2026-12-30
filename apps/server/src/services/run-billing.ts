import { facturacionOf, type Logger, type OpenAiRunTokens, type UnitOfWork } from '@aisd/core';
import type { AdapterEntry } from './adapters';
import type { OpenAiPrices } from './openai-prices';

/** Tokens de un run con la semántica de OpenAI; null si el agente no informó ninguno (no hay nada que cobrar). */
export function openAiTokens(u: { tokensIn?: number | null; tokensOut?: number | null; cacheLectura?: number | null; cacheEscritura?: number | null }): OpenAiRunTokens | null {
  if (u.tokensIn == null && u.tokensOut == null) return null;
  return { tokensIn: u.tokensIn ?? 0, tokensOut: u.tokensOut ?? 0, cacheLectura: u.cacheLectura ?? 0, cacheEscritura: u.cacheEscritura ?? 0 };
}

/** Agentes cuyo costo se calcula con la lista de precios de OpenAI: informan tokens, no dólares. */
export const pricedByOpenAi = (entry: AdapterEntry | undefined): boolean => entry?.config.tipo === 'codex';

/**
 * Pone al día los runs anteriores a esta versión: la facturación (según la conexión ACTUAL de cada agente, lo único
 * que se sabe de ellos) y el costo de los de Codex que quedaron sin él (con los precios de hoy). Nunca pisa un valor
 * que ya estaba.
 */
export async function backfillBilling(deps: { uow: UnitOfWork; adapters: ReadonlyMap<string, AdapterEntry>; prices: OpenAiPrices; logger: Logger }): Promise<void> {
  const { repos } = deps.uow;
  let facturados = 0;
  for (const entry of deps.adapters.values()) {
    const facturacion = facturacionOf(entry.config);
    if (facturacion !== null) facturados += await repos.runs.fillFacturacion(entry.config.id, facturacion);
  }

  const codex = [...deps.adapters.values()].filter(pricedByOpenAi).map((e) => e.config.id);
  let costeados = 0;
  for (const run of await repos.runs.listSinCosto(codex)) {
    const tokens = openAiTokens({ tokensIn: run.tokensIn, tokensOut: run.tokensOut, cacheLectura: run.tokensCacheLectura, cacheEscritura: run.tokensCacheEscritura });
    const costo = tokens === null ? null : await deps.prices.costOf(run.modelo, tokens);
    if (costo !== null && (await repos.runs.setCostoCalculado(run.id, costo))) costeados += 1;
  }
  if (facturados + costeados > 0) deps.logger.info({ facturados, costeados }, 'Runs anteriores puestos al día con su facturación y costo');
}
