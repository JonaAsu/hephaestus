import type { ProjectComponent, TaskStep } from './entities';
import type { NewStep } from './ports/repositories';

/**
 * Pasos de verificación: un paso del pipeline que NO usa un modelo. Ejecuta el comando de verificación que la persona
 * configuró en cada componente (tests, lint, build…) y, si falla, le devuelve la salida al paso del agente anterior
 * para que lo corrija, hasta un tope de vueltas. Así «el agente dice que terminó» pasa a ser «está comprobado».
 *
 * El comando lo escribe la persona en el catálogo, nunca un modelo: un agente no puede cambiar qué se ejecuta.
 */

/** Id reservado con el que figuran los pasos y los runs de verificación (no es un agente de `agents.json`). */
export const VERIFICATION_AGENT = 'verificacion';
export const VERIFICATION_ROLE = 'verificacion';
/** Los runs guardan un modelo; una verificación no tiene. */
export const VERIFICATION_MODEL = '-';

export const MAX_VERIFICATION_COMMAND = 500;

/** Cuánto de la salida de un comando que falló se le devuelve al agente (el final, que es donde está el error). */
export const FEEDBACK_MAX_LINES = 150;
export const FEEDBACK_MAX_CHARS = 8_000;

export const isVerification = (step: Pick<TaskStep, 'tipo'>): boolean => step.tipo === 'verificacion';

/** Un paso de revisión con veredicto (es un paso de agente: tiene agente, plantilla y modelo). */
export const isReview = (step: Pick<TaskStep, 'tipo'>): boolean => step.tipo === 'revision';

/** El paso de verificación tal como se guarda: sin agente, plantilla ni modelo reales. */
export function verificationStep(): NewStep {
  return { tipo: 'verificacion', agentId: VERIFICATION_AGENT, rol: VERIFICATION_ROLE, modelo: VERIFICATION_MODEL };
}

/**
 * Limpia un comando de verificación escrito por la persona. Devuelve null si queda vacío (= sin verificación) y
 * lanza con el motivo si no es válido: una sola línea, sin caracteres de control y de largo acotado.
 */
export function cleanVerificationCommand(raw: string | null | undefined): string | null {
  const value = (raw ?? '').trim();
  if (value === '') return null;
  // eslint-disable-next-line no-control-regex -- justamente se buscan caracteres de control (incluye saltos de línea)
  if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error('El comando de verificación va en una sola línea, sin caracteres de control.');
  if (value.length > MAX_VERIFICATION_COMMAND) throw new Error(`El comando de verificación no puede superar ${MAX_VERIFICATION_COMMAND} caracteres.`);
  return value;
}

export interface VerificationCommand {
  componente: string;
  cwd: string;
  comando: string;
}

/**
 * Qué ejecuta un paso de verificación: el comando de cada componente que la tarea toca (los que declara o, si no
 * declara ninguno, todos los del proyecto) y que tiene uno configurado, en el orden del catálogo.
 */
export function verificationCommands(componentIds: readonly string[], components: readonly ProjectComponent[]): VerificationCommand[] {
  const declared = components.filter((c) => componentIds.includes(c.id));
  return (declared.length > 0 ? declared : components).flatMap((c) =>
    c.verificacion === null || c.verificacion.trim() === '' ? [] : [{ componente: c.nombre, cwd: c.cwd, comando: c.verificacion }],
  );
}

/**
 * A quién le devuelve el trabajo una verificación que falló o un revisor que pidió cambios: el paso de agente común
 * más cercano ANTES (no otra verificación ni otro revisor, que no son quienes hacen el trabajo). null si no hay
 * ninguno: al principio del pipeline no hay a quién pedirle la corrección.
 */
export function loopTarget<S extends Pick<TaskStep, 'orden' | 'tipo'>>(steps: readonly S[], gate: Pick<TaskStep, 'orden'>): S | null {
  return [...steps].sort((a, b) => b.orden - a.orden).find((s) => s.orden < gate.orden && s.tipo === 'agente') ?? null;
}

/** El final de una salida, acotado en líneas y caracteres. */
export function tailOutput(text: string, maxLines = FEEDBACK_MAX_LINES, maxChars = FEEDBACK_MAX_CHARS): { texto: string; recortado: boolean } {
  const lines = text.replace(/\s+$/, '').split('\n');
  let tail = lines.slice(-maxLines).join('\n');
  let recortado = lines.length > maxLines;
  if (tail.length > maxChars) {
    tail = tail.slice(-maxChars);
    recortado = true;
  }
  return { texto: tail, recortado };
}

export interface VerificationFailure {
  componente: string;
  comando: string;
  /** null = el proceso no llegó a informar un código (no arrancó, lo mató una señal). */
  exitCode: number | null;
  salida: string;
}

/** Lo que recibe el agente como corrección: qué comando falló, con qué código y el final de su salida. */
export function verificationFeedback(failure: VerificationFailure): string {
  const { texto, recortado } = tailOutput(failure.salida);
  const codigo = failure.exitCode === null ? 'sin código de salida' : `código de salida ${failure.exitCode}`;
  return [
    `El comando de verificación del componente «${failure.componente}» falló (${codigo}):`,
    `\`${failure.comando}\``,
    texto === '' ? '(el comando no escribió nada)' : `${recortado ? 'Final de la salida' : 'Salida'}:\n\`\`\`\n${texto}\n\`\`\``,
    'No des el trabajo por terminado sin haber ejecutado vos el mismo comando y visto que pasa (si no podés ejecutarlo, decilo).',
  ].join('\n\n');
}
