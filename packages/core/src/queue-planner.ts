import type { WaitReason } from './dto';

/**
 * Planificador de la cola: función PURA que decide, para cada tarea encolada y en orden FIFO, si se
 * lanza ahora o por qué espera. No hace I/O: recibe una foto del estado y devuelve decisiones.
 * Esa pureza permite probarla de forma exhaustiva y usar la MISMA lógica para arrancar runs y para
 * explicarle a la persona por qué una tarea todavía no arrancó.
 *
 * Reglas (por orden de evaluación, para cada candidata):
 *  1. Si no se pudo resolver dónde ejecutarla → `error` (no espera: se informa y se saca de la cola).
 *  2. Cola pausada (a mano o por presupuesto diario) → espera.
 *     Proyecto con su presupuesto mensual agotado → espera (el resto de la cola sigue).
 *  3. Programada para más adelante → espera SIN bloquear su proyecto: está diferida a propósito y las
 *     tareas posteriores del mismo proyecto no tienen por qué esperarla.
 *  4. Relación: si otra tarea del mismo grupo se está ejecutando, o hay encolada una con orden menor,
 *     espera (las relacionadas corren de a una y en su orden). Tampoco bloquea su proyecto: su turno
 *     lo define el grupo, no el FIFO.
 *  5. Lock de PROYECTO: a lo sumo un run activo por proyecto, aunque sean agentes distintos (protege el
 *     working tree). También espera si una tarea ANTERIOR del mismo proyecto quedó esperando: el orden
 *     dentro de un proyecto es estrictamente FIFO, nadie se cuela.
 *     Una tarea AISLADA (corre en su propia copia de trabajo) no toma ni espera este lock.
 *  6. Lock de SESIÓN: a lo sumo un run activo por (agente, sesión), aunque sean proyectos distintos
 *     (las sesiones de Claude son de grupo y varios proyectos pueden compartirla).
 *  7. Sesión abierta en otro proceso (terminal) → espera.
 *  8. Capacidad global (paralelismo) → espera.
 *  Si nada lo impide → `lanzar`, y se reservan proyecto, sesión, grupo y un cupo para las siguientes.
 */

export interface PlannerCandidate {
  taskId: string;
  projectId: string;
  /** Clave de la sesión destino (`agente:sesión`); null si va a crear una sesión nueva (no hay con qué chocar). */
  sessionKey: string | null;
  /** Relación de dependencia a la que pertenece (grupo + posición), si tiene. */
  relacion?: { id: string; orden: number };
  /** No arrancar antes de esta hora. */
  programadaAt?: number | null;
  /** Su proyecto ya gastó el presupuesto del mes: espera (sin retener a nadie: todo el proyecto está igual). */
  sinPresupuesto?: boolean;
  /** Corre en su propia copia de trabajo: no compite por la carpeta del proyecto (ni la retiene). */
  aislada?: boolean;
  /** Si no se pudo resolver el destino de ejecución, el motivo. */
  resolveError?: string;
}

export interface PlannerState {
  /** Proyectos con un run activo. */
  activeProjects: ReadonlySet<string>;
  /** Claves de sesión con un run activo del dashboard. */
  activeSessions: ReadonlySet<string>;
  /** Claves de sesión abiertas en otro proceso. */
  externalBusySessions: ReadonlySet<string>;
  /** Grupos de relación con un run activo ahora mismo. */
  activeRelations: ReadonlySet<string>;
  /** Cupos libres: paralelismo - runs activos. */
  freeSlots: number;
  /** Hora actual (epoch-ms), para las tareas programadas. */
  now: number;
  paused: null | 'manual' | 'presupuesto-diario';
}

export type PlannerDecision =
  | { taskId: string; accion: 'lanzar' }
  | { taskId: string; accion: 'esperar'; razon: WaitReason }
  | { taskId: string; accion: 'error'; error: string };

export function planQueue(candidates: readonly PlannerCandidate[], state: PlannerState): PlannerDecision[] {
  const activeProjects = new Set(state.activeProjects);
  const activeSessions = new Set(state.activeSessions);
  const activeRelations = new Set(state.activeRelations);
  /** Proyectos cuya primera tarea ya quedó esperando: las siguientes del mismo proyecto no pueden adelantarla. */
  const blockedProjects = new Set<string>();
  /** Menor `orden` encolado por grupo: solo esa tarea del grupo puede aspirar a arrancar en esta pasada. */
  const minOrdenByRelation = new Map<string, number>();
  for (const c of candidates) {
    if (c.relacion === undefined) continue;
    const min = minOrdenByRelation.get(c.relacion.id);
    if (min === undefined || c.relacion.orden < min) minOrdenByRelation.set(c.relacion.id, c.relacion.orden);
  }
  let free = state.freeSlots;

  return candidates.map((candidate): PlannerDecision => {
    const { taskId, projectId, sessionKey, relacion } = candidate;
    const wait = (razon: WaitReason): PlannerDecision => {
      // Una tarea aislada que espera no frena a las demás del proyecto: no usa su carpeta.
      if (candidate.aislada !== true) blockedProjects.add(projectId);
      return { taskId, accion: 'esperar', razon };
    };
    /** Espera que NO retiene a las demás tareas del proyecto: la causa es propia, no competencia por el lock. */
    const waitAside = (razon: WaitReason): PlannerDecision => ({ taskId, accion: 'esperar', razon });

    if (candidate.resolveError !== undefined) return { taskId, accion: 'error', error: candidate.resolveError };

    if (state.paused !== null) return wait(state.paused === 'manual' ? 'pausada' : 'presupuesto-diario');
    if (candidate.sinPresupuesto === true) return waitAside('presupuesto-proyecto');
    if (candidate.programadaAt != null && candidate.programadaAt > state.now) return waitAside('programada');
    if (relacion !== undefined && (activeRelations.has(relacion.id) || relacion.orden > minOrdenByRelation.get(relacion.id)!)) {
      return waitAside('relacion');
    }
    if (candidate.aislada !== true && (activeProjects.has(projectId) || blockedProjects.has(projectId))) return wait('proyecto-ocupado');
    if (sessionKey !== null && activeSessions.has(sessionKey)) return wait('sesion-ocupada');
    if (sessionKey !== null && state.externalBusySessions.has(sessionKey)) return wait('sesion-terminal');
    if (free <= 0) return wait('capacidad');

    free -= 1;
    if (candidate.aislada !== true) activeProjects.add(projectId);
    if (sessionKey !== null) activeSessions.add(sessionKey);
    if (relacion !== undefined) activeRelations.add(relacion.id);
    return { taskId, accion: 'lanzar' };
  });
}

/** Clave de sesión para los locks. */
export const sessionKeyOf = (agentId: string, sessionRef: string | null): string | null =>
  sessionRef === null ? null : `${agentId}:${sessionRef}`;
