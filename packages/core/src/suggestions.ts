/** Una tarea que el agente propone al terminar: no se crea sola, la persona la elige desde la respuesta. */
export interface TaskSuggestion {
  titulo: string;
  descripcion: string;
}

const MAX_SUGERENCIAS = 10;
const MAX_TITULO = 200;
const MAX_DESCRIPCION = 2_000;

/** Lo que se le agrega al prompt, aparte del pedido, si la tarea pide sugerencias. */
export const SUGGESTIONS_INSTRUCTION = [
  '## Pasos siguientes',
  '',
  'Si al terminar ves pasos siguientes que valga la pena hacer y que no hiciste, agregalos al final de tu respuesta en un bloque como este; si no hay ninguno, no lo incluyas:',
  '',
  '```sugerencias',
  '[{"titulo": "Título corto de la tarea", "descripcion": "Qué hay que hacer y por qué, para quien la retome sin este contexto."}]',
  '```',
  '',
  `Solo lo que realmente importe (hasta ${MAX_SUGERENCIAS}). No hace falta repetirlos en el resto de la respuesta.`,
].join('\n');

const BLOCK = /(?:^|\n)[ \t]*```sugerencias[ \t]*\n([\s\S]*?)\n[ \t]*```[ \t]*(?=\n|$)/g;

const isSuggestion = (value: unknown): value is { titulo: string; descripcion?: unknown } => typeof value === 'object' && value !== null && typeof (value as { titulo?: unknown }).titulo === 'string';

/**
 * Separa las sugerencias del texto de una respuesta. Toma el ÚLTIMO bloque (el agente pudo citar el formato antes) y lo
 * quita del texto. Lo escribió un modelo: se acota y, si no se entiende, el texto queda tal cual y no hay sugerencias.
 */
export function splitSuggestions(respuesta: string): { texto: string; sugerencias: TaskSuggestion[] } {
  const match = [...respuesta.matchAll(BLOCK)].at(-1);
  if (match === undefined) return { texto: respuesta, sugerencias: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]!);
  } catch {
    return { texto: respuesta, sugerencias: [] };
  }
  if (!Array.isArray(parsed)) return { texto: respuesta, sugerencias: [] };
  const sugerencias = parsed
    .filter(isSuggestion)
    .map((s) => ({ titulo: s.titulo.trim().slice(0, MAX_TITULO), descripcion: typeof s.descripcion === 'string' ? s.descripcion.trim().slice(0, MAX_DESCRIPCION) : '' }))
    .filter((s) => s.titulo !== '')
    .slice(0, MAX_SUGERENCIAS);
  const start = match.index;
  return { texto: `${respuesta.slice(0, start)}${respuesta.slice(start + match[0].length)}`.trim(), sugerencias };
}
