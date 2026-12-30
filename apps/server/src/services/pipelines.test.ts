import { afterEach, describe, expect, it, vi } from 'vitest';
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

const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };

describe('pipelines guardados', () => {
  it('guarda, lista por nombre, reemplaza el del mismo nombre y borra', async () => {
    h = await createHarness();
    const { pipelines } = h.runtime;
    const completo = await pipelines.save({ nombre: ' Implementar y verificar ', descripcion: 'Para cambios de lógica', pasos: [paso, { tipo: 'verificacion' }, { ...paso, tipo: 'revision', rol: 'revisar', permisos: 'planificar' }] });
    await pipelines.save({ nombre: 'Consulta', pasos: [{ ...paso, rol: '' }] });
    expect(completo).toMatchObject({ nombre: 'Implementar y verificar', descripcion: 'Para cambios de lógica' });
    expect(completo.pasos.map((p) => [p.tipo, p.agentId, p.rol, p.permisos])).toEqual([['agente', 'fake', 'implementar', null], ['verificacion', 'verificacion', 'verificacion', null], ['revision', 'fake', 'revisar', 'planificar']]);
    expect((await pipelines.list()).map((p) => p.nombre)).toEqual(['Consulta', 'Implementar y verificar']);

    const reemplazo = await pipelines.save({ nombre: 'implementar y VERIFICAR', pasos: [paso] });
    expect(reemplazo.id).toBe(completo.id);
    expect(await pipelines.list()).toHaveLength(2);
    expect((await pipelines.list()).find((p) => p.id === completo.id)!.pasos).toHaveLength(1);

    await pipelines.remove(completo.id);
    expect((await pipelines.list()).map((p) => p.nombre)).toEqual(['Consulta']);
    await expect(pipelines.remove(completo.id)).rejects.toThrow(/pipeline/);
  });

  it('rechaza lo inválido con el motivo y no aparece entre los ajustes visibles', async () => {
    h = await createHarness();
    const { pipelines } = h.runtime;
    await expect(pipelines.save({ nombre: '  ', pasos: [paso] })).rejects.toThrow(/nombre/);
    await expect(pipelines.save({ nombre: 'x', pasos: [{ tipo: 'verificacion' }] })).rejects.toThrow(/primer paso/);
    await expect(pipelines.save({ nombre: 'x', pasos: [{ ...paso, modelo: '--flag' }] })).rejects.toThrow(/modelo/);
    await pipelines.save({ nombre: 'x', pasos: [paso] });
    expect(JSON.stringify(await h.settings.get())).not.toContain('pipelines');
  });

  it('por la API: 201 al guardar, 204 al borrar, 400 con un paso inválido', async () => {
    h = await createHarness();
    app = await buildApp(h.appDeps(8040));
    const call = (method: 'GET' | 'POST' | 'DELETE', url: string, payload?: unknown) => app!.inject({ method, url, headers: { host: '127.0.0.1:8040' }, ...(payload === undefined ? {} : { payload: payload as object }) });
    const created = await call('POST', '/api/v1/pipelines', { nombre: 'Rápido', pasos: [paso] });
    expect(created.statusCode).toBe(201);
    expect((await call('GET', '/api/v1/pipelines')).json()).toHaveLength(1);
    expect((await call('POST', '/api/v1/pipelines', { nombre: 'Malo', pasos: [{ tipo: 'verificacion' }] })).statusCode).toBe(400);
    expect((await call('POST', '/api/v1/pipelines', { nombre: 'Malo', pasos: [{ ...paso, extra: 1 }] })).statusCode).toBe(400);
    expect((await call('DELETE', `/api/v1/pipelines/${created.json().id}`)).statusCode).toBe(204);
    expect((await call('DELETE', '/api/v1/pipelines/no-existe')).statusCode).toBe(404);
  });
});

describe('planificador de pipelines', () => {
  const respuesta = (value: unknown): string => `\`\`\`pipeline\n${JSON.stringify(value)}\n\`\`\``;

  async function setup(reply: string) {
    h = await createHarness();
    const complete = vi.spyOn(h.runtime.promptImprover, 'complete').mockResolvedValue(reply);
    return complete;
  }

  it('le pasa al motor los agentes y plantillas reales, la tarea como datos, y devuelve la propuesta ajustada', async () => {
    const complete = await setup(respuesta({ motivo: 'Cambio chico.', pasos: [{ agentId: 'fake', rol: 'directo', modelo: 'no-existe', esfuerzo: 'high' }] }));
    const plan = await h.runtime.pipelines.plan({ projectId: h.projectId, titulo: 'Amasar', descripcion: 'Agregar la levadura a la receta.' });
    expect(plan.motivo).toBe('Cambio chico.');
    expect(plan.pasos).toEqual([{ tipo: 'agente', agentId: 'fake', rol: 'directo', modelo: 'fake', esfuerzo: 'high', permisos: null }]);
    expect(plan.avisos.join(' ')).toMatch(/no tiene el modelo «no-existe»/);

    const [instructions, text, options] = complete.mock.calls[0]!;
    expect(instructions).toContain('- fake (');
    expect(instructions).toContain('NO está disponible'); // el componente no tiene comando de verificación
    expect(text).toContain('Título: Amasar');
    expect(text).toContain('Agregar la levadura a la receta.');
    expect(options).toMatchObject({ tarea: 'proponer el pipeline' });
  });

  it('con un comando de verificación en el componente, la verificación se ofrece y se acepta', async () => {
    const complete = await setup(respuesta({ pasos: [{ agentId: 'fake', rol: 'directo', modelo: 'fake' }, { tipo: 'verificacion' }] }));
    const [component] = await h.uow.repos.components.listByProject(h.projectId);
    await h.uow.repos.components.update(component!.id, { verificacion: 'pnpm test' });
    const plan = await h.runtime.pipelines.plan({ projectId: h.projectId, titulo: 'Amasar', descripcion: '' });
    expect(plan.pasos.map((p) => p.tipo)).toEqual(['agente', 'verificacion']);
    expect(complete.mock.calls[0]![0]).not.toContain('NO está disponible');
  });

  it('una propuesta que no se puede usar es un error de validación, no un pipeline a medias', async () => {
    await setup('Claro, te ayudo con la tarea: primero hay que…');
    await expect(h.runtime.pipelines.plan({ projectId: h.projectId, titulo: 'Amasar', descripcion: '' })).rejects.toThrow(/no respondió con un pipeline.*armalo a mano/);
    await expect(h.runtime.pipelines.plan({ projectId: h.projectId, titulo: ' ', descripcion: ' ' })).rejects.toThrow(/título o la descripción/);
    await expect(h.runtime.pipelines.plan({ projectId: 'no-existe', titulo: 'x', descripcion: '' })).rejects.toThrow(/proyecto/);
  });

  it('la ruta responde la propuesta y traduce el error del motor', async () => {
    await setup(respuesta({ motivo: 'Uno alcanza.', pasos: [{ agentId: 'fake', rol: 'directo', modelo: 'fake' }] }));
    app = await buildApp(h.appDeps(8040));
    const ok = await app.inject({ method: 'POST', url: '/api/v1/pipelines/proponer', headers: { host: '127.0.0.1:8040' }, payload: { projectId: h.projectId, titulo: 'Amasar' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ motivo: 'Uno alcanza.', pasos: [{ agentId: 'fake' }] });
  });
});
