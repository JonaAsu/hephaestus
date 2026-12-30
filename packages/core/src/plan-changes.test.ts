import { describe, expect, it } from 'vitest';
import { isPlanTaskLocked, keepLockedTasks, planTaskChanges } from './plan-changes';
import { cleanPlanContent, type PlanContent } from './plans';

const base = cleanPlanContent({ fases: [{ nombre: 'Masa', tareas: [{ titulo: 'Amasar' }, { titulo: 'Leudar' }, { titulo: 'Formar' }] }, { nombre: 'Horno', tareas: [{ titulo: 'Hornear' }] }, { nombre: 'Venta', tareas: [{ titulo: 'Vender' }] }] }, { componentIds: [] });
const claves = (c: PlanContent) => c.fases.map((f) => [f.clave, ...f.tareas.map((x) => x.clave)].join(' '));
const editar = (fn: (c: PlanContent) => void): PlanContent => {
  const copia = structuredClone(base);
  fn(copia);
  return copia;
};

describe('cambiar un plan aprobado', () => {
  it('fijas: lo hecho, en revisión, en marcha o archivado; pendientes y fallidas se pueden cambiar', () => {
    const fija = (estado: Parameters<typeof isPlanTaskLocked>[0]['estado'], archivada = false) => isPlanTaskLocked({ estado, archivada });
    expect((['backlog', 'lista', 'fallida', 'encolada', 'ejecutando', 'revision', 'hecha'] as const).filter((e) => fija(e))).toEqual(['encolada', 'ejecutando', 'revision', 'hecha']);
    expect(fija('fallida', true)).toBe(true);
  });

  it('sin cambios sobre las fijas deja el contenido igual, y respeta lo demás', () => {
    const editado = editar((c) => { c.fases[0]!.tareas[2]!.titulo = 'Bollar'; c.fases[2]!.tareas = []; });
    expect(keepLockedTasks(editado, base, new Set(['F1-T1', 'F2-T1']))).toEqual({ contenido: editado, conservadas: [] });
  });

  it('repone una fija editada, quitada o pasada de fase, en su lugar', () => {
    const fijas = new Set(['F1-T1', 'F1-T2', 'F2-T1']);
    const editado = editar((c) => {
      c.fases[0]!.tareas = [{ ...c.fases[0]!.tareas[0]!, descripcion: 'otra cosa' }, c.fases[0]!.tareas[2]!];
      c.fases[2]!.tareas.push(...c.fases[1]!.tareas.splice(0));
    });
    const { contenido, conservadas } = keepLockedTasks(editado, base, fijas);
    expect(contenido).toEqual(base);
    expect(conservadas.sort()).toEqual(['F1-T1', 'F1-T2', 'F2-T1']);
  });

  it('una fase entera quitada vuelve a su lugar solo con sus fijas', () => {
    const { contenido } = keepLockedTasks(editar((c) => void c.fases.splice(0, 2)), base, new Set(['F1-T2', 'F2-T1']));
    expect(claves(contenido)).toEqual(['F1 F1-T2', 'F2 F2-T1', 'F3 F3-T1']);
  });

  it('cuenta los cambios por clave', () => {
    const despues = editar((c) => { c.fases[0]!.tareas[0]!.criterios = 'x'; c.fases[2]!.tareas.push(...c.fases[0]!.tareas.splice(1, 1), { ...c.fases[0]!.tareas[0]!, clave: 'F3-T2' }); c.fases.splice(1, 1); });
    expect(planTaskChanges(base, despues)).toEqual({ nuevas: ['F3-T2'], modificadas: ['F1-T1', 'F1-T2'], quitadas: ['F2-T1'] });
  });
});
