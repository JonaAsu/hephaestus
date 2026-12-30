import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLE_TEMPLATES,
  InvalidTransitionError,
  NotFoundError,
  StaleStateError,
  type Facturacion,
  type Repos,
  type ProjectMapInput,
  type SessionMemoryInput,
  type UnitOfWork, templatesFrom } from '@aisd/core';

/**
 * Suite de contrato de los repositorios: define el comportamiento que CUALQUIER implementación
 * (SQLite hoy, PostgreSQL mañana) debe cumplir. No conoce el motor: recibe una fábrica.
 *
 * Para validar un nuevo dialecto basta con otro archivo *.test.ts que llame a esta función con su fábrica.
 */
export interface ContractDb {
  uow: UnitOfWork;
  /** Avanza el reloj de la base (fechas determinísticas). */
  advanceTime(ms: number): void;
  close(): void | Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function describeRepoContract(label: string, makeDb: () => Promise<ContractDb>): void {
  describe(`contrato de repositorios — ${label}`, () => {
    let handle: ContractDb;
    let repos: Repos;

    beforeEach(async () => {
      handle = await makeDb();
      repos = handle.uow.repos;
    });

    afterEach(async () => {
      await handle.close();
    });

    async function seedProject(nombre = 'proyecto'): Promise<{ domainId: string; projectId: string }> {
      const domain = (await repos.domains.findByNombre('Dominio')) ?? (await repos.domains.create({ nombre: 'Dominio', color: '#112233' }));
      const project = await repos.projects.create({ domainId: domain.id, nombre });
      return { domainId: domain.id, projectId: project.id };
    }

    async function seedTask(projectId: string, titulo = 'tarea') {
      return repos.tasks.create({ projectId, titulo, descripcion: 'desc' });
    }

    describe('catálogo', () => {
      it('dominios: orden incremental, búsqueda por nombre y nombre único', async () => {
        const a = await repos.domains.create({ nombre: 'A', color: '#000000' });
        const b = await repos.domains.create({ nombre: 'B', color: '#ffffff' });
        expect(b.orden).toBe(a.orden + 1);
        expect((await repos.domains.findByNombre('A'))?.id).toBe(a.id);
        expect(await repos.domains.findByNombre('Z')).toBeNull();
        await expect(repos.domains.create({ nombre: 'A', color: '#111111' })).rejects.toThrow();
        expect((await repos.domains.list()).map((d) => d.nombre)).toEqual(['A', 'B']);
      });

      it('proyectos: único por (dominio, nombre) y rechaza dominios inexistentes', async () => {
        const { domainId } = await seedProject('p1');
        await expect(repos.projects.create({ domainId, nombre: 'p1' })).rejects.toThrow();
        await expect(repos.projects.create({ domainId: 'no-existe', nombre: 'x' })).rejects.toThrow();
        expect((await repos.projects.findByNombre(domainId, 'p1'))?.nombre).toBe('p1');
        expect(await repos.projects.list(domainId)).toHaveLength(1);
      });

      it('componentes: se listan por proyecto y no se duplican por nombre', async () => {
        const { projectId } = await seedProject();
        await repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd: '/tmp/api' });
        await repos.components.create({ projectId, nombre: 'web', tipo: 'front', cwd: '/tmp/web' });
        await expect(repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd: '/otro' })).rejects.toThrow();
        expect((await repos.components.listByProject(projectId)).map((c) => c.nombre)).toEqual(['api', 'web']);
      });
    });

    describe('edición del catálogo (dominios, proyectos, componentes)', () => {
      it('actualiza dominio, proyecto y componente; patch vacío devuelve lo existente; inexistente = NotFound', async () => {
        const { domainId, projectId } = await seedProject('p1');
        const comp = await repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd: '/x/api' });

        expect(await repos.domains.update(domainId, { nombre: 'Renombrado', color: '#112233' })).toMatchObject({ nombre: 'Renombrado', color: '#112233' });
        expect(await repos.domains.update(domainId, {})).toMatchObject({ nombre: 'Renombrado' });
        expect(await repos.projects.update(projectId, { nombre: 'p2', descripcion: 'hola' })).toMatchObject({ nombre: 'p2', descripcion: 'hola' });
        expect((await repos.projects.update(projectId, { descripcion: null })).descripcion).toBeNull();
        expect(await repos.components.update(comp.id, { nombre: 'back', tipo: 'otro', cwd: '/y' })).toMatchObject({ nombre: 'back', tipo: 'otro', cwd: '/y' });
        // URL del componente: se crea, se cambia y se puede quitar (null).
        expect(comp.url).toBeNull();
        const conUrl = await repos.components.create({ projectId, nombre: 'web', tipo: 'front', cwd: '/w', url: 'http://localhost:8313' });
        expect(conUrl.url).toBe('http://localhost:8313');
        expect((await repos.components.update(conUrl.id, { url: 'http://localhost:9000' })).url).toBe('http://localhost:9000');
        expect((await repos.components.update(conUrl.id, { url: null })).url).toBeNull();
        expect(conUrl.verificacion).toBeNull();
        expect((await repos.components.update(conUrl.id, { verificacion: 'pnpm test' })).verificacion).toBe('pnpm test');
        expect((await repos.components.update(conUrl.id, { verificacion: null })).verificacion).toBeNull();
        const conComando = await repos.components.create({ projectId, nombre: 'horno', tipo: 'api', cwd: '/h', verificacion: 'composer test' });
        expect(conComando.verificacion).toBe('composer test');
        await repos.components.delete(conComando.id);
        await repos.components.delete(conUrl.id); // no debe contar en las aserciones de más abajo

        const otro = await repos.domains.create({ nombre: 'Otro', color: '#445566' });
        expect(await repos.projects.update(projectId, { domainId: otro.id })).toMatchObject({ id: projectId, domainId: otro.id, nombre: 'p2' });
        expect((await repos.projects.list(otro.id)).map((p) => p.id)).toEqual([projectId]);
        expect(await repos.projects.list(domainId)).toEqual([]);
        expect((await repos.components.listByProject(projectId)).map((c) => c.id)).toEqual([comp.id]); // los componentes viajan con el proyecto

        await expect(repos.domains.update('nada', { nombre: 'x' })).rejects.toBeInstanceOf(NotFoundError);
        await expect(repos.projects.update('nada', { nombre: 'x' })).rejects.toBeInstanceOf(NotFoundError);
        await expect(repos.components.update('nada', { nombre: 'x' })).rejects.toBeInstanceOf(NotFoundError);
        expect(await repos.domains.get('nada')).toBeNull();
        expect(await repos.components.get('nada')).toBeNull();
      });

      it('borrar un proyecto se lleva en cascada componentes y tareas; borrar un componente y un dominio vacío', async () => {
        const { domainId, projectId } = await seedProject('p1');
        const comp = await repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd: '/x' });
        const task = await seedTask(projectId);

        await repos.components.delete(comp.id);
        expect(await repos.components.listByProject(projectId)).toEqual([]);

        await repos.projects.delete(projectId);
        expect(await repos.projects.get(projectId)).toBeNull();
        expect(await repos.tasks.get(task.id)).toBeNull(); // cascada

        await repos.domains.delete(domainId);
        expect(await repos.domains.get(domainId)).toBeNull();
      });

      it('removeComponentId quita el componente de las tareas del proyecto y cuenta cuántas tocó', async () => {
        const { projectId } = await seedProject('p1');
        const [a, b] = [
          await repos.components.create({ projectId, nombre: 'a', tipo: 'api', cwd: '/a' }),
          await repos.components.create({ projectId, nombre: 'b', tipo: 'front', cwd: '/b' }),
        ];
        const t1 = await repos.tasks.create({ projectId, titulo: 't1', descripcion: '', componentIds: [a.id, b.id] });
        const t2 = await repos.tasks.create({ projectId, titulo: 't2', descripcion: '', componentIds: [b.id] });
        await repos.tasks.create({ projectId, titulo: 't3', descripcion: '' });

        expect(await repos.tasks.removeComponentId(projectId, a.id)).toBe(1);
        expect((await repos.tasks.get(t1.id))!.componentIds).toEqual([b.id]);
        expect((await repos.tasks.get(t2.id))!.componentIds).toEqual([b.id]); // intacta
        expect(await repos.tasks.removeComponentId(projectId, a.id)).toBe(0); // ya no está
      });
    });

    describe('bindings de sesión', () => {
      it('mantiene a lo sumo un binding activo por (agente, proyecto)', async () => {
        const { projectId } = await seedProject();
        const first = await repos.bindings.bind({ agentId: 'claude', projectId, sessionRef: 's1', cwd: '/x' });
        const second = await repos.bindings.bind({ agentId: 'claude', projectId, sessionRef: 's2', cwd: '/x' });
        const other = await repos.bindings.bind({ agentId: 'codex', projectId, sessionRef: 'c1', cwd: '/x' });

        expect((await repos.bindings.activeFor('claude', projectId))?.id).toBe(second.id);
        expect((await repos.bindings.activeFor('codex', projectId))?.id).toBe(other.id);

        const all = await repos.bindings.listByProject(projectId);
        expect(all).toHaveLength(3);
        expect(all.filter((b) => b.agentId === 'claude' && b.activo)).toHaveLength(1);
        expect(all.find((b) => b.id === first.id)?.activo).toBe(false);
      });

      it('listActive devuelve solo los activos y get busca por id', async () => {
        const { projectId } = await seedProject();
        const old = await repos.bindings.bind({ agentId: 'claude', projectId, sessionRef: 's1', cwd: '/x' });
        const current = await repos.bindings.bind({ agentId: 'claude', projectId, sessionRef: 's2', cwd: '/x' });
        const other = await repos.bindings.bind({ agentId: 'codex', projectId, sessionRef: 'c1', cwd: '/x' });

        expect((await repos.bindings.listActive()).map((b) => b.id).sort()).toEqual([current.id, other.id].sort());
        expect((await repos.bindings.get(old.id))?.activo).toBe(false);
        expect(await repos.bindings.get('no-existe')).toBeNull();
      });

      it('deactivate deja al agente sin binding activo', async () => {
        const { projectId } = await seedProject();
        const binding = await repos.bindings.bind({ agentId: 'claude', projectId, sessionRef: 's1', cwd: '/x' });
        await repos.bindings.deactivate(binding.id);
        expect(await repos.bindings.activeFor('claude', projectId)).toBeNull();
      });
    });

    describe('archivo de sesiones', () => {
      it('archiva por (agente, sesión) y es idempotente en ambos sentidos', async () => {
        await repos.sessionArchive.setArchived('claude', 's1', true);
        await repos.sessionArchive.setArchived('claude', 's1', true); // repetir no falla ni duplica
        await repos.sessionArchive.setArchived('claude', 's2', true);
        await repos.sessionArchive.setArchived('codex', 's1', true); // otro agente, misma ref: independiente

        expect((await repos.sessionArchive.listRefs('claude')).sort()).toEqual(['s1', 's2']);
        expect(await repos.sessionArchive.listRefs('codex')).toEqual(['s1']);

        await repos.sessionArchive.setArchived('claude', 's1', false);
        await repos.sessionArchive.setArchived('claude', 'nunca-archivada', false); // no falla
        expect(await repos.sessionArchive.listRefs('claude')).toEqual(['s2']);
      });
    });

    describe('mapa de proyecto', () => {
      const mapa = (componentId: string, projectId: string, over: Partial<ProjectMapInput> = {}): ProjectMapInput => ({
        projectId,
        componentId,
        commit: 'abc123',
        archivos: 3,
        indice: '- src/ (3 archivos)',
        mapa: '# Mapa',
        descripciones: {},
        ...over,
      });

      it('save crea y después reemplaza el del componente; get y listByProject lo devuelven', async () => {
        const { projectId } = await seedProject();
        const api = await repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd: '/tmp/api' });
        const web = await repos.components.create({ projectId, nombre: 'web', tipo: 'front', cwd: '/tmp/web' });
        const first = await repos.projectMaps.save(mapa(api.id, projectId));
        handle.advanceTime(10);
        const second = await repos.projectMaps.save(mapa(api.id, projectId, { commit: 'def456', archivos: 9, mapa: '# Mapa nuevo' }));
        await repos.projectMaps.save(mapa(web.id, projectId, { commit: null }));

        expect(second.id).toBe(first.id);
        expect(second.generadaAt).toBeGreaterThan(first.generadaAt);
        expect(await repos.projectMaps.get(api.id)).toMatchObject({ commit: 'def456', archivos: 9, mapa: '# Mapa nuevo' });
        expect((await repos.projectMaps.get(web.id))?.commit).toBeNull();
        expect((await repos.projectMaps.get(web.id))?.descripciones).toEqual({});
        await repos.projectMaps.save(mapa(web.id, projectId, { descripciones: { 'src/a.ts': { h: 'abc', d: 'Hace «a» — con ñ y "comillas"' } } }));
        expect((await repos.projectMaps.get(web.id))?.descripciones).toEqual({ 'src/a.ts': { h: 'abc', d: 'Hace «a» — con ñ y "comillas"' } });
        expect(await repos.projectMaps.get('no-existe')).toBeNull();
        expect((await repos.projectMaps.listByProject(projectId)).map((m) => m.componentId)).toEqual([api.id, web.id]);
      });

      it('se borra junto con su componente', async () => {
        const { projectId } = await seedProject();
        const api = await repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd: '/tmp/api' });
        await repos.projectMaps.save(mapa(api.id, projectId));
        await repos.components.delete(api.id);
        expect(await repos.projectMaps.get(api.id)).toBeNull();
        expect(await repos.projectMaps.listByProject(projectId)).toEqual([]);
      });
    });

    describe('memoria de sesiones', () => {
      const memoria = (over: Partial<SessionMemoryInput> = {}): SessionMemoryInput => ({
        agentId: 'claude',
        sessionRef: 's1',
        projectId: null,
        titulo: 'Sesión',
        cwd: '/x',
        bitacora: '- pedido',
        resumen: null,
        mensajesLeidos: 0,
        cubreHasta: 1,
        ...over,
      });

      it('save crea y después reemplaza la de (agente, sesión); get la devuelve', async () => {
        const { projectId } = await seedProject();
        const first = await repos.sessionMemory.save(memoria({ projectId }));
        handle.advanceTime(10);
        const second = await repos.sessionMemory.save(memoria({ projectId, resumen: 'decisiones', mensajesLeidos: 12, cubreHasta: 5 }));

        expect(second.id).toBe(first.id);
        expect(second.actualizadaAt).toBeGreaterThan(first.actualizadaAt);
        expect(await repos.sessionMemory.get('claude', 's1')).toMatchObject({ projectId, resumen: 'decisiones', mensajesLeidos: 12, cubreHasta: 5 });
        expect(await repos.sessionMemory.get('codex', 's1')).toBeNull();
      });

      it('listByProject da las más nuevas primero con tope, y savedAtByAgent la hora de cada sesión del agente', async () => {
        const { projectId } = await seedProject();
        await repos.sessionMemory.save(memoria({ projectId, sessionRef: 'vieja' }));
        handle.advanceTime(10);
        const nueva = await repos.sessionMemory.save(memoria({ projectId, sessionRef: 'nueva' }));
        await repos.sessionMemory.save(memoria({ sessionRef: 'suelta' })); // sin proyecto
        handle.advanceTime(10);
        await repos.sessionMemory.save(memoria({ agentId: 'codex', projectId, sessionRef: 'otra' }));

        expect((await repos.sessionMemory.listByProject(projectId, 2)).map((m) => m.sessionRef)).toEqual(['otra', 'nueva']);
        const savedAt = await repos.sessionMemory.savedAtByAgent('claude');
        expect([...savedAt.keys()].sort()).toEqual(['nueva', 'suelta', 'vieja']);
        expect(savedAt.get('nueva')).toBe(nueva.actualizadaAt);
      });
    });

    describe('tareas', () => {
      it('nace en backlog con orden incremental por proyecto', async () => {
        const { projectId } = await seedProject();
        const t1 = await seedTask(projectId, 't1');
        const t2 = await seedTask(projectId, 't2');
        expect(t1.estado).toBe('backlog');
        expect(t2.orden).toBe(t1.orden + 1);
      });

      it('guarda y actualiza los componentes afectados (por defecto, ninguno)', async () => {
        const { projectId } = await seedProject();
        const plain = await seedTask(projectId);
        expect(plain.componentIds).toEqual([]);

        const withComponents = await repos.tasks.create({ projectId, titulo: 'c', descripcion: '', componentIds: ['a', 'b'] });
        expect((await repos.tasks.get(withComponents.id))?.componentIds).toEqual(['a', 'b']);

        const updated = await repos.tasks.update(withComponents.id, { componentIds: ['b'] });
        expect(updated.componentIds).toEqual(['b']);
        expect((await repos.tasks.update(withComponents.id, { titulo: 'nuevo' })).componentIds).toEqual(['b']); // no se pisa si no se toca
      });

      it('guarda y actualiza «revisar antes de hecha» (por defecto, no)', async () => {
        const { projectId } = await seedProject();
        expect((await seedTask(projectId)).revisarCambios).toBe(false);
        const reviewed = await repos.tasks.create({ projectId, titulo: 'r', descripcion: '', revisarCambios: true });
        expect((await repos.tasks.get(reviewed.id))?.revisarCambios).toBe(true);
        expect((await repos.tasks.update(reviewed.id, { revisarCambios: false })).revisarCambios).toBe(false);
      });

      it('guarda y actualiza «usar el mapa del código» (por defecto, no)', async () => {
        const { projectId } = await seedProject();
        expect((await seedTask(projectId)).usarMapa).toBe(false);
        const mapped = await repos.tasks.create({ projectId, titulo: 'm', descripcion: '', usarMapa: true });
        expect((await repos.tasks.get(mapped.id))?.usarMapa).toBe(true);
        expect((await repos.tasks.update(mapped.id, { usarMapa: false })).usarMapa).toBe(false);
        expect((await repos.tasks.update(mapped.id, { titulo: 'otro' })).usarMapa).toBe(false); // no se pisa si no se toca
        expect((await seedTask(projectId)).pedirSugerencias).toBe(false);
        const conSugerencias = await repos.tasks.create({ projectId, titulo: 's', descripcion: '', pedirSugerencias: true });
        expect((await repos.tasks.get(conSugerencias.id))?.pedirSugerencias).toBe(true);
        expect((await repos.tasks.update(conSugerencias.id, { pedirSugerencias: false })).pedirSugerencias).toBe(false);
        // Aislar en una copia de trabajo: apagado por defecto, se guarda al crear y al editar.
        expect((await seedTask(projectId)).aislar).toBe(false);
        const aislada = await repos.tasks.create({ projectId, titulo: 'w', descripcion: '', aislar: true });
        expect((await repos.tasks.get(aislada.id))?.aislar).toBe(true);
        expect((await repos.tasks.update(aislada.id, { titulo: 'otro' })).aislar).toBe(true);
        expect((await repos.tasks.update(aislada.id, { aislar: false })).aislar).toBe(false);
        // Criterios de aceptación: vacíos por defecto, se guardan al crear y al editar.
        expect(conSugerencias.criterios).toBe('');
        const conCriterios = await repos.tasks.create({ projectId, titulo: 'c', descripcion: '', criterios: '- La masa leva.' });
        expect((await repos.tasks.get(conCriterios.id))?.criterios).toBe('- La masa leva.');
        expect((await repos.tasks.update(conCriterios.id, { criterios: '' })).criterios).toBe('');
        // Recurrencia: sin repetir por defecto; se guarda al crear y la marca de «ya dejó la próxima» se enciende aparte.
        expect([conCriterios.repetirCadaDias, conCriterios.repetida]).toEqual([null, false]);
        const recurrente = await repos.tasks.create({ projectId, titulo: 'r', descripcion: '', repetirCadaDias: 7 });
        expect((await repos.tasks.get(recurrente.id))?.repetirCadaDias).toBe(7);
        expect((await repos.tasks.update(recurrente.id, { repetida: true })).repetida).toBe(true);
        expect((await repos.tasks.update(recurrente.id, { repetirCadaDias: null })).repetirCadaDias).toBeNull();
      });

      it('sigue el ciclo y fija/limpia enqueuedAt', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        await repos.tasks.transition(task.id, 'lista');
        handle.advanceTime(10);
        const queued = await repos.tasks.transition(task.id, 'encolada');
        expect(queued.enqueuedAt).not.toBeNull();

        const back = await repos.tasks.transition(task.id, 'lista');
        expect(back.enqueuedAt).toBeNull();
      });

      it('rechaza transiciones inválidas sin modificar la tarea', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        await expect(repos.tasks.transition(task.id, 'ejecutando')).rejects.toBeInstanceOf(InvalidTransitionError);
        expect((await repos.tasks.get(task.id))?.estado).toBe('backlog');
      });

      it('encolar dos veces es inválido (idempotencia: un doble click no duplica trabajo)', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        await repos.tasks.transition(task.id, 'lista');
        await repos.tasks.transition(task.id, 'encolada');
        await expect(repos.tasks.transition(task.id, 'encolada')).rejects.toBeInstanceOf(InvalidTransitionError);
      });

      it('transition sobre una tarea inexistente da NotFoundError', async () => {
        await expect(repos.tasks.transition('no-existe', 'lista')).rejects.toBeInstanceOf(NotFoundError);
        await expect(repos.tasks.update('no-existe', { titulo: 'x' })).rejects.toBeInstanceOf(NotFoundError);
      });

      it('encolada → backlog también limpia enqueuedAt, y del backlog se puede encolar directo', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        await repos.tasks.transition(task.id, 'encolada');
        expect((await repos.tasks.transition(task.id, 'backlog')).enqueuedAt).toBeNull();
        expect((await repos.tasks.listEnqueued()).map((t) => t.id)).not.toContain(task.id);
      });

      it('listEnqueued devuelve solo encoladas, en orden FIFO por enqueuedAt', async () => {
        const { projectId } = await seedProject();
        const [a, b, c] = [await seedTask(projectId, 'a'), await seedTask(projectId, 'b'), await seedTask(projectId, 'c')];
        for (const t of [a!, b!, c!]) await repos.tasks.transition(t.id, 'lista');

        // Se encolan en orden c, a (b queda en lista): el FIFO manda, no el orden del kanban.
        handle.advanceTime(5);
        await repos.tasks.transition(c!.id, 'encolada');
        handle.advanceTime(5);
        await repos.tasks.transition(a!.id, 'encolada');

        expect((await repos.tasks.listEnqueued()).map((t) => t.titulo)).toEqual(['c', 'a']);
      });

      it('listChangedSince devuelve lo cambiado después del corte, en orden, con tope e incluyendo archivadas', async () => {
        const one = await seedProject('uno');
        const t1 = await seedTask(one.projectId);
        const t2 = await seedTask(one.projectId);
        const cut = (await repos.tasks.get(t2.id))!.updatedAt;
        expect(await repos.tasks.listChangedSince(cut, 10)).toEqual([]);
        handle.advanceTime(10);
        await repos.tasks.transition(t1.id, 'lista');
        handle.advanceTime(10);
        await repos.tasks.setArchived(t2.id, true);
        expect((await repos.tasks.listChangedSince(cut, 10)).map((t) => t.id)).toEqual([t1.id, t2.id]);
        expect((await repos.tasks.listChangedSince(cut, 1)).map((t) => t.id)).toEqual([t1.id]);
      });

      it('list filtra por proyecto y estado', async () => {
        const one = await seedProject('uno');
        const two = await seedProject('dos');
        const t1 = await seedTask(one.projectId);
        await seedTask(two.projectId);
        await repos.tasks.transition(t1.id, 'lista');
        expect(await repos.tasks.list({ projectId: one.projectId })).toHaveLength(1);
        expect(await repos.tasks.list({ estado: 'lista' })).toHaveLength(1);
        expect(await repos.tasks.list()).toHaveLength(2);
      });
    });

    describe('relaciones entre tareas', () => {
      const tres = async () => {
        const { projectId } = await seedProject();
        const mk = (titulo: string) => repos.tasks.create({ projectId, titulo, descripcion: '' });
        return [await mk('t1'), await mk('t2'), await mk('t3')] as const;
      };

      it('relate asigna el grupo en el orden dado y unrelate disuelve un grupo de uno', async () => {
        const [t1, t2, t3] = await tres();
        const grupo = await repos.tasks.relate([t3.id, t1.id, t2.id]);

        const byId = new Map((await repos.tasks.list()).map((t) => [t.id, t]));
        expect(byId.get(t3.id)).toMatchObject({ relacionId: grupo, relacionOrden: 1 });
        expect(byId.get(t1.id)).toMatchObject({ relacionId: grupo, relacionOrden: 2 });
        expect(byId.get(t2.id)).toMatchObject({ relacionId: grupo, relacionOrden: 3 });

        await repos.tasks.unrelate(t1.id);
        await repos.tasks.unrelate(t3.id); // el grupo queda con t2 sola → se disuelve
        expect((await repos.tasks.list()).every((t) => t.relacionId === null)).toBe(true);
      });

      it('re-relacionar mueve la tarea de grupo y disuelve el grupo viejo si queda con una', async () => {
        const [t1, t2, t3] = await tres();
        await repos.tasks.relate([t1.id, t2.id]);
        const nuevo = await repos.tasks.relate([t2.id, t3.id]);

        const byId = new Map((await repos.tasks.list()).map((t) => [t.id, t]));
        expect(byId.get(t1.id)!.relacionId).toBeNull(); // su grupo quedó de uno
        expect(byId.get(t2.id)).toMatchObject({ relacionId: nuevo, relacionOrden: 1 });
        expect(byId.get(t3.id)).toMatchObject({ relacionId: nuevo, relacionOrden: 2 });
      });

      it('relate con una tarea inexistente no deja nada a medias', async () => {
        const [t1] = await tres();
        await expect(repos.tasks.relate([t1.id, 'fantasma'])).rejects.toBeInstanceOf(NotFoundError);
        expect((await repos.tasks.get(t1.id))!.relacionId).toBeNull();
      });

      it('update guarda y limpia programadaAt', async () => {
        const [t1] = await tres();
        expect((await repos.tasks.update(t1.id, { programadaAt: 1_800_000_000_000 })).programadaAt).toBe(1_800_000_000_000);
        expect((await repos.tasks.update(t1.id, { programadaAt: null })).programadaAt).toBeNull();
      });
    });

    describe('archivo de tareas', () => {
      const mkDone = async (projectId: string, titulo: string, descripcion = '') => {
        const t = await repos.tasks.create({ projectId, titulo, descripcion });
        // hecha por la vía válida de la máquina
        for (const to of ['lista', 'encolada', 'ejecutando', 'hecha'] as const) await repos.tasks.transition(t.id, to);
        return (await repos.tasks.get(t.id))!;
      };

      it('listByIds incluye las archivadas, ignora repetidos e inexistentes, y vacío devuelve vacío', async () => {
        const { projectId } = await seedProject();
        const archivada = await mkDone(projectId, 'vieja');
        await repos.tasks.setArchived(archivada.id, true);
        const viva = await seedTask(projectId);
        const found = await repos.tasks.listByIds([archivada.id, viva.id, archivada.id, 'nada']);
        expect(found.map((t) => t.id).sort()).toEqual([archivada.id, viva.id].sort());
        expect(await repos.tasks.listByIds([])).toEqual([]);
      });

      it('setArchived marca/desmarca y list() deja de verla (el tablero y la cola no ven archivadas)', async () => {
        const { projectId } = await seedProject();
        const t = await mkDone(projectId, 'terminada');
        await repos.tasks.setArchived(t.id, true);
        expect((await repos.tasks.list()).map((x) => x.id)).not.toContain(t.id);
        expect((await repos.tasks.get(t.id))!.archivadaAt).not.toBeNull();

        await repos.tasks.setArchived(t.id, false);
        expect((await repos.tasks.list()).map((x) => x.id)).toContain(t.id);
        await expect(repos.tasks.setArchived('nada', true)).rejects.toBeInstanceOf(NotFoundError);
      });

      it('archiveDoneBefore archiva solo las HECHAS viejas, nunca lo pendiente', async () => {
        const { projectId } = await seedProject();
        const vieja = await mkDone(projectId, 'vieja');
        handle.advanceTime(10_000);
        await mkDone(projectId, 'reciente');
        await repos.tasks.create({ projectId, titulo: 'backlog vieja', descripcion: '' });

        const cutoff = vieja.updatedAt + 1;
        expect(await repos.tasks.archiveDoneBefore(cutoff)).toBe(1);
        const all = await repos.tasks.listArchived({ limit: 10, offset: 0 });
        expect(all.tasks.map((t) => t.titulo)).toEqual(['vieja']);
        expect(await repos.tasks.archiveDoneBefore(cutoff)).toBe(0); // idempotente
      });

      it('archiveDoneBefore marca la tarea como cambiada: el feed de cambios (vault, avisos) ve el archivado, igual que con setArchived', async () => {
        const { projectId } = await seedProject();
        const vieja = await mkDone(projectId, 'vieja');
        handle.advanceTime(10_000);
        const antes = vieja.updatedAt + 5_000;
        expect(await repos.tasks.archiveDoneBefore(vieja.updatedAt + 1)).toBe(1);
        const cambiadas = await repos.tasks.listChangedSince(antes, 10);
        expect(cambiadas.map((t) => t.id)).toEqual([vieja.id]);
        expect(cambiadas[0]!.archivadaAt).not.toBeNull();
      });

      it('listArchived pagina, cuenta el total y busca por texto escapando comodines', async () => {
        const { projectId } = await seedProject();
        for (const [titulo, desc] of [['avance 50%', ''], ['otra', 'con 50% de algo'], ['nada que ver', '']] as const) {
          const t = await mkDone(projectId, titulo, desc);
          await repos.tasks.setArchived(t.id, true);
          handle.advanceTime(10);
        }
        const page = await repos.tasks.listArchived({ limit: 2, offset: 0 });
        expect(page.total).toBe(3);
        expect(page.tasks).toHaveLength(2);
        expect(page.tasks[0]!.titulo).toBe('nada que ver'); // la más reciente primero
        expect((await repos.tasks.listArchived({ limit: 2, offset: 2 })).tasks).toHaveLength(1);

        const search = await repos.tasks.listArchived({ texto: '50%', limit: 10, offset: 0 });
        expect(search.total).toBe(2); // título Y descripción; el % no es comodín
        expect((await repos.tasks.listArchived({ texto: 'AVANCE', limit: 10, offset: 0 })).total).toBe(1); // sin mayúsculas
      });

      it('listArchived filtra por varios proyectos y countArchivedByProject cuenta por proyecto', async () => {
        const a = await seedProject('pa');
        const b = await seedProject('pb');
        const c = await seedProject('pc');
        for (const [projectId, titulo] of [[a.projectId, 'a1'], [a.projectId, 'a2'], [b.projectId, 'b1'], [c.projectId, 'c1 con a2']] as const) {
          await repos.tasks.setArchived((await mkDone(projectId, titulo)).id, true);
          handle.advanceTime(10);
        }
        const only = (projectIds: string[]) => repos.tasks.listArchived({ projectIds, limit: 10, offset: 0 });
        expect((await only([a.projectId, b.projectId])).tasks.map((t) => t.titulo).sort()).toEqual(['a1', 'a2', 'b1']);
        expect((await only([a.projectId, b.projectId])).total).toBe(3);
        expect((await only([])).total).toBe(0); // un dominio sin proyectos no devuelve nada
        expect((await repos.tasks.listArchived({ projectIds: [a.projectId, b.projectId], projectId: b.projectId, limit: 10, offset: 0 })).total).toBe(1);

        const counts = async (filter: Parameters<typeof repos.tasks.countArchivedByProject>[0]) =>
          Object.fromEntries((await repos.tasks.countArchivedByProject(filter)).map((r) => [r.projectId, r.total]));
        expect(await counts({})).toEqual({ [a.projectId]: 2, [b.projectId]: 1, [c.projectId]: 1 });
        expect(await counts({ texto: 'a2' })).toEqual({ [a.projectId]: 1, [c.projectId]: 1 });
        expect(await counts({ projectIds: [b.projectId, c.projectId] })).toEqual({ [b.projectId]: 1, [c.projectId]: 1 });
      });
    });

    describe('continuación de pipelines', () => {
      it('ejecutando → encolada conserva el lugar en la cola (enqueuedAt original); revision → encolada lo renueva', async () => {
        const { projectId } = await seedProject();
        const a = await seedTask(projectId, 'A');
        await repos.tasks.transition(a.id, 'lista');
        const queued = await repos.tasks.transition(a.id, 'encolada');
        handle.advanceTime(1_000);
        const b = await seedTask(projectId, 'B');
        await repos.tasks.transition(b.id, 'lista');
        await repos.tasks.transition(b.id, 'encolada');

        await repos.tasks.transition(a.id, 'ejecutando');
        handle.advanceTime(1_000);
        const continued = await repos.tasks.transition(a.id, 'encolada');
        expect(continued.enqueuedAt).toBe(queued.enqueuedAt);
        expect((await repos.tasks.listEnqueued()).map((t) => t.titulo)).toEqual(['A', 'B']); // A sigue primero

        await repos.tasks.transition(a.id, 'ejecutando');
        await repos.tasks.transition(a.id, 'revision');
        handle.advanceTime(1_000);
        const retried = await repos.tasks.transition(a.id, 'encolada');
        expect(retried.enqueuedAt!).toBeGreaterThan(queued.enqueuedAt!); // un reintento sí es un encolado nuevo
        expect((await repos.tasks.listEnqueued()).map((t) => t.titulo)).toEqual(['B', 'A']);
      });

      it('resumeUnfinished devuelve a pendiente lo que no terminó bien y conserva los ok', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [s1, s2, s3, s4] = await repos.steps.replaceForTask(task.id, [
          { agentId: 'a', rol: 'r', modelo: 'm' }, { agentId: 'a', rol: 'r', modelo: 'm' }, { agentId: 'a', rol: 'r', modelo: 'm' }, { agentId: 'a', rol: 'r', modelo: 'm' },
        ]);
        await repos.steps.transition(s1!.id, 'corriendo');
        await repos.steps.transition(s1!.id, 'ok');
        await repos.steps.transition(s2!.id, 'corriendo');
        await repos.steps.transition(s2!.id, 'fallo');
        await repos.steps.transition(s3!.id, 'saltado');
        await repos.steps.transition(s4!.id, 'cancelado');

        const resumed = await repos.steps.resumeUnfinished(task.id);
        expect(resumed.map((s) => s.estado)).toEqual(['ok', 'pendiente', 'pendiente', 'pendiente']);
        expect(resumed.map((s) => s.id)).toEqual([s1!.id, s2!.id, s3!.id, s4!.id]); // mismos pasos, no copias
        expect((await repos.steps.resumeUnfinished(task.id)).map((s) => s.estado)).toEqual(['ok', 'pendiente', 'pendiente', 'pendiente']); // idempotente
      });

      it('resumeUnfinished se niega a tocar un paso que está corriendo', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [s] = await repos.steps.replaceForTask(task.id, [{ agentId: 'a', rol: 'r', modelo: 'm' }]);
        await repos.steps.transition(s!.id, 'corriendo');
        await expect(repos.steps.resumeUnfinished(task.id)).rejects.toThrow(InvalidTransitionError);
        expect((await repos.steps.listByTask(task.id))[0]!.estado).toBe('corriendo');
      });
    });

    describe('pasos de pipeline', () => {
      it('replaceForTask numera 1..n en estado pendiente y permite reemplazar mientras nada arrancó', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const steps = await repos.steps.replaceForTask(task.id, [
          { agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', permisos: 'automatico' },
          { agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna' },
        ]);
        expect(steps.map((s) => [s.orden, s.agentId, s.estado])).toEqual([
          [1, 'claude', 'pendiente'],
          [2, 'codex', 'pendiente'],
        ]);
        // El modo de permisos se persiste por paso; omitido = null (manual).
        expect(steps.map((s) => s.permisos)).toEqual(['automatico', null]);

        const replaced = await repos.steps.replaceForTask(task.id, [{ agentId: 'qwen', rol: 'tests', modelo: 'x' }]);
        expect(replaced).toHaveLength(1);
        expect(await repos.steps.listByTask(task.id)).toHaveLength(1);
      });

      it('no reemplaza pasos si alguno ya arrancó', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [step] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'sonnet' }]);
        await repos.steps.transition(step!.id, 'corriendo');
        await expect(repos.steps.replaceForTask(task.id, [])).rejects.toThrow(/ya está "corriendo"/);
        expect(await repos.steps.listByTask(task.id)).toHaveLength(1);
      });

      it('loopBack devuelve el trabajo: destino y verificación a pendiente, con la corrección y una vuelta más', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [a, b, gate, d] = await repos.steps.replaceForTask(task.id, [
          { agentId: 'claude', rol: 'implementar', modelo: 'sonnet' },
          { agentId: 'claude', rol: 'tests', modelo: 'sonnet' },
          { tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-' },
          { agentId: 'claude', rol: 'revisar', modelo: 'sonnet' },
        ]);
        expect([a!.tipo, gate!.tipo, gate!.vueltas, b!.correccion]).toEqual(['agente', 'verificacion', 0, null]);
        for (const step of [a!, b!]) {
          await repos.steps.transition(step.id, 'corriendo');
          await repos.steps.transition(step.id, 'ok');
        }
        await repos.steps.transition(gate!.id, 'corriendo');
        await repos.steps.transition(gate!.id, 'fallo');

        const after = await repos.steps.loopBack(gate!.id, b!.id, 'FAIL horno frío');
        expect(after.map((s) => [s.estado, s.correccion, s.vueltas])).toEqual([
          ['ok', null, 0], // lo anterior al destino no se repite
          ['pendiente', 'FAIL horno frío', 0],
          ['pendiente', null, 1],
          ['pendiente', null, 0], // lo posterior sigue esperando
        ]);
        expect(after[3]!.id).toBe(d!.id);

        await repos.steps.setCorreccion(b!.id, null);
        expect((await repos.steps.listByTask(task.id))[1]!.correccion).toBeNull();
        // El destino tiene que estar ANTES de la verificación.
        await expect(repos.steps.loopBack(gate!.id, d!.id, 'x')).rejects.toBeInstanceOf(NotFoundError);
      });

      it('resumeUnfinished devuelve las vueltas a cero; resetForTask conserva el tipo y descarta corrección y vueltas', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [a, gate] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'sonnet' }, { tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-' }]);
        await repos.steps.transition(a!.id, 'corriendo');
        await repos.steps.transition(a!.id, 'ok');
        await repos.steps.transition(gate!.id, 'corriendo');
        await repos.steps.transition(gate!.id, 'fallo');
        await repos.steps.loopBack(gate!.id, a!.id, 'FAIL');
        await repos.steps.transition(gate!.id, 'corriendo');
        await repos.steps.transition(gate!.id, 'fallo');

        const resumed = await repos.steps.resumeUnfinished(task.id);
        expect(resumed.map((s) => [s.estado, s.vueltas])).toEqual([['pendiente', 0], ['pendiente', 0]]);

        await repos.steps.loopBack(gate!.id, a!.id, 'FAIL otra vez');
        const reset = await repos.steps.resetForTask(task.id);
        expect(reset.map((s) => [s.tipo, s.estado, s.correccion, s.vueltas])).toEqual([['agente', 'pendiente', null, 0], ['verificacion', 'pendiente', null, 0]]);
      });

      it('aplica la máquina de pasos: fallo permite reintento y ok solo vuelve a pendiente (para repetirse tras una verificación)', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [step] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'sonnet' }]);
        await repos.steps.transition(step!.id, 'corriendo');
        await repos.steps.transition(step!.id, 'fallo');
        const retried = await repos.steps.transition(step!.id, 'pendiente');
        expect(retried.estado).toBe('pendiente');

        await repos.steps.transition(step!.id, 'corriendo');
        await repos.steps.transition(step!.id, 'ok');
        await expect(repos.steps.transition(step!.id, 'fallo')).rejects.toBeInstanceOf(InvalidTransitionError);
        expect((await repos.steps.transition(step!.id, 'pendiente')).estado).toBe('pendiente');
      });

      it('resetForTask recrea los pasos en pendiente conservando su configuración', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const original = await repos.steps.replaceForTask(task.id, [
          { agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', budgetUsd: 1, sessionRef: 'elegida' },
          { agentId: 'codex', rol: 'revisar', modelo: 'gpt' },
        ]);
        await repos.steps.transition(original[0]!.id, 'corriendo');
        await repos.steps.transition(original[0]!.id, 'ok');

        const reset = await repos.steps.resetForTask(task.id);
        expect(reset.map((s) => [s.orden, s.agentId, s.rol, s.modelo, s.esfuerzo, s.budgetUsd, s.sessionRef, s.estado])).toEqual([
          [1, 'claude', 'implementar', 'sonnet', 'high', 1, 'elegida', 'pendiente'],
          [2, 'codex', 'revisar', 'gpt', null, null, null, 'pendiente'],
        ]);
        expect(reset[0]!.id).not.toBe(original[0]!.id); // son pasos nuevos
        expect(await repos.steps.listByTask(task.id)).toHaveLength(2);
        expect(await repos.steps.resetForTask('sin-pasos')).toEqual([]);
      });

      it('resetForTask deja el historial de runs ligado a la tarea (stepId en null)', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [step] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'm' }]);
        const run = await repos.runs.create({ taskId: task.id, stepId: step!.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
        await repos.steps.resetForTask(task.id);
        expect(await repos.runs.get(run.id)).toMatchObject({ taskId: task.id, stepId: null });
      });

      it('commits de una tarea: se guardan en orden, con sus archivos, y se borran con la tarea', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const first = await repos.taskCommits.add({ taskId: task.id, raiz: '/r/horno', rama: 'hephaestus/pan-1', commit: 'a'.repeat(40), archivos: ['LEEME.md', 'src/x.ts'] });
        handle.advanceTime(10);
        await repos.taskCommits.add({ taskId: task.id, raiz: '/r/horno', rama: 'hephaestus/pan-1', commit: 'b'.repeat(40), archivos: ['LEEME.md'] });
        expect(first).toMatchObject({ raiz: '/r/horno', archivos: ['LEEME.md', 'src/x.ts'] });
        expect((await repos.taskCommits.listByTask(task.id)).map((c) => c.commit[0])).toEqual(['a', 'b']);
        expect(await repos.taskCommits.listByTask('otra')).toEqual([]);
        await repos.projects.delete(projectId);
        expect(await repos.taskCommits.listByTask(task.id)).toEqual([]);
      });

      it('planes: se crean con su primera versión, se listan, se editan, versionan y se borran (también con el proyecto)', async () => {
        const { projectId } = await seedProject();
        const contenido = { objetivo: 'Pan', alcance: '', supuestos: ['hay horno'], fueraDeAlcance: [], riesgos: [], fases: [{ clave: 'F1', nombre: 'Masa', objetivo: '', criterioSalida: '', cortar: false, tareas: [] }] };
        const plan = await repos.plans.create({ projectId, nombre: 'Panadería', origen: 'existente', componentIds: ['c1'], referencias: [{ componentId: 'c1', ruta: 'src', tipo: 'carpeta' }], contenido, agentId: null });
        expect(plan).toMatchObject({ estado: 'borrador', version: 1, componentIds: ['c1'], referencias: [{ ruta: 'src' }], contenido: { supuestos: ['hay horno'] } });
        expect((await repos.plans.listVersions(plan.id)).map((v) => [v.numero, v.origen])).toEqual([[1, 'manual']]);

        handle.advanceTime(10);
        const otro = await repos.plans.create({ projectId, nombre: 'Otro', origen: 'nuevo', componentIds: [], referencias: [], contenido: { ...contenido, fases: [] }, agentId: 'claude' });
        expect((await repos.plans.list()).map((p) => p.id)).toEqual([otro.id, plan.id]);
        expect((await repos.plans.list({ projectId: 'otro' }))).toEqual([]);

        handle.advanceTime(10);
        await repos.plans.addVersion({ planId: plan.id, numero: 2, contenido: { ...contenido, objetivo: 'Pan con masa madre' }, origen: 'restaurada' });
        const editado = await repos.plans.update(plan.id, { nombre: 'Panadería 2', version: 2, contenido: { ...contenido, objetivo: 'Pan con masa madre' } });
        expect(editado).toMatchObject({ nombre: 'Panadería 2', version: 2, contenido: { objetivo: 'Pan con masa madre' } });
        expect(editado.updatedAt).toBeGreaterThan(plan.updatedAt);
        expect((await repos.plans.list()).map((p) => p.id)).toEqual([plan.id, otro.id]);
        expect((await repos.plans.listVersions(plan.id)).map((v) => v.numero)).toEqual([2, 1]);
        expect((await repos.plans.getVersion(plan.id, 1))?.contenido.objetivo).toBe('Pan');
        expect(await repos.plans.getVersion(plan.id, 9)).toBeNull();
        await expect(repos.plans.addVersion({ planId: plan.id, numero: 2, contenido, origen: 'manual' })).rejects.toThrow();
        await expect(repos.plans.update('no-existe', { nombre: 'x' })).rejects.toBeInstanceOf(NotFoundError);

        expect(plan.ejecucion).toBeNull();
        const ejecucion = { alcance: { tipo: 'fase' as const, fase: 'F1' }, claves: ['F1-T1'], actual: null, fasesAprobadas: ['F1'], motivo: 'espera' };
        expect((await repos.plans.update(plan.id, { estado: 'detenido', ejecucion })).ejecucion).toEqual(ejecucion);
        expect((await repos.plans.update(plan.id, { ejecucion: null })).ejecucion).toBeNull();

        await repos.plans.remove(otro.id);
        expect(await repos.plans.get(otro.id)).toBeNull();
        await expect(repos.plans.remove(otro.id)).rejects.toBeInstanceOf(NotFoundError);
        await repos.projects.delete(projectId);
        expect(await repos.plans.get(plan.id)).toBeNull();
        expect(await repos.plans.listVersions(plan.id)).toEqual([]);
      });

      it('tareas de un plan: guardan su lugar, se listan en orden (también archivadas), solo se borran sin ejecutar y sobreviven al plan', async () => {
        const { projectId } = await seedProject();
        const plan = await repos.plans.create({ projectId, nombre: 'Pan', origen: 'nuevo', componentIds: [], referencias: [], contenido: { objetivo: '', alcance: '', supuestos: [], fueraDeAlcance: [], riesgos: [], fases: [] }, agentId: null });
        const crear = (clave: string, orden: number) => repos.tasks.create({ projectId, titulo: clave, descripcion: 'd', plan: { id: plan.id, fase: 'F1', clave, orden } });
        const segunda = await crear('F1-T2', 2);
        const primera = await crear('F1-T1', 1);
        const suelta = await seedTask(projectId);
        expect(primera).toMatchObject({ planId: plan.id, planFase: 'F1', planClave: 'F1-T1', planOrden: 1 });
        expect(suelta).toMatchObject({ planId: null, planFase: null, planClave: null, planOrden: null });
        expect((await repos.tasks.listByPlans([plan.id])).map((x) => x.id)).toEqual([primera.id, segunda.id]);
        expect(await repos.tasks.listByPlans([])).toEqual([]);

        await repos.runs.create({ taskId: primera.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
        expect(await repos.tasks.deleteUnrun(primera.id)).toBe(false);
        expect(await repos.tasks.deleteUnrun('no-existe')).toBe(false);
        await repos.tasks.transition(segunda.id, 'lista');
        await repos.tasks.transition(segunda.id, 'encolada');
        expect(await repos.tasks.deleteUnrun(segunda.id)).toBe(false);
        await repos.tasks.transition(segunda.id, 'lista');
        expect(await repos.tasks.deleteUnrun(segunda.id)).toBe(true);
        expect((await repos.tasks.listByPlans([plan.id])).map((x) => x.id)).toEqual([primera.id]);

        await repos.plans.remove(plan.id);
        expect(await repos.tasks.get(primera.id)).toMatchObject({ planId: null, planClave: 'F1-T1' });
      });

      it('conversación de un plan: en orden aunque sea el mismo milisegundo, un turno a la vez, y se va con el plan', async () => {
        const { projectId } = await seedProject();
        const plan = await repos.plans.create({ projectId, nombre: 'Pan', origen: 'nuevo', componentIds: [], referencias: [], contenido: { objetivo: '', alcance: '', supuestos: [], fueraDeAlcance: [], riesgos: [], fases: [] }, agentId: null });
        expect(plan.modelo).toBeNull();
        for (let i = 0; i < 12; i++) await repos.plans.addMessage({ planId: plan.id, autor: i % 2 === 0 ? 'persona' : 'planificador', texto: `m${i}`, estado: 'ok', agentId: null, modelo: null });
        expect((await repos.plans.listMessages(plan.id)).map((m) => m.texto)).toEqual(Array.from({ length: 12 }, (_, i) => `m${i}`));
        expect(await repos.plans.isThinking(plan.id)).toBe(false);
        const turno = await repos.plans.addMessage({ planId: plan.id, autor: 'planificador', texto: '', estado: 'pensando', agentId: 'claude', modelo: 'sonnet' });
        expect(turno).toMatchObject({ cambios: null, aviso: null, version: null, sessionRef: null, costoUsd: null, facturacion: null, endedAt: null });
        expect(await repos.plans.isThinking(plan.id)).toBe(true);
        expect(await repos.plans.isThinking('otro')).toBe(false);
        expect(await repos.plans.interruptThinking()).toBe(1);
        expect(await repos.plans.interruptThinking()).toBe(0);
        expect(await repos.plans.updateMessage(turno.id, { estado: 'ok', texto: 'listo', cambios: 'x', version: 2, sessionRef: 's', costoUsd: 0.5, facturacion: 'api', endedAt: 9 })).toMatchObject({ estado: 'ok', texto: 'listo', version: 2, costoUsd: 0.5, facturacion: 'api' });
        await expect(repos.plans.updateMessage('no-existe', { texto: 'x' })).rejects.toBeInstanceOf(NotFoundError);
        await repos.plans.remove(plan.id);
        expect(await repos.plans.listMessages(plan.id)).toEqual([]);
      });

      it('cambiar un plan: guarda cómo estaba aprobado, reubica o suelta sus tareas y suma lo gastado', async () => {
        const { projectId } = await seedProject();
        const contenido = { objetivo: 'Pan', alcance: '', supuestos: [], fueraDeAlcance: [], riesgos: [], fases: [] };
        const plan = await repos.plans.create({ projectId, nombre: 'Pan', origen: 'nuevo', componentIds: [], referencias: [], contenido, agentId: null });
        expect(plan.aprobado).toBeNull();
        const aprobado = { version: 1, contenido, componentIds: ['c1'], referencias: [{ componentId: 'c1', ruta: 'src', tipo: 'carpeta' as const }] };
        expect((await repos.plans.update(plan.id, { aprobado })).aprobado).toEqual(aprobado);
        expect((await repos.plans.update(plan.id, { aprobado: null })).aprobado).toBeNull();

        const crear = (clave: string, orden: number) => repos.tasks.create({ projectId, titulo: clave, descripcion: 'd', plan: { id: plan.id, fase: 'F1', clave, orden } });
        const [a, b] = [await crear('F1-T1', 1), await crear('F1-T2', 2)];
        await repos.tasks.setPlanPlace(a.id, { fase: 'F2', orden: 3 });
        expect(await repos.tasks.get(a.id)).toEqual({ ...a, planFase: 'F2', planOrden: 3 });
        expect((await repos.tasks.listByPlans([plan.id])).map((x) => x.id)).toEqual([b.id, a.id]);
        await expect(repos.tasks.setPlanPlace('no-existe', null)).rejects.toBeInstanceOf(NotFoundError);

        expect(await repos.plans.cost(plan.id)).toEqual({ tareas: { costoUsd: 0, equivalenteUsd: 0 }, conversacion: { costoUsd: 0, equivalenteUsd: 0 }, sinInformar: 0 });
        const run = async (taskId: string, agentId: string, facturacion: 'api' | 'suscripcion', costoUsd: number | null) => {
          const { id } = await repos.runs.create({ taskId, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k', facturacion });
          await repos.runs.finish(id, 'ok', costoUsd === null ? {} : { costoUsd });
        };
        await run(a.id, 'claude', 'api', 0.5);
        await run(b.id, 'claude', 'suscripcion', 0.25);
        await run(b.id, 'claude', 'suscripcion', null);
        await run(b.id, 'verificacion', 'api', null);
        await run((await seedTask(projectId)).id, 'claude', 'api', 9);
        const mensaje = async (autor: 'persona' | 'planificador', costoUsd: number | null) => {
          const { id } = await repos.plans.addMessage({ planId: plan.id, autor, texto: 'x', estado: 'ok', agentId: null, modelo: null });
          await repos.plans.updateMessage(id, { costoUsd, facturacion: 'suscripcion' });
        };
        await mensaje('persona', null);
        await mensaje('planificador', 0.125);
        expect(await repos.plans.cost(plan.id)).toEqual({ tareas: { costoUsd: 0.5, equivalenteUsd: 0.25 }, conversacion: { costoUsd: 0, equivalenteUsd: 0.125 }, sinInformar: 1 });

        await repos.tasks.setPlanPlace(a.id, null);
        expect(await repos.tasks.get(a.id)).toMatchObject({ planId: null, planFase: null, planClave: null, planOrden: null });
      });

      it('resetForTask conserva el modo de permisos de cada paso', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        await repos.steps.replaceForTask(task.id, [
          { agentId: 'claude', rol: 'implementar', modelo: 'm', permisos: 'edicion' },
          { agentId: 'claude', rol: 'revisar', modelo: 'm' },
        ]);
        expect((await repos.steps.resetForTask(task.id)).map((s) => s.permisos)).toEqual(['edicion', null]);
      });

      it('append agrega un paso pendiente al final, con sus instrucciones, y resetForTask lo descarta', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [first] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'm' }]);
        expect(first!.instrucciones).toBeNull();
        await repos.steps.transition(first!.id, 'corriendo');
        await repos.steps.transition(first!.id, 'ok');

        const added = await repos.steps.append(task.id, { agentId: 'claude', rol: 'directo', modelo: 'm', sessionRef: 's-1', permisos: 'edicion', instrucciones: 'Renombrá el botón' });
        expect(added).toMatchObject({ orden: 2, estado: 'pendiente', instrucciones: 'Renombrá el botón', sessionRef: 's-1', permisos: 'edicion' });
        expect((await repos.steps.listByTask(task.id)).map((s) => s.orden)).toEqual([1, 2]);
        // En una tarea sin pasos, el primero agregado es el 1.
        expect((await repos.steps.append((await seedTask(projectId, 'vacía')).id, { agentId: 'claude', rol: 'directo', modelo: 'm' })).orden).toBe(1);

        const reset = await repos.steps.resetForTask(task.id);
        expect(reset.map((s) => [s.orden, s.rol, s.instrucciones])).toEqual([[1, 'implementar', null]]);
      });

      it('el flag fork se guarda, se puede cambiar y sobrevive a resetForTask', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [step] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'm', sessionRef: 's', fork: true }]);
        expect(step!.fork).toBe(true);
        await repos.steps.setFork(step!.id, false);
        expect((await repos.steps.listByTask(task.id))[0]!.fork).toBe(false);
        await repos.steps.setFork(step!.id, true);
        expect((await repos.steps.resetForTask(task.id))[0]!.fork).toBe(true);
        await expect(repos.steps.setFork('no-existe', true)).rejects.toBeInstanceOf(NotFoundError);
        // Pasar el paso a otro agente (respaldo): cambia su configuración y suelta la sesión fija y la copia.
        const [actual] = await repos.steps.listByTask(task.id);
        await repos.steps.setSession(actual!.id, 's-fija');
        await repos.steps.switchAgent(actual!.id, { agentId: 'suplente', modelo: 'sup-1', esfuerzo: null, permisos: 'planificar' });
        expect((await repos.steps.listByTask(task.id))[0]).toMatchObject({ agentId: 'suplente', modelo: 'sup-1', esfuerzo: null, permisos: 'planificar', sessionRef: null, fork: false });
        await expect(repos.steps.switchAgent('no-existe', { agentId: 'x', modelo: 'y', esfuerzo: null, permisos: null })).rejects.toBeInstanceOf(NotFoundError);
        // por defecto NO se hace fork
        const [plain] = await repos.steps.replaceForTask((await seedTask(projectId, 'otra')).id, [{ agentId: 'claude', rol: 'implementar', modelo: 'm' }]);
        expect(plain!.fork).toBe(false);
      });

      it('guarda la sesión destino elegida al definir el paso', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [step] = await repos.steps.replaceForTask(task.id, [
          { agentId: 'claude', rol: 'implementar', modelo: 'sonnet', sessionRef: 'sesion-elegida', budgetUsd: 0.5 },
        ]);
        expect(step).toMatchObject({ sessionRef: 'sesion-elegida', budgetUsd: 0.5 });
      });

      it('listByTasks trae los pasos de varias tareas en orden, y vacío si no hay ids', async () => {
        const { projectId } = await seedProject();
        const a = await seedTask(projectId, 'a');
        const b = await seedTask(projectId, 'b');
        const c = await seedTask(projectId, 'c');
        await repos.steps.replaceForTask(a.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'm' }, { agentId: 'codex', rol: 'revisar', modelo: 'm' }]);
        await repos.steps.replaceForTask(b.id, [{ agentId: 'qwen', rol: 'tests', modelo: 'm' }]);

        const steps = await repos.steps.listByTasks([a.id, b.id, c.id]);
        expect(steps.map((s) => [s.taskId === a.id ? 'a' : 'b', s.orden])).toEqual(expect.arrayContaining([['a', 1], ['a', 2], ['b', 1]]));
        expect(steps).toHaveLength(3);
        expect(await repos.steps.listByTasks([])).toEqual([]);
      });

      it('setSession guarda la sesión del paso y permite quitarla', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const [step] = await repos.steps.replaceForTask(task.id, [{ agentId: 'claude', rol: 'implementar', modelo: 'sonnet' }]);
        await repos.steps.setSession(step!.id, 'sess-1');
        expect((await repos.steps.listByTask(task.id))[0]?.sessionRef).toBe('sess-1');
        await repos.steps.setSession(step!.id, null);
        expect((await repos.steps.listByTask(task.id))[0]?.sessionRef).toBeNull();
        await expect(repos.steps.setSession('no-existe', 'x')).rejects.toBeInstanceOf(NotFoundError);
      });
    });

    describe('runs', () => {
      async function seedRun() {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const run = await repos.runs.create({
          taskId: task.id,
          agentId: 'claude',
          cwd: '/x',
          modelo: 'sonnet',
          claveSerializacion: 'proyecto:abc',
        });
        return { task, run };
      }

      it('nace corriendo con la clave de serialización congelada', async () => {
        const { run } = await seedRun();
        expect(run.estado).toBe('corriendo');
        expect(run.claveSerializacion).toBe('proyecto:abc');
        expect(run.denegaciones).toBe(0);
        expect((await repos.runs.listByEstado('corriendo')).map((r) => r.id)).toEqual([run.id]);
      });

      it('finish guarda costo y resultado, y una segunda finalización da StaleStateError', async () => {
        const { run } = await seedRun();
        const done = await repos.runs.finish(run.id, 'ok', { costoUsd: 0.42, tokensIn: 10, tokensOut: 20, resumen: 'listo', exitCode: 0 });
        expect(done.estado).toBe('ok');
        expect(done.costoUsd).toBe(0.42);
        expect(done.endedAt).not.toBeNull();

        // Carrera cancelación vs. fin natural: la segunda no puede pisar a la primera.
        await expect(repos.runs.finish(run.id, 'cancelado')).rejects.toBeInstanceOf(StaleStateError);
        expect((await repos.runs.get(run.id))?.estado).toBe('ok');
      });

      it('finish guarda la caché y el contexto; contextBySession da el del run más nuevo de cada sesión del agente', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const mk = async (agentId: string, sessionRef: string | null, contextoTokens?: number) => {
          const run = await repos.runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
          if (sessionRef !== null) await repos.runs.setSessionRef(run.id, sessionRef);
          handle.advanceTime(10);
          return repos.runs.finish(run.id, 'ok', { tokensIn: 1_500, tokensCacheLectura: 1_000, tokensCacheEscritura: 400, ...(contextoTokens === undefined ? {} : { contextoTokens }) });
        };
        const done = await mk('claude', 'ses-a', 120_000);
        expect([done.tokensCacheLectura, done.tokensCacheEscritura, done.contextoTokens]).toEqual([1_000, 400, 120_000]);
        await mk('claude', 'ses-a', 180_000);
        await mk('claude', 'ses-a'); // sin medir: no pisa el último medido
        await mk('claude', 'ses-b', 5_000);
        await mk('codex', 'ses-c', 9_000);
        await mk('claude', null, 7_000);

        expect(Object.fromEntries(await repos.runs.contextBySession('claude'))).toEqual({ 'ses-a': 180_000, 'ses-b': 5_000 });
      });

      it('listBySession da los runs de esa sesión del agente, del más viejo al más nuevo', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const mk = async (agentId: string, sessionRef: string | null) => {
          const run = await repos.runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
          if (sessionRef !== null) await repos.runs.setSessionRef(run.id, sessionRef);
          handle.advanceTime(10);
          return run;
        };
        const a = await mk('claude', 'ses-a');
        await mk('claude', 'ses-b');
        await mk('codex', 'ses-a');
        await mk('claude', null);
        const b = await mk('claude', 'ses-a');

        expect((await repos.runs.listBySession('claude', 'ses-a')).map((r) => r.id)).toEqual([a.id, b.id]);
      });

      it('finish sobre un run inexistente da NotFoundError', async () => {
        await expect(repos.runs.finish('no-existe', 'fallo')).rejects.toBeInstanceOf(NotFoundError);
      });

      it('latestByTasks devuelve el run más reciente de cada tarea', async () => {
        const { projectId } = await seedProject();
        const t1 = await seedTask(projectId, 't1');
        const t2 = await seedTask(projectId, 't2');
        const t3 = await seedTask(projectId, 't3'); // sin runs
        const mk = (taskId: string) => repos.runs.create({ taskId, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });

        const first = await mk(t1.id);
        await repos.runs.finish(first.id, 'fallo');
        handle.advanceTime(10);
        const second = await mk(t1.id);
        const only = await mk(t2.id);

        const latest = await repos.runs.latestByTasks([t1.id, t2.id, t3.id]);
        expect(latest.map((r) => r.id).sort()).toEqual([second.id, only.id].sort());
        expect(await repos.runs.latestByTasks([])).toEqual([]);
      });

      it('wallTimeSince suma el tiempo de los runs recientes (los activos cuentan hasta ahora) y excluye los viejos', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const mk = () => repos.runs.create({ taskId: task.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });

        const old = await mk(); //  t=0: corre 10 s y termina
        handle.advanceTime(10_000);
        await repos.runs.finish(old.id, 'ok');
        handle.advanceTime(100_000); // t=110 s: empieza "hoy"
        const since = (await repos.runs.get(old.id))!.endedAt! + 50_000;

        handle.advanceTime(50_000);
        const done = await mk(); //   t=160 s: corre 30 s y termina
        handle.advanceTime(30_000);
        await repos.runs.finish(done.id, 'ok');
        handle.advanceTime(5_000);
        await mk(); //                t=195 s: sigue activo
        handle.advanceTime(20_000); // ahora t=215 s: el activo lleva 20 s

        const now = (await repos.runs.get(done.id))!.endedAt! + 25_000;
        expect(await repos.runs.wallTimeSince(since, now)).toBe(30_000 + 20_000);
        expect(await repos.runs.wallTimeSince(0, now)).toBe(10_000 + 30_000 + 20_000); // incluyendo el viejo
        expect(await repos.runs.wallTimeSince(now + 1, now)).toBe(0);
      });

      it('wallTimeSince nunca devuelve negativo aunque el reloj retroceda', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const run = await repos.runs.create({ taskId: task.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
        expect(await repos.runs.wallTimeSince(0, run.startedAt - 5_000)).toBe(0);
      });

      it('compactFinishedBefore borra los EVENTOS de los runs terminados viejos y conserva el run (prompt y respuesta); respeta activos y recientes', async () => {
        const { projectId } = await seedProject();
        const task = await seedTask(projectId);
        const mk = () => repos.runs.create({ taskId: task.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k', prompt: 'Revisá el horno' });

        const viejo = await mk();
        await repos.runEvents.append(viejo.id, [{ tipo: 'texto', payload: 1 }, { tipo: 'fin', payload: 2 }]);
        await repos.runs.finish(viejo.id, 'ok', { resumen: 'El horno anda.' });
        const activoViejo = await mk(); // arrancó hace mucho pero SIGUE corriendo: jamás se borra
        handle.advanceTime(1_000_000);
        const reciente = await mk();
        await repos.runs.finish(reciente.id, 'ok');
        const cutoff = (await repos.runs.get(reciente.id))!.endedAt! - 1;

        expect(await repos.runs.compactFinishedBefore(cutoff)).toEqual([viejo.id]);
        const compactado = await repos.runs.get(viejo.id);
        expect(compactado).toMatchObject({ prompt: 'Revisá el horno', resumen: 'El horno anda.', estado: 'ok' }); // lo que se consulta, intacto
        expect(compactado?.compactadaAt).toEqual(expect.any(Number));
        expect(await repos.runEvents.lastSeq(viejo.id)).toBe(0); // los eventos (lo pesado) se fueron
        expect((await repos.runs.get(activoViejo.id))?.compactadaAt).toBeNull();
        expect((await repos.runs.get(reciente.id))?.compactadaAt).toBeNull();
        expect(await repos.tasks.get(task.id)).not.toBeNull(); // la tarea se conserva
        expect(await repos.runs.compactFinishedBefore(cutoff)).toEqual([]); // idempotente: uno ya compactado no se vuelve a tocar
      });

      it('listByProject: runs de las tareas de UN proyecto, del más nuevo al más viejo, paginado y con búsqueda', async () => {
        const a = await seedProject('pa');
        const b = await seedProject('pb');
        const taskA = await repos.tasks.create({ projectId: a.projectId, titulo: 'Horno 50%', descripcion: '' });
        const taskB = await repos.tasks.create({ projectId: b.projectId, titulo: 'Despensa', descripcion: '' });
        const mk = async (taskId: string, prompt: string, resumen: string) => {
          const run = await repos.runs.create({ taskId, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k', prompt });
          await repos.runs.finish(run.id, 'ok', { resumen });
          handle.advanceTime(10);
          return run;
        };
        const r1 = await mk(taskA.id, 'Revisá el horno', 'Está caliente');
        const r2 = await mk(taskA.id, 'Medí el gas', 'Hay PÉRDIDA');
        await mk(taskB.id, 'Contá las latas', 'Doce');
        const r3 = await mk(taskA.id, 'Limpiá', 'Listo');

        const page = await repos.runs.listByProject(a.projectId, { limit: 2, offset: 0 });
        expect(page.total).toBe(3); // solo los del proyecto A
        expect(page.runs.map((r) => r.id)).toEqual([r3.id, r2.id]); // el más nuevo primero
        expect(page.runs[0]).toMatchObject({ prompt: 'Limpiá', resumen: 'Listo' });
        expect((await repos.runs.listByProject(a.projectId, { limit: 2, offset: 2 })).runs.map((r) => r.id)).toEqual([r1.id]);

        const find = async (texto: string) => (await repos.runs.listByProject(a.projectId, { texto, limit: 10, offset: 0 })).runs.map((r) => r.id);
        expect(await find('gas')).toEqual([r2.id]); // en el prompt
        expect(await find('pérdida')).toEqual([r2.id]); // en la respuesta, sin distinguir mayúsculas
        expect((await find('50%')).sort()).toEqual([r1.id, r2.id, r3.id].sort()); // en el título de la tarea; el % no es comodín
        expect(await find('latas')).toEqual([]); // es de otro proyecto
      });

      it('listByProject filtra por estado, agente y rango del inicio (desde inclusive, hasta exclusive), y el total respeta los filtros', async () => {
        const { projectId } = await seedProject('pf');
        const task = await repos.tasks.create({ projectId, titulo: 'Horno', descripcion: '' });
        const mk = async (agentId: string, estado: 'ok' | 'fallo' | null) => {
          const run = await repos.runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
          if (estado !== null) await repos.runs.finish(run.id, estado);
          handle.advanceTime(10);
          return run;
        };
        const r1 = await mk('claude', 'ok');
        const r2 = await mk('codex', 'fallo');
        const r3 = await mk('claude', 'fallo');
        const r4 = await mk('claude', null); // sigue corriendo

        const ids = async (filter: Partial<Parameters<Repos['runs']['listByProject']>[1]>) => {
          const page = await repos.runs.listByProject(projectId, { limit: 10, offset: 0, ...filter });
          return { ids: page.runs.map((r) => r.id), total: page.total };
        };
        expect(await ids({ estado: 'fallo' })).toEqual({ ids: [r3.id, r2.id], total: 2 });
        expect(await ids({ estado: 'corriendo' })).toEqual({ ids: [r4.id], total: 1 });
        expect(await ids({ agentId: 'claude' })).toEqual({ ids: [r4.id, r3.id, r1.id], total: 3 });
        expect(await ids({ agentId: 'claude', estado: 'fallo' })).toEqual({ ids: [r3.id], total: 1 });
        expect(await ids({ desde: r2.startedAt, hasta: r4.startedAt })).toEqual({ ids: [r3.id, r2.id], total: 2 });
        expect(await ids({ desde: r4.startedAt })).toEqual({ ids: [r4.id], total: 1 });
        expect(await ids({ hasta: r2.startedAt })).toEqual({ ids: [r1.id], total: 1 });
        expect((await repos.runs.listByProject(projectId, { agentId: 'claude', limit: 1, offset: 1 })).total).toBe(3); // el total no depende de la página
        expect(await ids({ agentId: 'qwen' })).toEqual({ ids: [], total: 0 });
        expect((await ids({ taskId: r1.taskId })).total).toBe(4);
        expect(await ids({ taskId: 'otra-tarea' })).toEqual({ ids: [], total: 0 });
      });

      it('activityByProject: última actividad y cantidad de runs por proyecto', async () => {
        const a = await seedProject('pa');
        const b = await seedProject('pb');
        await seedProject('sin-runs');
        const ta = await repos.tasks.create({ projectId: a.projectId, titulo: 'a', descripcion: '' });
        const tb = await repos.tasks.create({ projectId: b.projectId, titulo: 'b', descripcion: '' });
        const mk = (taskId: string) => repos.runs.create({ taskId, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
        await mk(ta.id);
        handle.advanceTime(100);
        const lastA = await mk(ta.id);
        handle.advanceTime(100);
        const onlyB = await mk(tb.id);

        const rows = Object.fromEntries((await repos.runs.activityByProject()).map((r) => [r.projectId, r]));
        expect(Object.keys(rows).sort()).toEqual([a.projectId, b.projectId].sort());
        expect(rows[a.projectId]).toEqual({ projectId: a.projectId, ultimaAt: lastA.startedAt, runs: 2 });
        expect(rows[b.projectId]).toEqual({ projectId: b.projectId, ultimaAt: onlyB.startedAt, runs: 1 });
      });

      it('addDenegacion incrementa el contador', async () => {
        const { run } = await seedRun();
        await repos.runs.addDenegacion(run.id);
        await repos.runs.addDenegacion(run.id);
        expect((await repos.runs.get(run.id))?.denegaciones).toBe(2);
      });

      it('guarda proceso, sesión y base git', async () => {
        const { run } = await seedRun();
        await repos.runs.setProcess(run.id, { pid: 4242, procStartedAt: 1_700_000_000_000 });
        await repos.runs.setSessionRef(run.id, 'sess-9');
        await repos.runs.setGitBaseRef(run.id, 'abc123');
        const stored = await repos.runs.get(run.id);
        expect(stored).toMatchObject({ pid: 4242, procStartedAt: 1_700_000_000_000, sessionRef: 'sess-9', gitBaseRef: 'abc123' });
      });
    });

    describe('eventos de run', () => {
      async function seedRunId(nombre = 'p'): Promise<string> {
        const { projectId } = await seedProject(nombre);
        const task = await seedTask(projectId);
        return (await repos.runs.create({ taskId: task.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' })).id;
      }

      it('asigna seq contiguo entre llamadas y permite catch-up por desdeSeq', async () => {
        const runId = await seedRunId();
        await repos.runEvents.append(runId, [
          { tipo: 'texto', payload: { texto: 'a' } },
          { tipo: 'texto', payload: { texto: 'b' } },
        ]);
        await repos.runEvents.append(runId, [{ tipo: 'fin', payload: { ok: true } }]);

        expect(await repos.runEvents.lastSeq(runId)).toBe(3);
        const all = await repos.runEvents.list(runId);
        expect(all.map((e) => e.seq)).toEqual([1, 2, 3]);

        const tail = await repos.runEvents.list(runId, { desdeSeq: 2 });
        expect(tail.map((e) => e.tipo)).toEqual(['fin']);
        expect(await repos.runEvents.list(runId, { limit: 2 })).toHaveLength(2);
      });

      it('conserva el payload JSON y numera cada run por separado', async () => {
        const run1 = await seedRunId('p1');
        const run2 = await seedRunId('p2');
        await repos.runEvents.append(run1, [{ tipo: 'uso', payload: { costoUsd: 0.1, nested: { a: [1, 2, 3] } } }]);
        await repos.runEvents.append(run2, [{ tipo: 'texto', payload: 'plano' }]);

        expect((await repos.runEvents.list(run1))[0]?.payload).toEqual({ costoUsd: 0.1, nested: { a: [1, 2, 3] } });
        expect((await repos.runEvents.list(run2))[0]?.seq).toBe(1);
        expect(await repos.runEvents.lastSeq('sin-eventos')).toBe(0);
      });

      it('append vacío no falla', async () => {
        const runId = await seedRunId();
        expect(await repos.runEvents.append(runId, [])).toEqual([]);
      });
    });

    describe('políticas de permisos', () => {
      it('gana la más específica: agente+proyecto > proyecto > agente > global', async () => {
        const { projectId } = await seedProject();
        expect(await repos.policies.resolve('claude', projectId)).toEqual([]);

        await repos.policies.upsert({ autoApprove: ['Read'] });
        expect(await repos.policies.resolve('claude', projectId)).toEqual(['Read']);

        await repos.policies.upsert({ agentId: 'claude', autoApprove: ['Read', 'Edit'] });
        expect(await repos.policies.resolve('claude', projectId)).toEqual(['Read', 'Edit']);
        expect(await repos.policies.resolve('codex', projectId)).toEqual(['Read']);

        await repos.policies.upsert({ projectId, autoApprove: ['Bash(test)'] });
        expect(await repos.policies.resolve('claude', projectId)).toEqual(['Bash(test)']);

        await repos.policies.upsert({ agentId: 'claude', projectId, autoApprove: ['Write'] });
        expect(await repos.policies.resolve('claude', projectId)).toEqual(['Write']);
      });

      it('remove borra la política y vuelve a regir la menos específica', async () => {
        const { projectId } = await seedProject();
        await repos.policies.upsert({ autoApprove: ['Read'] });
        const specific = await repos.policies.upsert({ projectId, autoApprove: ['Write'] });
        expect(await repos.policies.resolve('claude', projectId)).toEqual(['Write']);

        await repos.policies.remove(specific.id);
        expect(await repos.policies.resolve('claude', projectId)).toEqual(['Read']);
        await repos.policies.remove('no-existe'); // idempotente
      });

      it('upsert sobre el mismo alcance actualiza sin duplicar (incluida la global)', async () => {
        await repos.policies.upsert({ autoApprove: ['Read'] });
        await repos.policies.upsert({ autoApprove: ['Read', 'Edit'] });
        const all = await repos.policies.list();
        expect(all).toHaveLength(1);
        expect(all[0]).toMatchObject({ agentId: null, projectId: null, autoApprove: ['Read', 'Edit'] });
      });
    });

    describe('plantillas', () => {
      const horno = { rol: 'horno', titulo: 'Revisar el horno', descripcion: 'una línea', plantilla: 'Revisá el horno.' };

      it('insertMissing inserta las que faltan y respeta las ediciones del usuario', async () => {
        expect(await repos.roleTemplates.insertMissing(templatesFrom(DEFAULT_ROLE_TEMPLATES))).toBe(Object.keys(DEFAULT_ROLE_TEMPLATES).length);
        await repos.roleTemplates.upsert({ rol: 'implementar', titulo: '', descripcion: '', plantilla: 'MI PLANTILLA' });
        expect(await repos.roleTemplates.insertMissing(templatesFrom(DEFAULT_ROLE_TEMPLATES))).toBe(0);
        expect((await repos.roleTemplates.get('implementar'))?.plantilla).toBe('MI PLANTILLA');
        expect(await repos.roleTemplates.list()).toHaveLength(Object.keys(DEFAULT_ROLE_TEMPLATES).length);
      });

      it('upsert crea y reemplaza por nombre (con título y descripción); list ordena por título visible; remove informa si existía', async () => {
        await repos.roleTemplates.upsert(horno);
        await repos.roleTemplates.upsert({ rol: 'alacena', titulo: '', descripcion: '', plantilla: 'A' });
        await repos.roleTemplates.upsert({ rol: 'zz', titulo: 'Batidora', descripcion: '', plantilla: 'B' });
        const edited = await repos.roleTemplates.upsert({ ...horno, plantilla: 'Revisá el horno dos veces.' });
        expect(edited).toMatchObject({ rol: 'horno', titulo: 'Revisar el horno', plantilla: 'Revisá el horno dos veces.' });
        // Sin título se ordena por el nombre: alacena, Batidora, Revisar el horno.
        expect((await repos.roleTemplates.list()).map((t) => t.rol)).toEqual(['alacena', 'zz', 'horno']);
        expect(await repos.roleTemplates.get('horno')).toMatchObject({ titulo: 'Revisar el horno', descripcion: 'una línea' });
        expect(await repos.roleTemplates.remove('horno')).toBe(true);
        expect(await repos.roleTemplates.remove('horno')).toBe(false);
        expect(await repos.roleTemplates.get('horno')).toBeNull();
      });
    });

    describe('settings', () => {
      it('get/set/all', async () => {
        expect(await repos.settings.get('paralelismo')).toBeNull();
        await repos.settings.set('paralelismo', '3');
        await repos.settings.set('paralelismo', '4');
        expect(await repos.settings.get('paralelismo')).toBe('4');
        expect((await repos.settings.all())['paralelismo']).toBe('4');
      });
    });

    describe('consumo agregado de runs', () => {
      async function finishedRun(
        projectId: string,
        agentId: string,
        data: { estado?: 'ok' | 'fallo'; costoUsd?: number; tokensIn?: number; tokensOut?: number; tokensCacheLectura?: number; ms?: number; denegaciones?: number; facturacion?: Facturacion },
      ) {
        const task = await seedTask(projectId, `t-${agentId}-${Math.random()}`);
        const run = await repos.runs.create({ taskId: task.id, agentId, cwd: '/x', modelo: 'm', claveSerializacion: 'k', ...(data.facturacion === undefined ? {} : { facturacion: data.facturacion }) });
        for (let i = 0; i < (data.denegaciones ?? 0); i++) await repos.runs.addDenegacion(run.id);
        handle.advanceTime(data.ms ?? 1_000);
        return repos.runs.finish(run.id, data.estado ?? 'ok', {
          ...(data.costoUsd === undefined ? {} : { costoUsd: data.costoUsd }),
          ...(data.tokensIn === undefined ? {} : { tokensIn: data.tokensIn }),
          ...(data.tokensOut === undefined ? {} : { tokensOut: data.tokensOut }),
          ...(data.tokensCacheLectura === undefined ? {} : { tokensCacheLectura: data.tokensCacheLectura }),
        });
      }

      it('separa lo pagado por uso del equivalente de las suscripciones y suma la caché', async () => {
        const { projectId } = await seedProject('facturas');
        await finishedRun(projectId, 'claude', { costoUsd: 0.5, tokensIn: 100, tokensCacheLectura: 80, facturacion: 'suscripcion' });
        await finishedRun(projectId, 'claude', { costoUsd: 0.25, tokensIn: 10, tokensCacheLectura: 5, facturacion: 'api' });
        await finishedRun(projectId, 'claude', { costoUsd: 0.125 }); // sin facturación conocida: cuenta como pagado
        await finishedRun(projectId, 'claude', { facturacion: 'suscripcion' }); // sin costo: no suma a ninguno

        expect((await repos.runs.usageSummary({}))[0]).toMatchObject({
          runs: 4,
          costoUsd: 0.375,
          runsConCosto: 2,
          equivalenteUsd: 0.5,
          runsConEquivalente: 1,
          tokensIn: 110,
          tokensCache: 85,
        });
      });

      it('fillFacturacion completa solo los runs de ese agente que no la tenían', async () => {
        const { projectId } = await seedProject('viejos');
        const viejo = await finishedRun(projectId, 'claude', {});
        const nuevo = await finishedRun(projectId, 'claude', { facturacion: 'api' });
        const otro = await finishedRun(projectId, 'codex', {});
        expect(await repos.runs.fillFacturacion('claude', 'suscripcion')).toBe(1);
        expect((await repos.runs.get(viejo.id))?.facturacion).toBe('suscripcion');
        expect((await repos.runs.get(nuevo.id))?.facturacion).toBe('api');
        expect((await repos.runs.get(otro.id))?.facturacion).toBeNull();
        expect(await repos.runs.fillFacturacion('claude', 'suscripcion')).toBe(0);
      });

      it('listSinCosto y setCostoCalculado: runs terminados con tokens y sin costo; nunca pisa un costo', async () => {
        const { projectId } = await seedProject('sin-costo');
        const pendiente = await finishedRun(projectId, 'codex', { tokensIn: 10 });
        await finishedRun(projectId, 'codex', { tokensIn: 10, costoUsd: 0.5 });
        await finishedRun(projectId, 'codex', {}); // sin tokens: no hay nada que calcular
        await finishedRun(projectId, 'claude', { tokensIn: 10 }); // otro agente
        const task = await seedTask(projectId);
        await repos.runs.create({ taskId: task.id, agentId: 'codex', cwd: '/x', modelo: 'm', claveSerializacion: 'k' }); // en curso

        expect((await repos.runs.listSinCosto(['codex'])).map((r) => r.id)).toEqual([pendiente.id]);
        expect(await repos.runs.listSinCosto([])).toEqual([]);
        expect(await repos.runs.setCostoCalculado(pendiente.id, 0.75)).toBe(true);
        expect((await repos.runs.get(pendiente.id))?.costoUsd).toBe(0.75);
        expect(await repos.runs.setCostoCalculado(pendiente.id, 9)).toBe(false);
        expect((await repos.runs.get(pendiente.id))?.costoUsd).toBe(0.75);
        expect(await repos.runs.listSinCosto(['codex'])).toEqual([]);
      });

      it('agrupa por proyecto y agente y suma costo, tokens, tiempo y denegaciones', async () => {
        const { projectId: p1 } = await seedProject('uno');
        const { projectId: p2 } = await seedProject('dos');
        await finishedRun(p1, 'claude', { costoUsd: 0.5, tokensIn: 100, tokensOut: 10, ms: 2_000, denegaciones: 1 });
        await finishedRun(p1, 'claude', { costoUsd: 0.25, tokensIn: 50, tokensOut: 5, ms: 3_000, estado: 'fallo' });
        await finishedRun(p1, 'codex', { tokensIn: 7, tokensOut: 3, ms: 1_000 }); // no informa costo
        await finishedRun(p2, 'claude', { costoUsd: 1, ms: 500 });

        const rows = await repos.runs.usageSummary({});
        const find = (projectId: string, agentId: string) => rows.find((r) => r.projectId === projectId && r.agentId === agentId)!;
        expect(rows).toHaveLength(3);
        expect(find(p1, 'claude')).toMatchObject({ runs: 2, ok: 1, fallidos: 1, costoUsd: 0.75, runsConCosto: 2, tokensIn: 150, tokensOut: 15, tiempoMs: 5_000, denegaciones: 1 });
        // Sin costo informado: suma 0 pero NO cuenta como run con costo (no es lo mismo que "costó cero").
        expect(find(p1, 'codex')).toMatchObject({ runs: 1, costoUsd: 0, runsConCosto: 0, tokensIn: 7 });
        expect(find(p2, 'claude')).toMatchObject({ runs: 1, costoUsd: 1, tiempoMs: 500 });
      });

      it('respeta el rango sobre el inicio del run (desde inclusive, hasta exclusive)', async () => {
        const { projectId } = await seedProject('rango');
        const early = await finishedRun(projectId, 'claude', { costoUsd: 1 });
        handle.advanceTime(10_000);
        const late = await finishedRun(projectId, 'claude', { costoUsd: 2 });
        const cut = late.startedAt;

        expect((await repos.runs.usageSummary({ desde: cut }))[0]!.costoUsd).toBe(2);
        expect((await repos.runs.usageSummary({ hasta: cut }))[0]!.costoUsd).toBe(1); // exclusive
        expect((await repos.runs.usageSummary({ desde: early.startedAt, hasta: cut + 1 }))[0]!.runs).toBe(2);
        expect(await repos.runs.usageSummary({ desde: cut + 1 })).toEqual([]);
        expect((await repos.runs.listBetween({ desde: cut })).map((r) => r.id)).toEqual([late.id]);
        expect((await repos.runs.listBetween({})).map((r) => r.id)).toEqual([early.id, late.id]); // del más viejo al más nuevo
      });

      it('un run en curso cuenta como run pero no suma tiempo (todavía no terminó)', async () => {
        const { projectId } = await seedProject('curso');
        const task = await seedTask(projectId);
        await repos.runs.create({ taskId: task.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
        handle.advanceTime(5_000);
        expect((await repos.runs.usageSummary({}))[0]).toMatchObject({ runs: 1, ok: 0, fallidos: 0, tiempoMs: 0 });
      });

      it('sin runs devuelve una lista vacía', async () => {
        expect(await repos.runs.usageSummary({})).toEqual([]);
        expect(await repos.runs.listBetween({})).toEqual([]);
      });
    });

    describe('aprobaciones de permisos', () => {
      let runs = 0;
      async function seedRun() {
        const { projectId } = await seedProject(`proyecto-${++runs}`);
        const task = await seedTask(projectId);
        return repos.runs.create({ taskId: task.id, agentId: 'claude', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
      }

      it('create deja la solicitud pendiente, con hora de pedido y de vencimiento', async () => {
        const run = await seedRun();
        const a = await repos.approvals.create({ runId: run.id, tool: 'Bash', payload: { command: 'npm test' }, expiraAt: 99_999_999_999_999 });
        expect(a).toMatchObject({ runId: run.id, tool: 'Bash', payload: { command: 'npm test' }, estado: 'pendiente', decididoAt: null, motivo: null, expiraAt: 99_999_999_999_999 });
        expect(a.solicitadoAt).toBeTypeOf('number');
        expect(await repos.approvals.get(a.id)).toEqual(a);
        expect(await repos.approvals.get('nada')).toBeNull();
      });

      it('listPending devuelve solo las pendientes, de la más antigua a la más nueva', async () => {
        const run = await seedRun();
        const first = await repos.approvals.create({ runId: run.id, tool: 'A', expiraAt: 1 });
        handle.advanceTime(10);
        const second = await repos.approvals.create({ runId: run.id, tool: 'B', expiraAt: 1 });
        handle.advanceTime(10);
        const third = await repos.approvals.create({ runId: run.id, tool: 'C', expiraAt: 1 });
        await repos.approvals.decide(second.id, 'permitido');
        expect((await repos.approvals.listPending()).map((a) => a.id)).toEqual([first.id, third.id]);
        expect((await repos.approvals.listByRun(run.id)).map((a) => a.tool)).toEqual(['A', 'B', 'C']);
      });

      it('decide registra el estado, la hora y el motivo; una ya resuelta no se puede volver a resolver', async () => {
        const run = await seedRun();
        const a = await repos.approvals.create({ runId: run.id, tool: 'Edit', expiraAt: 1 });
        handle.advanceTime(5_000);
        const denied = await repos.approvals.decide(a.id, 'denegado', 'no toques eso');
        expect(denied).toMatchObject({ estado: 'denegado', motivo: 'no toques eso' });
        expect(denied.decididoAt! - a.solicitadoAt).toBe(5_000);

        await expect(repos.approvals.decide(a.id, 'permitido')).rejects.toThrow(InvalidTransitionError); // ya no es pendiente
        await expect(repos.approvals.decide(a.id, 'expirado')).rejects.toThrow(InvalidTransitionError);
        expect((await repos.approvals.get(a.id))!.estado).toBe('denegado');
        await expect(repos.approvals.decide('nada', 'permitido')).rejects.toThrow(NotFoundError);
      });

      it('expirePending de un run no toca las de otros runs ni las ya resueltas', async () => {
        const run1 = await seedRun();
        const run2 = await seedRun();
        const pending = await repos.approvals.create({ runId: run1.id, tool: 'A', expiraAt: 1 });
        const decided = await repos.approvals.create({ runId: run1.id, tool: 'B', expiraAt: 1 });
        const other = await repos.approvals.create({ runId: run2.id, tool: 'C', expiraAt: 1 });
        await repos.approvals.decide(decided.id, 'permitido');

        const expired = await repos.approvals.expirePending({ runId: run1.id }, 'run cancelado');
        expect(expired.map((a) => a.id)).toEqual([pending.id]);
        expect(await repos.approvals.get(pending.id)).toMatchObject({ estado: 'expirado', motivo: 'run cancelado' });
        expect((await repos.approvals.get(decided.id))!.estado).toBe('permitido');
        expect((await repos.approvals.get(other.id))!.estado).toBe('pendiente');

        expect((await repos.approvals.expirePending({}, 'arranque')).map((a) => a.id)).toEqual([other.id]); // sin filtro: todas
        expect(await repos.approvals.expirePending({}, 'otra vez')).toEqual([]); // idempotente
      });

      it('compactar un run (retención) conserva sus aprobaciones: son parte de lo que se decidió', async () => {
        const run = await seedRun();
        const a = await repos.approvals.create({ runId: run.id, tool: 'A', expiraAt: 1 });
        await repos.runs.finish(run.id, 'ok');
        await repos.runs.compactFinishedBefore(9_999_999_999_999); // todo run terminado antes de ese instante
        expect(await repos.approvals.get(a.id)).not.toBeNull();
      });
    });

    describe('estado de agentes', () => {
      it('sin probe previo no hay estado', async () => {
        expect(await repos.agentStates.get('claude')).toBeNull();
        expect(await repos.agentStates.list()).toEqual([]);
      });

      it('record guarda con la hora actual y pisa el anterior, conservando la lista de modelos', async () => {
        const first = await repos.agentStates.record('ollama', { saludable: true, version: '0.9', modelosDetectados: ['a', 'b'], detalle: null });
        expect(first).toMatchObject({ agentId: 'ollama', saludable: true, version: '0.9', modelosDetectados: ['a', 'b'] });
        expect(first.ultimoProbeAt).toBeTypeOf('number');

        handle.advanceTime(5_000);
        const second = await repos.agentStates.record('ollama', { saludable: false, version: null, modelosDetectados: null, detalle: 'caído' });
        expect(second.ultimoProbeAt! - first.ultimoProbeAt!).toBe(5_000);
        expect(await repos.agentStates.get('ollama')).toEqual(second);
        expect(second.modelosDetectados).toBeNull();
        expect(await repos.agentStates.list()).toHaveLength(1); // un solo registro por agente
      });

      it('list ordena por agente', async () => {
        await repos.agentStates.record('b', { saludable: true, version: null, modelosDetectados: null, detalle: null });
        await repos.agentStates.record('a', { saludable: true, version: null, modelosDetectados: [], detalle: null });
        expect((await repos.agentStates.list()).map((s) => s.agentId)).toEqual(['a', 'b']);
        expect((await repos.agentStates.get('a'))!.modelosDetectados).toEqual([]); // [] ≠ null
      });
    });

    describe('transacciones (UnitOfWork)', () => {
      it('hace commit de todo si el callback termina bien', async () => {
        await handle.uow.transaction(async (tx) => {
          const domain = await tx.domains.create({ nombre: 'T', color: '#000000' });
          await tx.projects.create({ domainId: domain.id, nombre: 'p' });
        });
        expect(await repos.domains.findByNombre('T')).not.toBeNull();
      });

      it('hace rollback COMPLETO si el callback lanza', async () => {
        await expect(
          handle.uow.transaction(async (tx) => {
            const domain = await tx.domains.create({ nombre: 'T', color: '#000000' });
            await tx.projects.create({ domainId: domain.id, nombre: 'p' });
            throw new Error('boom');
          }),
        ).rejects.toThrow('boom');
        expect(await repos.domains.findByNombre('T')).toBeNull();
        expect(await repos.projects.list()).toHaveLength(0);
      });

      it('soporta await de trabajo ajeno a la base dentro de la transacción', async () => {
        await handle.uow.transaction(async (tx) => {
          await tx.domains.create({ nombre: 'A', color: '#000000' });
          await sleep(15);
          await tx.domains.create({ nombre: 'B', color: '#000000' });
        });
        expect((await repos.domains.list()).map((d) => d.nombre)).toEqual(['A', 'B']);
      });

      it('aísla: una lectura concurrente NUNCA ve datos no confirmados de una transacción abierta', async () => {
        const writer = handle.uow.transaction(async (tx) => {
          await tx.domains.create({ nombre: 'FANTASMA', color: '#000000' });
          await sleep(30); // ventana en la que otra operación podría colarse en una implementación ingenua
          throw new Error('rollback');
        });
        writer.catch(() => undefined);

        await sleep(10);
        const seenMidTransaction = await repos.domains.list();
        await expect(writer).rejects.toThrow('rollback');

        expect(seenMidTransaction.map((d) => d.nombre)).not.toContain('FANTASMA');
        expect(await repos.domains.findByNombre('FANTASMA')).toBeNull();
      });

      it('una transacción anidada se une a la externa (un solo commit/rollback)', async () => {
        await expect(
          handle.uow.transaction(async (outer) => {
            await outer.domains.create({ nombre: 'EXT', color: '#000000' });
            await handle.uow.transaction(async (inner) => {
              await inner.domains.create({ nombre: 'INT', color: '#000000' });
            });
            throw new Error('falla externa');
          }),
        ).rejects.toThrow('falla externa');
        expect(await repos.domains.list()).toHaveLength(0);
      });

      it('una transacción fallida no bloquea las siguientes', async () => {
        await expect(handle.uow.transaction(async () => Promise.reject(new Error('x')))).rejects.toThrow('x');
        await handle.uow.transaction(async (tx) => {
          await tx.domains.create({ nombre: 'OK', color: '#000000' });
        });
        expect(await repos.domains.findByNombre('OK')).not.toBeNull();
      });
    });
  });
}
