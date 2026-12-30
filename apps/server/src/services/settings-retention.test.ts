import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings, silentLogger } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { ValidationError } from './errors';
import { archiveOldDone, compactOldRuns } from './retention';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ ajustesDeFabrica: true });
});
afterEach(() => h.close());

describe('SettingsService', () => {
  it('sin nada guardado devuelve los valores por defecto', async () => {
    expect(await h.settings.get()).toEqual(defaultSettings());
  });

  it('guarda y lee un cambio parcial, conservando el resto', async () => {
    await h.settings.update({ paralelismo: 5 });
    await h.settings.update({ retencionDias: 90 });
    expect(await h.settings.get()).toMatchObject({ paralelismo: 5, retencionDias: 90, presupuestoDiarioMin: 0 });
  });

  it('es TODO O NADA: un valor inválido impide guardar también los válidos del mismo cambio', async () => {
    await expect(h.settings.update({ paralelismo: 8, retencionDias: 0 })).rejects.toBeInstanceOf(ValidationError);
    expect((await h.settings.get()).paralelismo).toBe(3); // el 8 válido tampoco se guardó
  });

  it('el mensaje de error nombra los ajustes por su etiqueta legible', async () => {
    await expect(h.settings.update({ paralelismo: 99 })).rejects.toThrow(/Runs en paralelo: debe estar entre 1 y 16/);
    await expect(h.settings.update({ inventado: 1 })).rejects.toThrow(/inventado: ajuste desconocido/);
  });

  it('avisa a los oyentes con los ajustes ya actualizados, y un oyente roto no impide el cambio ni a los demás', async () => {
    const ok = vi.fn();
    h.settings.onChange(() => {
      throw new Error('oyente roto');
    });
    h.settings.onChange(ok);
    await h.settings.update({ paralelismo: 4 });
    expect(ok).toHaveBeenCalledWith(expect.objectContaining({ paralelismo: 4 }));
    expect((await h.settings.get()).paralelismo).toBe(4);
  });

  it('un cambio inválido NO avisa a los oyentes', async () => {
    const listener = vi.fn();
    h.settings.onChange(listener);
    await h.settings.update({ paralelismo: 0 }).catch(() => undefined);
    expect(listener).not.toHaveBeenCalled();
  });

  it('se puede dejar de escuchar', async () => {
    const listener = vi.fn();
    const off = h.settings.onChange(listener);
    off();
    await h.settings.update({ paralelismo: 4 });
    expect(listener).not.toHaveBeenCalled();
  });

  it('un valor corrupto guardado a mano en la base cae al default sin romper nada', async () => {
    await h.uow.repos.settings.set('paralelismo', 'cualquier-cosa');
    expect((await h.settings.get()).paralelismo).toBe(3);
  });
});

describe('compactOldRuns (retención)', () => {
  async function runEndedDaysAgo(days: number, estado: 'ok' | 'fallo' = 'ok') {
    const project = (await h.uow.repos.projects.list())[0]!;
    const task = await h.uow.repos.tasks.create({ projectId: project.id, titulo: `hace ${days} d`, descripcion: '' });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    await h.uow.repos.runEvents.append(run.id, [{ tipo: 'texto', payload: 'x' }]);
    await h.uow.repos.runs.finish(run.id, estado);
    // Se retrocede la fecha de fin para simular antigüedad, sin depender de esperar.
    h.db.context.sqlite.prepare('UPDATE runs SET ended_at = ? WHERE id = ?').run(h.db.clock.now() - days * 86_400_000, run.id);
    return { run, task };
  }
  const prune = () => compactOldRuns({ uow: h.uow, settings: h.settings, logger: silentLogger, now: () => h.db.clock.now() });

  it('compacta los runs terminados más viejos que la retención (sin eventos, el run queda) y no toca los recientes', async () => {
    const viejo = await runEndedDaysAgo(40);
    const reciente = await runEndedDaysAgo(5);

    expect(await prune()).toBe(1); // retención por defecto: 30 días
    expect((await h.uow.repos.runs.get(viejo.run.id))?.compactadaAt).toEqual(expect.any(Number));
    expect(await h.uow.repos.runEvents.lastSeq(viejo.run.id)).toBe(0);
    expect((await h.uow.repos.runs.get(reciente.run.id))?.compactadaAt).toBeNull();
    expect(await h.uow.repos.runEvents.lastSeq(reciente.run.id)).toBe(1);
  });

  it('las TAREAS se conservan aunque se compacten sus runs', async () => {
    const viejo = await runEndedDaysAgo(100);
    await prune();
    expect(await h.uow.repos.tasks.get(viejo.task.id)).not.toBeNull();
  });

  it('respeta el ajuste de retención', async () => {
    await runEndedDaysAgo(10);
    await h.settings.update({ retencionDias: 7 });
    expect(await prune()).toBe(1);
  });

  it('nunca borra un run en curso, por viejo que sea', async () => {
    const project = (await h.uow.repos.projects.list())[0]!;
    const task = await h.uow.repos.tasks.create({ projectId: project.id, titulo: 't', descripcion: '' });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    h.db.clock.advance(400 * 86_400_000);
    expect(await prune()).toBe(0);
    expect(await h.uow.repos.runs.get(run.id)).not.toBeNull();
  });

  it('es idempotente y no falla sin nada que borrar', async () => {
    expect(await prune()).toBe(0);
    await runEndedDaysAgo(60);
    expect(await prune()).toBe(1);
    expect(await prune()).toBe(0);
  });
});

describe('archiveOldDone (archivado automático)', () => {
  const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
  const hechaHace = async (dias: number, titulo: string) => {
    const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: '', paso });
    for (const to of ['lista', 'encolada', 'ejecutando', 'hecha'] as const) await h.uow.repos.tasks.transition(task.id, to);
    h.db.clock.advance(dias * 86_400_000);
    return task;
  };

  it('archiva las hechas más viejas que el ajuste y deja las recientes', async () => {
    await h.settings.update({ archivarHechasDias: 7 });
    await hechaHace(10, 'vieja'); // terminó hace 10 días
    await hechaHace(1, 'reciente'); // hace 1 día

    expect(await archiveOldDone({ uow: h.uow, settings: h.settings, logger: silentLogger, now: () => h.db.clock.now() })).toBe(1);
    const board = await h.taskService.board();
    expect(board.map((c) => c.titulo)).toEqual(['reciente']);
    expect((await h.taskService.archiveList({ limit: 10, offset: 0 })).items.map((i) => i.titulo)).toEqual(['vieja']);
  });

  it('con 0 (solo manual) no archiva nada', async () => {
    await h.settings.update({ archivarHechasDias: 0 });
    await hechaHace(400, 'viejisima');
    expect(await archiveOldDone({ uow: h.uow, settings: h.settings, logger: silentLogger, now: () => h.db.clock.now() })).toBe(0);
    expect(await h.taskService.board()).toHaveLength(1);
  });
});
