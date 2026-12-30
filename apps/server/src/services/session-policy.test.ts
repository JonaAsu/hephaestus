import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError } from '@aisd/core';
import { createHarness, FakeAdapter, type Harness } from '../test/harness';
import { ValidationError } from './errors';
import { PolicyService } from './policy-service';
import { SessionService } from './session-service';

let h: Harness;
let sessions: SessionService;
let policies: PolicyService;
beforeEach(async () => {
  h = await createHarness();
  sessions = new SessionService({ uow: h.uow, agents: h.adapters });
  policies = new PolicyService({ uow: h.uow, hasAgent: (id) => h.adapters.has(id) });
  h.adapter.sessions = [
    { sessionRef: 'vieja', cwd: '/grupo/a', titulo: 'Vieja', ultimaActividad: 100 },
    { sessionRef: 'nueva', cwd: '/grupo/a', titulo: 'Nueva', ultimaActividad: 900 },
    { sessionRef: 'media', cwd: '/grupo/b', ultimaActividad: 500 },
  ];
});
afterEach(() => h.close());

describe('SessionService', () => {
  it('lista de la más reciente a la más vieja, sin vínculos al principio', async () => {
    const list = await sessions.list('fake');
    expect(list.map((s) => s.sessionRef)).toEqual(['nueva', 'media', 'vieja']);
    expect(list.every((s) => s.vinculos.length === 0 && s.agentId === 'fake')).toBe(true);
  });

  it('un agente desconocido es NotFound', async () => {
    await expect(sessions.list('nada')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('bind guarda el cwd y el título de la propia sesión y la muestra vinculada con su dominio', async () => {
    const binding = await sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'nueva' });
    expect(binding).toMatchObject({ sessionRef: 'nueva', cwd: '/grupo/a', titulo: 'Nueva', activo: true });

    const nueva = (await sessions.list('fake')).find((s) => s.sessionRef === 'nueva')!;
    expect(nueva.vinculos).toEqual([
      { bindingId: binding.id, projectId: h.projectId, proyecto: 'proyecto', dominio: { nombre: 'Dominio', color: '#112233' } },
    ]);
  });

  it('una sesión puede estar vinculada a varios proyectos (las sesiones son de grupo)', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const other = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'otro' });
    await sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'nueva' });
    await sessions.bind({ agentId: 'fake', projectId: other.id, sessionRef: 'nueva' });
    const nueva = (await sessions.list('fake')).find((s) => s.sessionRef === 'nueva')!;
    expect(nueva.vinculos.map((v) => v.proyecto).sort()).toEqual(['otro', 'proyecto']);
  });

  it('vincular otra sesión al mismo proyecto reemplaza el vínculo anterior', async () => {
    await sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'vieja' });
    await sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'nueva' });
    const list = await sessions.list('fake');
    expect(list.find((s) => s.sessionRef === 'vieja')!.vinculos).toHaveLength(0);
    expect(list.find((s) => s.sessionRef === 'nueva')!.vinculos).toHaveLength(1);
  });

  it('bind rechaza sesión, proyecto o agente inexistentes sin dejar nada a medias', async () => {
    await expect(sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'fantasma' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(sessions.bind({ agentId: 'fake', projectId: 'nada', sessionRef: 'nueva' })).rejects.toBeInstanceOf(NotFoundError);
    await expect(sessions.bind({ agentId: 'nada', projectId: h.projectId, sessionRef: 'nueva' })).rejects.toBeInstanceOf(NotFoundError);
    expect(await h.uow.repos.bindings.listActive()).toHaveLength(0);
  });

  it('unbind desvincula; uno inexistente es NotFound', async () => {
    const binding = await sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'nueva' });
    await sessions.unbind(binding.id);
    expect((await sessions.list('fake')).every((s) => s.vinculos.length === 0)).toBe(true);
    await expect(sessions.unbind('nada')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('no muestra vínculos de otro agente sobre la misma referencia de sesión', async () => {
    await h.uow.repos.bindings.bind({ agentId: 'otro-agente', projectId: h.projectId, sessionRef: 'nueva', cwd: '/x' });
    expect((await sessions.list('fake')).every((s) => s.vinculos.length === 0)).toBe(true);
  });

  describe('gestión (renombrar / archivar / eliminar)', () => {
    it('renombra en el almacén del agente; vacío o sesión inexistente se rechazan', async () => {
      await sessions.rename({ agentId: 'fake', sessionRef: 'media', titulo: '  Auditoría  ' });
      expect((await sessions.list('fake')).find((s) => s.sessionRef === 'media')?.titulo).toBe('Auditoría');

      await expect(sessions.rename({ agentId: 'fake', sessionRef: 'media', titulo: '   ' })).rejects.toBeInstanceOf(ValidationError);
      await expect(sessions.rename({ agentId: 'fake', sessionRef: 'fantasma', titulo: 'X' })).rejects.toBeInstanceOf(NotFoundError);
    });

    it('archiva y desarchiva (marca local): la lista lo refleja sin tocar la sesión', async () => {
      await sessions.setArchived({ agentId: 'fake', sessionRef: 'vieja', archivada: true });
      const list = await sessions.list('fake');
      expect(list.find((s) => s.sessionRef === 'vieja')?.archivada).toBe(true);
      expect(list.filter((s) => !s.archivada).map((s) => s.sessionRef)).toEqual(['nueva', 'media']);

      await sessions.setArchived({ agentId: 'fake', sessionRef: 'vieja', archivada: false });
      expect((await sessions.list('fake')).every((s) => !s.archivada)).toBe(true);
    });

    it('archivar exige que la sesión exista; desarchivar no (limpia marcas huérfanas)', async () => {
      await expect(sessions.setArchived({ agentId: 'fake', sessionRef: 'fantasma', archivada: true })).rejects.toBeInstanceOf(NotFoundError);
      await expect(sessions.setArchived({ agentId: 'fake', sessionRef: 'fantasma', archivada: false })).resolves.toBeUndefined();
    });

    it('elimina la sesión y desactiva sus vínculos y su marca de archivo', async () => {
      const binding = await sessions.bind({ agentId: 'fake', projectId: h.projectId, sessionRef: 'vieja' });
      await sessions.setArchived({ agentId: 'fake', sessionRef: 'vieja', archivada: true });

      await sessions.remove({ agentId: 'fake', sessionRef: 'vieja' });

      expect((await sessions.list('fake')).map((s) => s.sessionRef)).toEqual(['nueva', 'media']);
      expect((await h.uow.repos.bindings.get(binding.id))?.activo).toBe(false);
      expect(await h.uow.repos.sessionArchive.listRefs('fake')).toEqual([]);
    });

    it('no se renombra ni elimina una sesión abierta en otro proceso', async () => {
      h.adapter.busy = new Map([['nueva', 'abierta en cli (pid 9, busy)']]);
      await expect(sessions.rename({ agentId: 'fake', sessionRef: 'nueva', titulo: 'X' })).rejects.toThrow(/abierta en cli/);
      await expect(sessions.remove({ agentId: 'fake', sessionRef: 'nueva' })).rejects.toThrow(/abierta en cli/);
      expect((await sessions.list('fake')).some((s) => s.sessionRef === 'nueva')).toBe(true);
    });

    it('tampoco una que está ejecutando una tarea desde el dashboard', async () => {
      const { ActiveRuns } = await import('./active-runs');
      const active = new ActiveRuns();
      active.add({
        runId: 'r1', taskId: 't1', titulo: 'Deploy', projectId: h.projectId, proyectoNombre: 'proyecto',
        agentId: 'fake', sessionKey: 'fake:nueva', sessionRef: 'nueva', startedAt: 1,
        handle: { sessionRef: Promise.resolve('nueva'), events: (async function* () {})(), cancel: () => Promise.resolve() },
        cancelReason: null,
      });
      const withActive = new SessionService({ uow: h.uow, agents: h.adapters, active });
      await expect(withActive.remove({ agentId: 'fake', sessionRef: 'nueva' })).rejects.toThrow(/Deploy/);
    });

    it('un agente sin la capacidad no renombra ni elimina', async () => {
      const sinGestion = new FakeAdapter('plano');
      (sinGestion.capabilities as { renombrarSesion?: boolean }).renombrarSesion = false;
      (sinGestion.capabilities as { eliminarSesion?: boolean }).eliminarSesion = false;
      sinGestion.sessions = [{ sessionRef: 's', cwd: '/x', ultimaActividad: 1 }];
      h.adapters.set('plano', { adapter: sinGestion, config: h.adapters.get('fake')!.config });

      await expect(sessions.rename({ agentId: 'plano', sessionRef: 's', titulo: 'X' })).rejects.toBeInstanceOf(ValidationError);
      await expect(sessions.remove({ agentId: 'plano', sessionRef: 's' })).rejects.toBeInstanceOf(ValidationError);
    });
  });
});

describe('PolicyService', () => {
  it('crea una política global y la actualiza sin duplicar', async () => {
    await policies.set({ autoApprove: ['Read'] });
    await policies.set({ autoApprove: ['Read', 'Edit'] });
    const all = await policies.list();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ agentId: null, projectId: null, autoApprove: ['Read', 'Edit'] });
  });

  it('normaliza: recorta, deduplica y descarta vacíos', async () => {
    const policy = await policies.set({ autoApprove: [' Read ', 'Read', '', '  ', 'Bash(npm test:*)'] });
    expect(policy.autoApprove).toEqual(['Read', 'Bash(npm test:*)']);
  });

  it('acepta alcance por agente y proyecto, y rechaza ids inexistentes', async () => {
    const policy = await policies.set({ agentId: 'fake', projectId: h.projectId, autoApprove: ['Write'] });
    expect(policy).toMatchObject({ agentId: 'fake', projectId: h.projectId });
    await expect(policies.set({ agentId: 'nada', autoApprove: [] })).rejects.toBeInstanceOf(NotFoundError);
    await expect(policies.set({ projectId: 'nada', autoApprove: [] })).rejects.toBeInstanceOf(NotFoundError);
  });

  it('rechaza listas o patrones desmesurados', async () => {
    await expect(policies.set({ autoApprove: Array.from({ length: 101 }, (_, i) => `T${i}`) })).rejects.toBeInstanceOf(ValidationError);
    await expect(policies.set({ autoApprove: ['x'.repeat(201)] })).rejects.toBeInstanceOf(ValidationError);
  });

  it('una política vacía es válida: significa "no auto-aprobar nada"', async () => {
    await policies.set({ autoApprove: ['Read'] });
    await policies.set({ autoApprove: [] });
    expect(await h.uow.repos.policies.resolve('fake', h.projectId)).toEqual([]);
  });

  it('remove borra la política; una inexistente es NotFound', async () => {
    const policy = await policies.set({ autoApprove: ['Read'] });
    await policies.remove(policy.id);
    expect(await policies.list()).toHaveLength(0);
    await expect(policies.remove('nada')).rejects.toBeInstanceOf(NotFoundError);
  });
});
