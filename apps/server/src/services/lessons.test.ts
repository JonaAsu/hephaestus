import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../http/app';
import { createHarness, type Harness } from '../test/harness';

let h: Harness;
let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
  await h?.close();
});

describe('lecciones del proyecto', () => {
  it('se agregan, se listan de la más nueva a la más vieja, no se duplican y se borran', async () => {
    h = await createHarness();
    const { lessons } = h.runtime;
    const primera = await lessons.add(h.projectId, { texto: ' Los botones dicen «Guardar»,\nno OK. ' });
    h.db.clock.advance(10);
    await lessons.add(h.projectId, { texto: 'Los tests van junto al archivo.', origen: 'revision', taskId: 't1' });
    expect(primera).toMatchObject({ texto: 'Los botones dicen «Guardar», no OK.', origen: 'manual', taskId: null });
    expect((await lessons.list(h.projectId)).map((l) => [l.texto, l.origen])).toEqual([['Los tests van junto al archivo.', 'revision'], ['Los botones dicen «Guardar», no OK.', 'manual']]);

    expect((await lessons.add(h.projectId, { texto: 'los botones dicen «guardar», no ok.' })).id).toBe(primera.id);
    expect(await lessons.list(h.projectId)).toHaveLength(2);

    await lessons.remove(h.projectId, primera.id);
    expect(await lessons.list(h.projectId)).toHaveLength(1);
    await expect(lessons.remove(h.projectId, primera.id)).rejects.toThrow(/lección/);
    await expect(lessons.add('no-existe', { texto: 'x' })).rejects.toThrow(/proyecto/);
    await expect(lessons.add(h.projectId, { texto: '  ' })).rejects.toThrow(/Escribí la lección/);
  });

  it('tienen tope por proyecto y las de un proyecto borrado se descartan al guardar', async () => {
    h = await createHarness();
    const { lessons } = h.runtime;
    for (let i = 0; i < 40; i += 1) await lessons.add(h.projectId, { texto: `lección ${i}` });
    await expect(lessons.add(h.projectId, { texto: 'una más' })).rejects.toThrow(/ya tiene 40 lecciones/);

    const domain = (await h.uow.repos.domains.list())[0]!;
    const otro = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'despensa' });
    await lessons.add(otro.id, { texto: 'Solo harina 000.' });
    await h.uow.repos.projects.delete(otro.id);
    await lessons.remove(h.projectId, (await lessons.list(h.projectId))[0]!.id); // cualquier guardado limpia
    expect(await h.uow.repos.settings.get('interno.lecciones')).not.toContain('Solo harina 000.');
  });

  it('cada paso de agente del proyecto las recibe; con el ajuste apagado, no', async () => {
    h = await createHarness();
    await h.runtime.lessons.add(h.projectId, { texto: 'Los botones dicen «Guardar», no OK.' });
    const run = async (titulo: string) => {
      const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: 'x', paso: { agentId: 'fake', rol: 'directo', modelo: 'fake' } });
      await h.taskService.transition(task.id, 'lista');
      await h.taskService.transition(task.id, 'encolada');
      await h.worker.tick();
      await h.runtime.executor.drain();
      return h.adapter.requests.at(-1)!.prompt;
    };
    const prompt = await run('Uno');
    expect(prompt).toContain('## Lecciones de este proyecto');
    expect(prompt).toContain('- Los botones dicen «Guardar», no OK.');
    // También en una sesión que continúa: la lección pudo guardarse después de empezarla.
    expect(await run('Dos')).toContain('## Lecciones de este proyecto');
    await h.settings.update({ leccionesContexto: false });
    expect(await run('Tres')).not.toContain('## Lecciones de este proyecto');
  });

  it('por la API: alta, lista y baja; y «pedir cambios» con «recordar» la guarda como lección de la revisión', async () => {
    h = await createHarness();
    app = await buildApp(h.appDeps(8040));
    const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => app!.inject({ method, url, headers: { host: '127.0.0.1:8040' }, ...(payload === undefined ? {} : { payload: payload as object }) });
    const base = `/api/v1/projects/${h.projectId}/lecciones`;
    const created = await call('POST', base, { texto: 'Los tests van junto al archivo.' });
    expect(created.statusCode).toBe(201);
    expect((await call('GET', base)).json()).toHaveLength(1);
    expect((await call('POST', base, { texto: 'x'.repeat(700) })).statusCode).toBe(400);
    expect((await call('DELETE', `${base}/${created.json().id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `${base}/no-existe`)).statusCode).toBe(404);

    // Una tarea que llega a Revisión (el run se cortó por tiempo: hay trabajo parcial que mirar).
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: 's-1', modelo: 'fake' };
      yield { tipo: 'fin', ok: false, error: 'tiempo excedido' };
    };
    const enRevision = async (titulo: string) => {
      const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: 'x', paso: { agentId: 'fake', rol: 'directo', modelo: 'fake' } });
      await h.taskService.transition(task.id, 'lista');
      await h.taskService.transition(task.id, 'encolada');
      await h.worker.tick();
      await h.runtime.executor.drain();
      expect((await h.uow.repos.tasks.get(task.id))!.estado).toBe('revision');
      return task;
    };

    const sinRecordar = await enRevision('Amasar');
    expect((await call('POST', `/api/v1/tasks/${sinRecordar.id}/cambios`, { comentario: 'El botón dice «Guardar».' })).statusCode).toBe(200);
    expect((await call('GET', base)).json()).toHaveLength(0);
    await h.worker.tick();
    await h.runtime.executor.drain();

    const conRecordar = await enRevision('Hornear');
    const response = await call('POST', `/api/v1/tasks/${conRecordar.id}/cambios`, { comentario: 'El botón dice «Guardar».', recordar: true });
    expect(response.statusCode).toBe(200);
    expect(response.json()).not.toHaveProperty('avisoLeccion');
    expect((await call('GET', base)).json()).toMatchObject([{ texto: 'El botón dice «Guardar».', origen: 'revision', taskId: conRecordar.id }]);
    await h.worker.tick();
    await h.runtime.executor.drain();

    // Una corrección demasiado larga para ser lección: los cambios se piden igual y se avisa por qué no se guardó.
    const larga = await enRevision('Enfriar');
    const aviso = await call('POST', `/api/v1/tasks/${larga.id}/cambios`, { comentario: 'x'.repeat(700), recordar: true });
    expect(aviso.statusCode).toBe(200);
    expect(aviso.json().avisoLeccion).toMatch(/600 caracteres/);
    expect((await h.uow.repos.tasks.get(larga.id))!.estado).toBe('encolada');
  });
});
