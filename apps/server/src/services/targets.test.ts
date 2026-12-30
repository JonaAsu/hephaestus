import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import { ValidationError } from './errors';
import { resolveTarget } from './targets';

let h: Harness;
beforeEach(async () => {
  h = await createHarness();
});
afterEach(() => h.close());

const resolve = (task: { componentIds?: string[] }, step: { sessionRef?: string | null } = {}) =>
  resolveTarget({ repos: h.uow.repos, adapter: h.adapter }, { projectId: h.projectId, componentIds: task.componentIds ?? [] }, { agentId: 'fake', ...step });

describe('resolveTarget — prioridad', () => {
  it('3) sin sesión elegida ni vínculo: sesión nueva en el primer componente del proyecto', async () => {
    expect(await resolve({})).toEqual({ cwd: h.cwd, sessionRef: null, claveSerializacion: `proyecto:${h.projectId}`, origen: 'componente' });
  });

  it('3) usa el componente que la tarea declara, no el primero del proyecto', async () => {
    const second = await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'web', tipo: 'front', cwd: '/tmp/web' });
    expect((await resolve({ componentIds: [second.id] })).cwd).toBe('/tmp/web');
  });

  it('3) ignora componentes declarados que ya no existen y cae al primero del proyecto', async () => {
    expect((await resolve({ componentIds: ['borrado'] })).cwd).toBe(h.cwd);
  });

  it('2) el vínculo del proyecto gana sobre el componente, y manda su cwd y sesión', async () => {
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'vinculada', cwd: '/grupo' });
    expect(await resolve({})).toMatchObject({ cwd: '/grupo', sessionRef: 'vinculada', origen: 'vinculo' });
  });

  it('el vínculo es por agente: el de otro agente no aplica', async () => {
    await h.uow.repos.bindings.bind({ agentId: 'otro-agente', projectId: h.projectId, sessionRef: 'x', cwd: '/grupo' });
    expect((await resolve({})).origen).toBe('componente');
  });

  it('1) la sesión elegida por la persona gana sobre todo, y su cwd es el de la propia sesión', async () => {
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'vinculada', cwd: '/grupo' });
    h.adapter.sessions = [{ sessionRef: 'elegida', cwd: '/otro/grupo', ultimaActividad: 1 }];
    expect(await resolve({}, { sessionRef: 'elegida' })).toMatchObject({ cwd: '/otro/grupo', sessionRef: 'elegida', origen: 'sesion-elegida' });
  });

  it('1) una sesión elegida inexistente es NotFound (no cae silenciosamente a otra)', async () => {
    await expect(resolve({}, { sessionRef: 'fantasma' })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('1) una sesión que no informa su directorio no sirve para ejecutar', async () => {
    h.adapter.sessions = [{ sessionRef: 'sin-cwd', cwd: '', ultimaActividad: 1 }];
    await expect(resolve({}, { sessionRef: 'sin-cwd' })).rejects.toBeInstanceOf(ValidationError);
  });

  it('sin nada de lo anterior: error claro', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const bare = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'vacio' });
    await expect(
      resolveTarget({ repos: h.uow.repos, adapter: h.adapter }, { projectId: bare.id, componentIds: [] }, { agentId: 'fake' }),
    ).rejects.toThrow(/no tiene componentes/);
  });

  it('la clave de serialización es por proyecto', async () => {
    expect((await resolve({})).claveSerializacion).toBe(`proyecto:${h.projectId}`);
  });
});
