/**
 * Precios por millón de tokens de los modelos de Anthropic (tarifa de la API de primera parte, 2026-10).
 *
 * Existen porque Claude Code informa `total_cost_usd` ACUMULADO de la sesión: al retomar una sesión arrastra lo
 * que ya llevaba gastado (también el uso interactivo), así que no sirve como costo de un run. El costo por run se
 * calcula con el uso de cada mensaje y esta tabla. Con suscripción es el equivalente en precio de API, no lo que
 * se paga. Un modelo que no está acá no tiene costo (null): mejor "no informado" que un número inventado.
 */
export interface ModelPrice {
  entrada: number;
  salida: number;
  /** Lectura de caché. La escritura se cobra 1,25× (TTL 5 min) o 2× (TTL 1 h) la entrada. */
  cacheLectura: number;
  /** Prompts de más de `largo.desde` tokens se cobran con estos precios (Haiku 5.5). */
  largo?: { desde: number; entrada: number; salida: number; cacheLectura: number };
}

/** Ordenados de más específico a menos: se elige el primer prefijo que coincide con el id del modelo. */
const PRECIOS: ReadonlyArray<[prefijo: string, precio: ModelPrice]> = [
  ['claude-fable-5-1', { entrada: 10, salida: 50, cacheLectura: 0.25 }],
  ['claude-mythos-5-1', { entrada: 10, salida: 50, cacheLectura: 0.25 }],
  ['claude-fable-5', { entrada: 10, salida: 50, cacheLectura: 1 }],
  ['claude-opus-5-5', { entrada: 4, salida: 20, cacheLectura: 0.2 }],
  ['claude-opus-5', { entrada: 5, salida: 25, cacheLectura: 0.5 }],
  ['claude-opus-4', { entrada: 5, salida: 25, cacheLectura: 0.5 }],
  ['claude-sonnet-5-5', { entrada: 2, salida: 10, cacheLectura: 0.2 }],
  ['claude-sonnet-5', { entrada: 2, salida: 10, cacheLectura: 0.2 }],
  ['claude-sonnet-4', { entrada: 3, salida: 15, cacheLectura: 0.3 }],
  ['claude-haiku-5-5', { entrada: 0.1, salida: 0.5, cacheLectura: 0.01, largo: { desde: 100_000, entrada: 0.5, salida: 2.5, cacheLectura: 0.05 } }],
  ['claude-haiku-4', { entrada: 1, salida: 5, cacheLectura: 0.1 }],
];

export function priceOf(modelo: string): ModelPrice | null {
  const id = modelo.toLowerCase();
  return PRECIOS.find(([prefijo]) => id.startsWith(prefijo))?.[1] ?? null;
}

/** Uso de UNA llamada al modelo (un mensaje del asistente). */
export interface MessageUsage {
  entrada: number;
  salida: number;
  cacheLectura: number;
  cacheEscritura5m: number;
  cacheEscritura1h: number;
}

/** Tamaño del prompt de esa llamada: lo que el modelo tuvo que leer (el contexto de la sesión en ese momento). */
export const promptTokens = (u: MessageUsage): number => u.entrada + u.cacheLectura + u.cacheEscritura5m + u.cacheEscritura1h;

/** Costo en USD de una llamada; null si el modelo no tiene precio conocido. */
export function messageCost(modelo: string, u: MessageUsage): number | null {
  const precio = priceOf(modelo);
  if (precio === null) return null;
  const tarifa = precio.largo !== undefined && promptTokens(u) > precio.largo.desde ? precio.largo : precio;
  const porMillon =
    u.entrada * tarifa.entrada +
    u.cacheEscritura5m * tarifa.entrada * 1.25 +
    u.cacheEscritura1h * tarifa.entrada * 2 +
    u.cacheLectura * tarifa.cacheLectura +
    u.salida * tarifa.salida;
  return porMillon / 1_000_000;
}

/**
 * Precio de un modelo de OpenAI en USD por millón de tokens. No hay tabla fija: el servidor descarga la lista pública
 * de precios cada tanto (`services/openai-prices.ts`) porque Codex informa tokens, no dólares.
 */
export interface OpenAiPrice {
  entrada: number;
  cacheLectura: number;
  /** Escritura en caché; si la lista no la trae, se cobra como entrada. */
  cacheEscritura?: number;
  salida: number;
}

/** Tokens de un run de Codex con la semántica de OpenAI: `tokensIn` YA incluye los de caché (lectura y escritura). */
export interface OpenAiRunTokens {
  tokensIn: number;
  tokensOut: number;
  cacheLectura: number;
  cacheEscritura: number;
}

/**
 * Costo en USD de un run de OpenAI a precio de API (tarifa base). Codex informa el uso sumado del turno, no por
 * llamada, así que no se puede aplicar el recargo de los prompts largos (>272k): con prompts así es un piso.
 */
export function openAiRunCost(precio: OpenAiPrice, u: OpenAiRunTokens): number {
  const nuevos = Math.max(0, u.tokensIn - u.cacheLectura - u.cacheEscritura);
  const porMillon =
    nuevos * precio.entrada + u.cacheLectura * precio.cacheLectura + u.cacheEscritura * (precio.cacheEscritura ?? precio.entrada) + u.tokensOut * precio.salida;
  return porMillon / 1_000_000;
}
