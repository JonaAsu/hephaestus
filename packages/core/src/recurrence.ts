/**
 * Tareas recurrentes: una tarea con `repetirCadaDias` deja programada su próxima ocurrencia cuando termina de
 * ejecutarse (una copia nueva, en Lista, con hora; la original queda con su historial).
 */
const DAY_MS = 24 * 60 * 60 * 1000;

export const RECURRENCE_LIMITS = { min: 1, max: 365 } as const;

/**
 * Cuándo toca la próxima ocurrencia: la hora de la anterior más N días, corrida hacia adelante hasta quedar en el
 * futuro. Así una tarea «todos los lunes a las 9» sigue cayendo los lunes a las 9 aunque una ejecución se haya
 * atrasado, y un servidor apagado una semana no dispara las ocurrencias perdidas todas juntas.
 */
export function nextOccurrence(base: number, cadaDias: number, now: number): number {
  const step = Math.max(1, Math.floor(cadaDias)) * DAY_MS;
  if (base > now) return base + step;
  return base + (Math.floor((now - base) / step) + 1) * step;
}
