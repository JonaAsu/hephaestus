import { DIRECT_ROLE, VERIFICATION_AGENT, type EffectivenessRow, type Run, type TaskStep } from '@aisd/core';

interface Acc {
  runs: number;
  ok: number;
  fallidos: number;
  pasos: Set<string>;
  aLaPrimera: number;
  duracionMs: number;
  conDuracion: number;
  costoUsd: number;
  conCosto: number;
}

const empty = (): Acc => ({ runs: 0, ok: 0, fallidos: 0, pasos: new Set(), aLaPrimera: 0, duracionMs: 0, conDuracion: 0, costoUsd: 0, conCosto: 0 });

function add(acc: Acc, run: Run): void {
  acc.runs += 1;
  if (run.estado === 'ok') acc.ok += 1;
  else if (run.estado !== 'corriendo') acc.fallidos += 1;
  if (run.endedAt !== null) {
    acc.duracionMs += Math.max(0, run.endedAt - run.startedAt);
    acc.conDuracion += 1;
  }
  if (run.costoUsd !== null) {
    acc.costoUsd += run.costoUsd;
    acc.conCosto += 1;
  }
}

const rowOf = (clave: string, detalle: string | null, acc: Acc): EffectivenessRow => ({
  clave,
  detalle,
  runs: acc.runs,
  ok: acc.ok,
  fallidos: acc.fallidos,
  pasos: acc.pasos.size,
  aLaPrimera: acc.aLaPrimera,
  duracionMediaMs: acc.conDuracion === 0 ? null : Math.round(acc.duracionMs / acc.conDuracion),
  costoMedioUsd: acc.conCosto === 0 ? null : acc.costoUsd / acc.conCosto,
});

/**
 * Eficacia de los runs de AGENTE de un rango (las verificaciones no son de un modelo), agrupada por agente + modelo y
 * por plantilla. «A la primera» mide lo que importa: de los pasos que ya terminaron, cuántos quedaron bien con UNA
 * sola ejecución (sin fallar, sin que una verificación o un revisor los devolviera, sin reintento). Solo cuentan los
 * pasos cuyas ejecuciones se conocen (los runs de antes de «empezar de nuevo» ya no tienen paso). Pura.
 */
export function effectiveness(runs: readonly Run[], steps: readonly TaskStep[]): { porModelo: EffectivenessRow[]; porPlantilla: EffectivenessRow[] } {
  const stepById = new Map(steps.map((s) => [s.id, s]));
  const agentRuns = runs.filter((r) => r.agentId !== VERIFICATION_AGENT);
  const byStep = new Map<string, Run[]>();
  for (const run of agentRuns) if (run.stepId !== null) byStep.set(run.stepId, [...(byStep.get(run.stepId) ?? []), run]);

  const porModelo = new Map<string, { agentId: string; modelo: string; acc: Acc }>();
  const porPlantilla = new Map<string, Acc>();
  for (const run of agentRuns) {
    const key = `${run.agentId}\u0000${run.modelo}`;
    const modelo = porModelo.get(key) ?? { agentId: run.agentId, modelo: run.modelo, acc: empty() };
    add(modelo.acc, run);
    porModelo.set(key, modelo);
    const step = run.stepId === null ? undefined : stepById.get(run.stepId);
    if (step === undefined) continue;
    const plantilla = porPlantilla.get(step.rol) ?? empty();
    add(plantilla, run);
    porPlantilla.set(step.rol, plantilla);
  }

  for (const [stepId, stepRuns] of byStep) {
    const step = stepById.get(stepId);
    // Un paso que sigue corriendo todavía no tiene veredicto.
    if (step === undefined || stepRuns.some((r) => r.estado === 'corriendo')) continue;
    const first = stepRuns.reduce((a, b) => (a.startedAt <= b.startedAt ? a : b));
    const limpio = stepRuns.length === 1 && first.estado === 'ok';
    // El paso se le anota a quien lo empezó: si después lo retomó un respaldo, el que no pudo fue el primero.
    const modelo = porModelo.get(`${first.agentId}\u0000${first.modelo}`);
    if (modelo !== undefined) {
      modelo.acc.pasos.add(stepId);
      if (limpio) modelo.acc.aLaPrimera += 1;
    }
    const plantilla = porPlantilla.get(step.rol);
    if (plantilla !== undefined) {
      plantilla.pasos.add(stepId);
      if (limpio) plantilla.aLaPrimera += 1;
    }
  }

  const order = (a: EffectivenessRow, b: EffectivenessRow): number => b.runs - a.runs || a.clave.localeCompare(b.clave) || (a.detalle ?? '').localeCompare(b.detalle ?? '');
  return {
    porModelo: [...porModelo.values()].map(({ agentId, modelo, acc }) => rowOf(agentId, modelo, acc)).sort(order),
    porPlantilla: [...porPlantilla].map(([rol, acc]) => rowOf(rol === DIRECT_ROLE ? '' : rol, null, acc)).sort(order),
  };
}
