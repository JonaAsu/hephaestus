import type { RunHandle } from '@aisd/core';

export interface ActiveRun {
  runId: string;
  taskId: string;
  titulo: string;
  projectId: string;
  proyectoNombre: string;
  agentId: string;
  /** Clave de la sesión usada (`agente:sesión`); null si es una sesión nueva o una copia (fork): no hay con qué chocar. */
  sessionKey: string | null;
  sessionRef: string | null;
  startedAt: number;
  /** Corre en una copia de trabajo propia: no ocupa la carpeta del proyecto. */
  aislada?: boolean;
  handle: RunHandle;
  /** Por qué se pidió detener el run (cancelación del usuario, presupuesto, apagado…); null mientras nadie lo pidió. */
  cancelReason: string | null;
}

/** Registro en memoria de los runs que están corriendo ahora. La fuente de verdad duradera es la base de datos. */
export class ActiveRuns {
  private readonly byId = new Map<string, ActiveRun>();

  add(run: ActiveRun): void {
    this.byId.set(run.runId, run);
  }

  remove(runId: string): void {
    this.byId.delete(runId);
  }

  get(runId: string): ActiveRun | undefined {
    return this.byId.get(runId);
  }

  findByTask(taskId: string): ActiveRun | undefined {
    return [...this.byId.values()].find((run) => run.taskId === taskId);
  }

  list(): ActiveRun[] {
    return [...this.byId.values()].sort((a, b) => a.startedAt - b.startedAt);
  }

  get size(): number {
    return this.byId.size;
  }

  /** Proyectos cuya CARPETA tiene un run en marcha (los runs aislados no cuentan). */
  projects(): Set<string> {
    return new Set([...this.byId.values()].filter((run) => run.aislada !== true).map((run) => run.projectId));
  }

  sessions(): Set<string> {
    return new Set([...this.byId.values()].flatMap((run) => (run.sessionKey === null ? [] : [run.sessionKey])));
  }
}
