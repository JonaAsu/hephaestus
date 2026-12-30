import { afterEach, describe, expect, it } from 'vitest';
import { VERIFICATION_AGENT, type Run, type TaskStep } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { effectiveness } from './effectiveness';

let h: Harness;
afterEach(() => h?.close());

let seq = 0;
const run = (over: Partial<Run>): Run => ({ id: `r${++seq}`, taskId: 't1', stepId: null, agentId: 'fake', modelo: 'm1', estado: 'ok', startedAt: seq * 1000, endedAt: seq * 1000 + 500, costoUsd: null, ...over }) as Run;
const step = (id: string, rol: string): TaskStep => ({ id, taskId: 't1', rol, agentId: 'fake', modelo: 'm1', tipo: 'agente' }) as TaskStep;

describe('effectiveness', () => {
  it('cuenta «a la primera» solo los pasos con una única ejecución ok y se los anota a quien los empezó', () => {
    const steps = [step('s1', 'implementar'), step('s2', 'implementar'), step('s3', 'revisar'), step('s4', 'directo')];
    const runs = [
      run({ stepId: 's1', costoUsd: 2 }), //                               limpio
      run({ stepId: 's2', estado: 'fallo', modelo: 'm2' }), //            falló y lo retomó el respaldo
      run({ stepId: 's2', agentId: 'suplente', modelo: 'sup-1', costoUsd: 4 }),
      run({ stepId: 's3' }), //                                            ok, pero se repitió (lo devolvieron)
      run({ stepId: 's3' }),
      run({ stepId: 's4', estado: 'corriendo', endedAt: null }), //       todavía sin veredicto
      run({ stepId: 's1', agentId: VERIFICATION_AGENT, modelo: '-' }), // las verificaciones no cuentan
      run({ stepId: null }), //                                            de antes de «empezar de nuevo»
    ];
    const { porModelo, porPlantilla } = effectiveness(runs, steps);

    expect(porModelo.map((r) => [r.clave, r.detalle, r.runs, r.ok, r.fallidos, r.pasos, r.aLaPrimera])).toEqual([
      ['fake', 'm1', 5, 4, 0, 2, 1],
      ['fake', 'm2', 1, 0, 1, 1, 0],
      ['suplente', 'sup-1', 1, 1, 0, 0, 0],
    ]);
    expect(porModelo[0]).toMatchObject({ duracionMediaMs: 500, costoMedioUsd: 2 });
    expect(porModelo[1]!.costoMedioUsd).toBeNull();
    expect(porPlantilla.map((r) => [r.clave, r.runs, r.pasos, r.aLaPrimera])).toEqual([
      ['implementar', 3, 2, 1],
      ['revisar', 2, 1, 0],
      ['', 1, 0, 0],
    ]);
  });

  it('sin runs devuelve tablas vacías', () => {
    expect(effectiveness([], [])).toEqual({ porModelo: [], porPlantilla: [] });
  });

  it('el informe sale de los runs reales del rango', async () => {
    h = await createHarness();
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: '', paso: { agentId: 'fake', rol: 'directo', modelo: 'fake' } });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await h.runtime.executor.drain();

    const report = await h.runtime.reportService.effectiveness({});
    expect(report.porModelo).toMatchObject([{ clave: 'fake', detalle: 'fake', runs: 1, ok: 1, pasos: 1, aLaPrimera: 1 }]);
    expect(report.porPlantilla).toMatchObject([{ clave: '', runs: 1 }]);
    await expect(h.runtime.reportService.effectiveness({ desde: 10, hasta: 5 })).rejects.toThrow(/rango/);
  });
});
