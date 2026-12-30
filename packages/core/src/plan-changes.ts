import type { PlanContent, PlanTask, PlanTaskLink } from './plans';

/**
 * Cambiar un plan ya aprobado: lo que ya se ejecutó (o se está ejecutando) no se toca. La persona y el planificador
 * editan un borrador con TODO el plan; acá se decide qué tareas están fijas y se las devuelve a su lugar si faltan.
 */

/** Una tarea que ya corrió bien, espera revisión o está en marcha. Las pendientes y las fallidas sí se pueden cambiar. */
export const isPlanTaskLocked = (task: Pick<PlanTaskLink, 'estado' | 'archivada'>): boolean => task.archivada || !(task.estado === 'backlog' || task.estado === 'lista' || task.estado === 'fallida');

const sinComponentes = (tarea: PlanTask): string => JSON.stringify({ ...tarea, componentIds: [] });

/** Dónde va algo que faltaba: justo después del hermano anterior más cercano que siga estando; si no hay, al principio. */
function placeAfter<T extends { clave: string }>(orden: readonly T[], clave: string, presentes: readonly T[]): number {
  const antes = orden.slice(0, orden.findIndex((x) => x.clave === clave)).reverse();
  for (const previo of antes) {
    const at = presentes.findIndex((x) => x.clave === previo.clave);
    if (at !== -1) return at + 1;
  }
  return 0;
}

/**
 * El contenido con las tareas `fijas` tal como están en `base` (el plan aprobado): se deshace lo que se les cambió, y
 * las que se quitaron o se pasaron a otra fase vuelven a la suya. `conservadas`: las que hubo que reponer.
 */
export function keepLockedTasks(contenido: PlanContent, base: PlanContent, fijas: ReadonlySet<string>): { contenido: PlanContent; conservadas: string[] } {
  const original = new Map(base.fases.flatMap((fase) => fase.tareas.filter((tarea) => fijas.has(tarea.clave)).map((tarea) => [tarea.clave, { fase: fase.clave, tarea }] as const)));
  const conservadas = new Set<string>();
  const fases = contenido.fases.map((fase) => ({
    ...fase,
    tareas: fase.tareas.flatMap((tarea) => {
      const fija = original.get(tarea.clave);
      if (fija === undefined) return [tarea];
      if (fija.fase !== fase.clave) return [];
      if (sinComponentes(tarea) !== sinComponentes(fija.tarea)) conservadas.add(tarea.clave);
      return [fija.tarea];
    }),
  }));
  for (const faseBase of base.fases) {
    const propias = faseBase.tareas.filter((tarea) => original.has(tarea.clave));
    if (propias.length === 0) continue;
    let fase = fases.find((x) => x.clave === faseBase.clave);
    if (fase === undefined) {
      fase = { ...faseBase, tareas: [] };
      fases.splice(placeAfter(base.fases, faseBase.clave, fases), 0, fase);
    }
    for (const tarea of propias) {
      if (fase.tareas.some((x) => x.clave === tarea.clave)) continue;
      conservadas.add(tarea.clave);
      fase.tareas.splice(placeAfter(faseBase.tareas, tarea.clave, fase.tareas), 0, tarea);
    }
  }
  return { contenido: { ...contenido, fases }, conservadas: [...conservadas] };
}

/** Qué tareas cambian entre dos versiones, por clave. Una que cambia de fase cuenta como modificada. */
export function planTaskChanges(antes: PlanContent, despues: PlanContent): { nuevas: string[]; modificadas: string[]; quitadas: string[] } {
  const tareas = (c: PlanContent) => new Map(c.fases.flatMap((f) => f.tareas.map((x) => [x.clave, JSON.stringify([f.clave, x])] as const)));
  const [ta, td] = [tareas(antes), tareas(despues)];
  return {
    nuevas: [...td.keys()].filter((k) => !ta.has(k)),
    modificadas: [...td].filter(([k, v]) => ta.has(k) && ta.get(k) !== v).map(([k]) => k),
    quitadas: [...ta.keys()].filter((k) => !td.has(k)),
  };
}
