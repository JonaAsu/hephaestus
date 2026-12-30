/**
 * Lecciones de un proyecto: correcciones que una persona quiere que los agentes no repitan («los botones dicen
 * Guardar, no OK», «los tests van junto al archivo»). Las escribe o las confirma una persona, nunca un modelo solo:
 * se guardan a mano o marcando «Recordarlo para este proyecto» al pedir cambios en una revisión. Viajan en el prompt
 * de cada paso de agente del proyecto.
 */
export interface ProjectLesson {
  id: string;
  texto: string;
  /** De dónde salió: escrita a mano o de un pedido de cambios en una revisión. */
  origen: 'manual' | 'revision';
  /** La tarea en cuya revisión se pidió (si vino de una). */
  taskId: string | null;
  createdAt: number;
}

export const LESSON_LIMITS = { texto: 600, porProyecto: 40, enPrompt: 4_000 } as const;

/** Encabezado bajo el que viajan en el prompt. */
export const LESSONS_HEADING = '## Lecciones de este proyecto';

/** Limpia el texto de una lección; lanza con el motivo si queda vacío o es demasiado largo. */
export function cleanLesson(raw: string): string {
  const texto = raw.replace(/\s+/g, ' ').trim();
  if (texto === '') throw new Error('Escribí la lección.');
  if (texto.length > LESSON_LIMITS.texto) throw new Error(`Una lección admite hasta ${LESSON_LIMITS.texto} caracteres: resumila en lo que hay que hacer distinto.`);
  return texto;
}

/**
 * Las lecciones como bloque de un prompt, las más nuevas primero y hasta el tope de caracteres; null si no hay.
 * Las escribió una persona, pero viajan a un agente con herramientas: van como lista, sin interpretarse.
 */
export function lessonsBlock(lessons: readonly ProjectLesson[]): string | null {
  const lines: string[] = [];
  let used = 0;
  for (const lesson of [...lessons].sort((a, b) => b.createdAt - a.createdAt)) {
    const line = `- ${lesson.texto}`;
    if (used + line.length > LESSON_LIMITS.enPrompt) break;
    lines.push(line);
    used += line.length + 1;
  }
  if (lines.length === 0) return null;
  return [LESSONS_HEADING, 'Correcciones que se pidieron antes en este proyecto. Tenelas en cuenta para no repetir lo mismo:', lines.join('\n')].join('\n\n');
}
