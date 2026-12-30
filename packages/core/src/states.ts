/**
 * Máquinas de estado explícitas. Toda mutación de estado en el sistema pasa por acá:
 * una transición no listada es un bug y se rechaza con InvalidTransitionError.
 */

export class InvalidTransitionError extends Error {
  constructor(
    readonly entity: string,
    readonly from: string,
    readonly to: string,
  ) {
    super(`Transición inválida en ${entity}: ${from} → ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

export interface StateMachine<S extends string> {
  readonly entity: string;
  readonly states: readonly S[];
  allowedFrom(from: S): readonly S[];
  can(from: S, to: S): boolean;
  assert(from: S, to: S): void;
  isTerminal(state: S): boolean;
}

function defineMachine<S extends string>(entity: string, table: Record<S, readonly S[]>): StateMachine<S> {
  const states = Object.keys(table) as S[];
  return {
    entity,
    states,
    allowedFrom: (from) => table[from],
    can: (from, to) => table[from].includes(to),
    assert(from, to) {
      if (!table[from].includes(to)) throw new InvalidTransitionError(entity, from, to);
    },
    isTerminal: (state) => table[state].length === 0,
  };
}

// --- Tareas -----------------------------------------------------------------

export const TASK_ESTADOS = ['backlog', 'lista', 'encolada', 'ejecutando', 'revision', 'hecha', 'fallida'] as const;
export type TaskEstado = (typeof TASK_ESTADOS)[number];

export const taskMachine = defineMachine<TaskEstado>('tarea', {
  backlog: ['lista', 'encolada'],
  lista: ['backlog', 'encolada'],
  // encolada → lista/backlog = desencolar / cancelar antes de arrancar
  encolada: ['lista', 'backlog', 'ejecutando'],
  // revision: terminó con denegaciones, un paso falló/se canceló o el server cayó.
  // ejecutando → encolada: un paso del pipeline terminó bien y quedan más; la tarea vuelve a la cola para el siguiente.
  ejecutando: ['hecha', 'fallida', 'revision', 'encolada'],
  revision: ['lista', 'backlog', 'encolada', 'hecha', 'fallida'],
  fallida: ['lista', 'backlog', 'encolada'],
  // hecha → lista/backlog = reabrir
  hecha: ['lista', 'backlog'],
});

/**
 * Transiciones que una PERSONA puede pedir desde la UI. Es un subconjunto de `taskMachine`: `ejecutando`
 * solo lo fija el worker (y se sale de él cancelando el run), y no se puede forzar `hecha`/`fallida`
 * desde un estado que no pasó por una ejecución.
 */
export const USER_TASK_TRANSITIONS: Readonly<Record<TaskEstado, readonly TaskEstado[]>> = {
  backlog: ['lista', 'encolada'],
  lista: ['backlog', 'encolada'],
  encolada: ['lista', 'backlog'],
  ejecutando: [],
  revision: ['encolada', 'hecha', 'fallida', 'lista', 'backlog'],
  fallida: ['encolada', 'lista', 'backlog'],
  hecha: ['lista', 'backlog'],
};

export function canUserTransition(from: TaskEstado, to: TaskEstado): boolean {
  return USER_TASK_TRANSITIONS[from].includes(to);
}

// --- Runs -------------------------------------------------------------------

export const RUN_ESTADOS = ['corriendo', 'ok', 'fallo', 'cancelado', 'interrumpido'] as const;
export type RunEstado = (typeof RUN_ESTADOS)[number];

export const runMachine = defineMachine<RunEstado>('run', {
  corriendo: ['ok', 'fallo', 'cancelado', 'interrumpido'],
  ok: [],
  fallo: [],
  cancelado: [],
  interrumpido: [],
});

// --- Pasos de pipeline ------------------------------------------------------

export const STEP_ESTADOS = ['pendiente', 'corriendo', 'ok', 'fallo', 'cancelado', 'saltado'] as const;
export type StepEstado = (typeof STEP_ESTADOS)[number];

export const stepMachine = defineMachine<StepEstado>('paso', {
  pendiente: ['corriendo', 'saltado', 'cancelado'],
  corriendo: ['ok', 'fallo', 'cancelado'],
  // ok → pendiente: una verificación que falla devuelve el trabajo al paso del agente, que se repite con la corrección.
  ok: ['pendiente'],
  // Reintento desde Revisión: los pasos no-ok vuelven a pendiente y se reanuda en el primero.
  fallo: ['pendiente'],
  cancelado: ['pendiente'],
  saltado: ['pendiente'],
});

// --- Aprobaciones -----------------------------------------------------------

export const APPROVAL_ESTADOS = ['pendiente', 'permitido', 'denegado', 'expirado'] as const;
export type ApprovalEstado = (typeof APPROVAL_ESTADOS)[number];

export const approvalMachine = defineMachine<ApprovalEstado>('aprobación', {
  pendiente: ['permitido', 'denegado', 'expirado'],
  permitido: [],
  denegado: [],
  expirado: [],
});
