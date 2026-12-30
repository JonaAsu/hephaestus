/**
 * Veredicto de un paso de revisión: el revisor termina su respuesta diciendo si aprueba lo hecho o pide cambios. Con
 * «cambios», el pipeline le devuelve el trabajo al agente del paso anterior (el mismo mecanismo que una verificación
 * que falla) en vez de seguir adelante con algo que el propio revisor objetó.
 */
export type Verdict = 'aprobado' | 'cambios';

const MAX_CAMBIOS = 8_000;

/** Lo que se le agrega al prompt de un paso de revisión, siempre al final. */
export const VERDICT_INSTRUCTION = [
  '## Veredicto',
  '',
  'Terminá tu respuesta con un bloque como este. En la primera línea va `aprobado` (lo hecho cumple lo pedido y no hace falta tocarlo) o `cambios` (hay algo que corregir antes de seguir). Con `cambios`, debajo va la lista concreta de lo que hay que corregir, con archivo y motivo: es lo único que va a recibir quien lo corrija.',
  '',
  '```veredicto',
  'cambios',
  '- src/archivo.ts: qué está mal y cómo debería quedar.',
  '```',
  '',
  'Pedí cambios solo por problemas reales (errores, lo pedido sin hacer, algo que rompe); las preferencias de estilo van en el resto de la respuesta, no en el veredicto.',
].join('\n');

const BLOCK = /(?:^|\n)[ \t]*```veredicto[ \t]*\n([\s\S]*?)\n?[ \t]*```[ \t]*(?=\n|$)/g;

/**
 * Lee el veredicto de la respuesta de un revisor. Toma el ÚLTIMO bloque (pudo citar el formato antes). Lo escribió un
 * modelo: si no hay bloque o su primera línea no es una de las dos palabras, no hay veredicto (null) y el pipeline
 * sigue como si el paso fuera uno común. `cambios` sin detalle usa la respuesta entera como detalle.
 */
export function readVerdict(respuesta: string): { veredicto: Verdict | null; cambios: string } {
  const match = [...respuesta.matchAll(BLOCK)].at(-1);
  if (match === undefined) return { veredicto: null, cambios: '' };
  const [first = '', ...rest] = match[1]!.trim().split('\n');
  const palabra = first.trim().toLowerCase().replace(/[`*.:]/g, '');
  if (palabra === 'aprobado') return { veredicto: 'aprobado', cambios: '' };
  if (palabra !== 'cambios') return { veredicto: null, cambios: '' };
  const detalle = rest.join('\n').trim();
  const sinBloque = `${respuesta.slice(0, match.index)}${respuesta.slice(match.index + match[0].length)}`.trim();
  return { veredicto: 'cambios', cambios: (detalle === '' ? sinBloque : detalle).slice(0, MAX_CAMBIOS) };
}

/** Lo que recibe como corrección el agente al que el revisor le devuelve el trabajo. */
export function reviewFeedback(input: { orden: number; agentId: string; cambios: string }): string {
  return [`El revisor (paso ${input.orden}, ${input.agentId}) revisó lo que hiciste y pidió estos cambios antes de seguir:`, input.cambios.trim() === '' ? '(no detalló los cambios: revisá su respuesta en el historial de la tarea)' : input.cambios.trim()].join('\n\n');
}
