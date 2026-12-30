import { NotFoundError, type Policy, type UnitOfWork } from '@aisd/core';
import { ValidationError } from './errors';

const MAX_TOOLS = 100;
const MAX_TOOL_LENGTH = 200;

export class PolicyService {
  constructor(private readonly deps: { uow: UnitOfWork; hasAgent(agentId: string): boolean }) {}

  list(): Promise<Policy[]> {
    return this.deps.uow.repos.policies.list();
  }

  /** Crea o actualiza la política de un alcance (global, por agente, por proyecto o ambos). */
  async set(input: { agentId?: string; projectId?: string; autoApprove: string[] }): Promise<Policy> {
    const { repos } = this.deps.uow;
    if (input.agentId !== undefined && !this.deps.hasAgent(input.agentId)) throw new NotFoundError('agente', input.agentId);
    if (input.projectId !== undefined && (await repos.projects.get(input.projectId)) === null) throw new NotFoundError('proyecto', input.projectId);

    const tools = [...new Set(input.autoApprove.map((tool) => tool.trim()))].filter((tool) => tool !== '');
    if (tools.length > MAX_TOOLS) throw new ValidationError(`Demasiadas herramientas (máximo ${MAX_TOOLS}).`);
    const tooLong = tools.find((tool) => tool.length > MAX_TOOL_LENGTH);
    if (tooLong !== undefined) throw new ValidationError(`Un patrón de herramienta supera ${MAX_TOOL_LENGTH} caracteres.`);

    return repos.policies.upsert({
      ...(input.agentId === undefined ? {} : { agentId: input.agentId }),
      ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      autoApprove: tools,
    });
  }

  async remove(id: string): Promise<void> {
    const exists = (await this.deps.uow.repos.policies.list()).some((p) => p.id === id);
    if (!exists) throw new NotFoundError('política', id);
    await this.deps.uow.repos.policies.remove(id);
  }
}
