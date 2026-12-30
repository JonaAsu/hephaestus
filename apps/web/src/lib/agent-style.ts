/** Color de cada tipo de agente: tokens del tema, con un valor legible en cada uno. Un tipo desconocido recibe uno estable derivado de su id. */
const BY_TIPO: Record<string, string> = {
  claude: 'var(--color-claude)',
  codex: 'var(--color-codex)',
  qwen: 'var(--color-qwen)',
  gemini: 'var(--color-gemini)',
  opencode: 'var(--color-opencode)',
};

const FALLBACK = [1, 2, 3, 4, 5].map((n) => `var(--color-agente-${n})`);

export function agentColor(agentId: string, tipo?: string): string {
  if (tipo !== undefined && BY_TIPO[tipo] !== undefined) return BY_TIPO[tipo]!;
  if (BY_TIPO[agentId] !== undefined) return BY_TIPO[agentId]!;
  let hash = 0;
  for (const char of agentId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FALLBACK[hash % FALLBACK.length]!;
}

/** Un color elegido por la persona (el de un dominio) usado como TEXTO: en el tema claro se oscurece para que se lea. */
export const legible = (color: string): string => (color.startsWith('var(') ? color : `color-mix(in srgb, ${color} var(--color-propio), var(--color-ink))`);

/** Fondo y borde translúcidos a partir de un color (chips y badges). Admite `#rrggbb` y tokens del tema. */
export function tint(color: string): { backgroundColor: string; borderColor: string; color: string } {
  return { backgroundColor: `color-mix(in srgb, ${color} 12%, transparent)`, borderColor: `color-mix(in srgb, ${color} 35%, transparent)`, color: legible(color) };
}
