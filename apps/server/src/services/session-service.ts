import type { ActiveRuns } from './active-runs';
import { NotFoundError, type AgentAdapter, type SessionBinding, type SessionView, type UnitOfWork } from '@aisd/core';
import { ValidationError } from './errors';

export type { SessionView };

export interface SessionAgents {
  get(agentId: string): { adapter: AgentAdapter } | undefined;
}

export class SessionService {
  constructor(
    private readonly deps: {
      uow: UnitOfWork;
      agents: SessionAgents;
      active?: ActiveRuns;
      /** Antes de eliminar una sesión (la memoria la guarda primero); si lanza, no se elimina. */
      beforeDelete?: (agentId: string, sessionRef: string) => Promise<void>;
    },
  ) {}

  private adapterFor(agentId: string): AgentAdapter {
    const entry = this.deps.agents.get(agentId);
    if (entry === undefined) throw new NotFoundError('agente', agentId);
    return entry.adapter;
  }

  /** Sesiones del agente con los proyectos a los que están vinculadas, de la más reciente a la más vieja. */
  async list(agentId: string): Promise<SessionView[]> {
    const adapter = this.adapterFor(agentId);
    const { repos } = this.deps.uow;
    const [sessions, bindings, projects, domains, archivedRefs, contextos, memorias] = await Promise.all([
      adapter.listSessions(),
      repos.bindings.listActive(),
      repos.projects.list(),
      repos.domains.list(),
      repos.sessionArchive.listRefs(agentId),
      repos.runs.contextBySession(agentId),
      repos.sessionMemory.savedAtByAgent(agentId),
    ]);
    const archived = new Set(archivedRefs);
    const projectById = new Map(projects.map((p) => [p.id, p]));
    const domainById = new Map(domains.map((d) => [d.id, d]));

    // Sesiones abiertas en otro proceso (terminal, editor): se leen en una sola pasada. Si no se puede saber,
    // se muestran sin marca: es información, no un bloqueo.
    let abiertas: ReadonlyMap<string, string> = new Map();
    if (adapter.busySessions !== undefined) {
      try {
        abiertas = await adapter.busySessions();
      } catch {
        abiertas = new Map();
      }
    }
    const propias = new Map((this.deps.active?.list() ?? []).flatMap((run) => (run.agentId === agentId && run.sessionRef ? [[run.sessionRef, run.titulo] as const] : [])));

    return [...sessions]
      .sort((a, b) => b.ultimaActividad - a.ultimaActividad)
      .map((session) => ({
        ...session,
        agentId,
        archivada: archived.has(session.sessionRef),
        ...(propias.has(session.sessionRef)
          ? { ocupada: { detalle: `ejecutando «${propias.get(session.sessionRef)}» desde el dashboard` } }
          : abiertas.has(session.sessionRef)
            ? { ocupada: { detalle: abiertas.get(session.sessionRef)! } }
            : {}),
        ...(contextos.has(session.sessionRef) ? { contextoTokens: contextos.get(session.sessionRef)! } : {}),
        ...(memorias.has(session.sessionRef) ? { memoriaAt: memorias.get(session.sessionRef)! } : {}),
        vinculos: bindings
          .filter((b) => b.agentId === agentId && b.sessionRef === session.sessionRef)
          .flatMap((b) => {
            const project = projectById.get(b.projectId);
            if (project === undefined) return [];
            const domain = domainById.get(project.domainId);
            return [
              {
                bindingId: b.id,
                projectId: project.id,
                proyecto: project.nombre,
                dominio: domain === undefined ? null : { nombre: domain.nombre, color: domain.color },
              },
            ];
          }),
      }));
  }

  /** Vincula una sesión existente a un proyecto; reemplaza el vínculo anterior de ese agente en ese proyecto. */
  async bind(input: { agentId: string; projectId: string; sessionRef: string }): Promise<SessionBinding> {
    const adapter = this.adapterFor(input.agentId);
    const { repos } = this.deps.uow;
    if ((await repos.projects.get(input.projectId)) === null) throw new NotFoundError('proyecto', input.projectId);

    const session = (await adapter.listSessions()).find((s) => s.sessionRef === input.sessionRef);
    if (session === undefined) throw new NotFoundError('sesión', input.sessionRef);

    return repos.bindings.bind({
      agentId: input.agentId,
      projectId: input.projectId,
      sessionRef: session.sessionRef,
      cwd: session.cwd,
      ...(session.titulo === undefined ? {} : { titulo: session.titulo }),
    });
  }

  async unbind(bindingId: string): Promise<void> {
    const { repos } = this.deps.uow;
    if ((await repos.bindings.get(bindingId)) === null) throw new NotFoundError('vínculo', bindingId);
    await repos.bindings.deactivate(bindingId);
  }

  // --- gestión (renombrar / archivar / eliminar) --------------------------------------------------

  /** Renombra la sesión en el almacén del agente, si el agente lo permite. */
  async rename(input: { agentId: string; sessionRef: string; titulo: string }): Promise<void> {
    const adapter = this.adapterFor(input.agentId);
    if (adapter.capabilities.renombrarSesion !== true || adapter.renameSession === undefined) {
      throw new ValidationError(`El agente ${input.agentId} no permite renombrar sesiones.`);
    }
    const titulo = input.titulo.trim();
    if (titulo === '') throw new ValidationError('El título no puede quedar vacío.');
    await this.requireManageable(adapter, input.agentId, input.sessionRef, 'renombrar');
    await adapter.renameSession(input.sessionRef, titulo);
  }

  /** Marca local del dashboard: vale para cualquier agente y no toca sus archivos. */
  async setArchived(input: { agentId: string; sessionRef: string; archivada: boolean }): Promise<void> {
    const adapter = this.adapterFor(input.agentId);
    // Desarchivar no exige que la sesión siga existiendo: debe poder limpiarse una marca huérfana.
    if (input.archivada) await this.requireSession(adapter, input.sessionRef);
    await this.deps.uow.repos.sessionArchive.setArchived(input.agentId, input.sessionRef, input.archivada);
  }

  /** Elimina la sesión del almacén del agente (irreversible) y desactiva sus vínculos y su marca de archivo. */
  async remove(input: { agentId: string; sessionRef: string }): Promise<void> {
    const adapter = this.adapterFor(input.agentId);
    if (adapter.capabilities.eliminarSesion !== true || adapter.deleteSession === undefined) {
      throw new ValidationError(`El agente ${input.agentId} no permite eliminar sesiones.`);
    }
    await this.requireManageable(adapter, input.agentId, input.sessionRef, 'eliminar');
    await this.deps.beforeDelete?.(input.agentId, input.sessionRef);
    await adapter.deleteSession(input.sessionRef);

    // Limpieza local: un binding a una sesión borrada rompería el despacho "usar la sesión vinculada".
    const { repos } = this.deps.uow;
    const stale = (await repos.bindings.listActive()).filter((b) => b.agentId === input.agentId && b.sessionRef === input.sessionRef);
    for (const binding of stale) await repos.bindings.deactivate(binding.id);
    await repos.sessionArchive.setArchived(input.agentId, input.sessionRef, false);
  }

  private async requireSession(adapter: AgentAdapter, sessionRef: string): Promise<void> {
    const session = (await adapter.listSessions()).find((s) => s.sessionRef === sessionRef);
    if (session === undefined) throw new NotFoundError('sesión', sessionRef);
  }

  /** La sesión existe y nadie la está usando (ni otro proceso ni un run del dashboard). */
  private async requireManageable(adapter: AgentAdapter, agentId: string, sessionRef: string, verbo: string): Promise<void> {
    await this.requireSession(adapter, sessionRef);
    const propia = (this.deps.active?.list() ?? []).find((run) => run.agentId === agentId && run.sessionRef === sessionRef);
    if (propia !== undefined) throw new ValidationError(`No se puede ${verbo}: la sesión está ejecutando «${propia.titulo}» desde el dashboard.`);
    if (adapter.busySessions !== undefined) {
      const abiertas = await adapter.busySessions().catch(() => new Map<string, string>());
      const detalle = abiertas.get(sessionRef);
      if (detalle !== undefined) throw new ValidationError(`No se puede ${verbo}: la sesión está ${detalle}.`);
    }
  }
}
