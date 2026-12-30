/**
 * Redactor de secretos para logs y eventos persistidos. Defensa en profundidad: la salida de un
 * agente puede contener claves (las lee de un .env, las imprime un comando) y se guarda en la base
 * y se muestra en la UI.
 */

export const REDACTED = '[REDACTED]';

const PATTERNS: readonly RegExp[] = [
  /sk-ant-[A-Za-z0-9_-]{20,}/g, // Anthropic
  /sk-[A-Za-z0-9_-]{20,}/g, // OpenAI / DeepSeek / compatibles
  /gh[pousr]_[A-Za-z0-9]{30,}/g, // GitHub
  /AKIA[0-9A-Z]{16}/g, // AWS access key id
  /AIza[0-9A-Za-z_-]{35}/g, // Google API key
  /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/g,
  /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWT
  /github_pat_[A-Za-z0-9_]{30,}/g, // GitHub (token de grano fino)
  /[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g, // Stripe
  /xox[abprs]-[A-Za-z0-9-]{10,}/g, // Slack
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, // clave privada PEM (y su cuerpo)
];

/** Valores conocidos más cortos que esto no se redactan: generarían falsos positivos por todos lados. */
const MIN_KNOWN_LENGTH = 8;

export function redactSecrets(text: string, knownSecrets: readonly string[] = []): string {
  let result = text;
  // Reemplazo literal (sin armar una RegExp con el secreto): nada que escapar y nada que pueda volverse un patrón.
  for (const secret of knownSecrets) {
    if (secret.length >= MIN_KNOWN_LENGTH) result = result.split(secret).join(REDACTED);
  }
  for (const pattern of PATTERNS) result = result.replace(pattern, REDACTED);
  return result;
}

/** Redacta todos los strings de un valor JSON (objetos y arrays anidados), sin mutar el original. */
export function redactDeep<T>(value: T, knownSecrets: readonly string[] = []): T {
  if (typeof value === 'string') return redactSecrets(value, knownSecrets) as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, knownSecrets)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, redactDeep(item, knownSecrets)]),
    ) as T;
  }
  return value;
}
