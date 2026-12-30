import { afterEach, describe, expect, it } from 'vitest';
import type { RunEvent } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { fold, snippet } from './search';

let h: Harness;
afterEach(() => h?.close());

describe('búsqueda global', () => {
  it('fold y snippet ignoran acentos y mayúsculas y recortan alrededor de la coincidencia', () => {
    expect(fold('PÉRDIDA de Masa')).toBe('perdida de masa');
    expect(snippet('uno\n dos   tres', 'DOS')).toBe('uno dos tres');
    const largo = `${'a '.repeat(60)}levadura ${'b '.repeat(120)}`;
    const piece = snippet(largo, 'levadura')!;
    expect(piece.startsWith('…')).toBe(true);
    expect(piece.endsWith('…')).toBe(true);
    expect(piece).toContain('levadura');
    expect(snippet(null, 'x')).toBeNull();
  });

  it('encuentra tareas, archivadas, proyectos por componente y ejecuciones por su respuesta', async () => {
    h = await createHarness();
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's1', modelo: 'fake' };
      yield { tipo: 'fin', ok: true, resumen: 'Agregué la levadura a la receta.' };
    };
    const paso = { agentId: 'fake', rol: 'directo', modelo: 'fake' };
    const porTitulo = await h.taskService.create({ projectId: h.projectId, titulo: 'Revisar la LEVADURA', descripcion: '', paso });
    const porDescripcion = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: 'Falta la levádura en la mezcla', paso });
    await h.taskService.create({ projectId: h.projectId, titulo: 'Hornear', descripcion: 'nada que ver', paso });
    const hecha = await h.taskService.create({ projectId: h.projectId, titulo: 'Comprar levadura', descripcion: '', paso });
    await h.taskService.transition(hecha.id, 'lista');
    await h.taskService.transition(hecha.id, 'encolada');
    await h.worker.tick();
    await h.runtime.executor.drain();
    await h.taskService.archive(hecha.id);

    const r = await h.runtime.search.search('  levadura ');
    expect(r.q).toBe('levadura');
    // El título manda sobre la descripción; la archivada va aparte.
    expect(r.tareas.map((t) => t.id)).toEqual([porTitulo.id, porDescripcion.id]);
    expect(r.tareas[0]).toMatchObject({ proyecto: 'proyecto', extracto: null });
    expect(r.tareas[1]!.extracto).toContain('levádura');
    expect(r.archivadas.map((t) => t.id)).toEqual([hecha.id]);
    expect(r.ejecuciones).toMatchObject([{ taskId: hecha.id, agentId: 'fake', estado: 'ok', extracto: 'Agregué la levadura a la receta.' }]);
    expect(r.proyectos).toEqual([]);

    expect((await h.runtime.search.search('proyecto-fake')).proyectos).toMatchObject([{ id: h.projectId, nombre: 'proyecto', componente: 'api' }]);
    expect((await h.runtime.search.search('proyecto')).proyectos).toMatchObject([{ componente: null, dominio: 'Dominio' }]);
    expect(await h.runtime.search.search('zzzz')).toMatchObject({ tareas: [], archivadas: [], proyectos: [], ejecuciones: [] });
  });

  it('rechaza búsquedas demasiado cortas o largas', async () => {
    h = await createHarness();
    await expect(h.runtime.search.search(' a ')).rejects.toThrow(/al menos 2/);
    await expect(h.runtime.search.search('x'.repeat(101))).rejects.toThrow(/no puede superar/);
  });
});
