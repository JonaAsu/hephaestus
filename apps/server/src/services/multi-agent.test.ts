import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CodexAdapter, QwenAdapter, makeFakeCliForTests } from '@aisd/adapters/testing';
import { silentLogger, type AgentAdapter } from '@aisd/core';
import { openMemoryDatabase } from '../db/test-helpers';
import { RunEventBus } from '../events/bus';
import { createRuntime, type Runtime } from '../runtime';
import { agentConfig } from '../test/harness';

const CODEX = `
emit({ type: 'thread.started', thread_id: 'codex-sess-1' });
emit({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'hecho por codex' } });
emit({ type: 'turn.completed', usage: { input_tokens: 7, output_tokens: 3 } });
`;
const QWEN = `
emit({ type: 'system', subtype: 'session_start', session_id: 'qwen-sess-1' });
emit({ type: 'assistant', session_id: 'qwen-sess-1', message: { content: [{ type: 'text', text: 'hecho por qwen' }] } });
emit({ type: 'result', subtype: 'success', is_error: false, session_id: 'qwen-sess-1', result: 'hecho por qwen', usage: { input_tokens: 7, output_tokens: 3 } });
`;

let db: ReturnType<typeof openMemoryDatabase>;
let runtime: Runtime;
let projectId: string;

beforeEach(async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'aisd-proj-'));
  const codex = await makeFakeCliForTests(CODEX);
  const qwen = await makeFakeCliForTests(QWEN);
  db = openMemoryDatabase();
  const domain = await db.uow.repos.domains.create({ nombre: 'D', color: '#112233' });
  const project = await db.uow.repos.projects.create({ domainId: domain.id, nombre: 'p' });
  projectId = project.id;
  await db.uow.repos.components.create({ projectId, nombre: 'api', tipo: 'api', cwd });

  const entry = (id: string, tipo: 'codex' | 'qwen', adapter: AgentAdapter) => [id, { adapter, config: agentConfig({ id, tipo, modelos: ['m'] }) }] as const;
  runtime = createRuntime({
    uow: db.uow,
    adapters: new Map([
      entry('codex', 'codex', new CodexAdapter({ executablePath: codex.path })),
      entry('qwen', 'qwen', new QwenAdapter({ executablePath: qwen.path })),
    ]),
    bus: new RunEventBus(),
    logger: silentLogger,
    processEnv: { PATH: process.env['PATH'] ?? '' },
    pollMs: 3_600_000,
  });
});
afterEach(async () => {
  await runtime.stop();
  db.close();
});

describe('la misma tarea corre en distintos agentes cambiando solo el selector', () => {
  it.each([
    ['codex', 'codex-sess-1', 'hecho por codex'],
    ['qwen', 'qwen-sess-1', 'hecho por qwen'],
  ])('%s: tarea hecha, eventos con el mismo contrato y sesión vinculada', async (agentId, sessionRef, resumen) => {
    const { taskId, runId } = await runtime.runService.startDirect({ projectId, agentId, prompt: 'mismo pedido', modelo: 'm' });
    await runtime.runService.drain();

    expect((await db.uow.repos.tasks.get(taskId))!.estado).toBe('hecha');
    const run = (await db.uow.repos.runs.get(runId))!;
    expect(run).toMatchObject({ estado: 'ok', sessionRef, resumen, tokensIn: 7, tokensOut: 3 });

    const tipos = (await db.uow.repos.runEvents.list(runId)).map((e) => e.tipo);
    expect(tipos[0]).toBe('inicio');
    expect(tipos.at(-1)).toBe('fin');
    expect(tipos.filter((t) => t === 'fin')).toHaveLength(1);
    expect(tipos).toEqual(['inicio', 'texto', 'uso', 'fin']);

    expect(await db.uow.repos.bindings.activeFor(agentId, projectId)).toMatchObject({ sessionRef });
  });

  it('un agente sin costo en USD rechaza un presupuesto en dólares en vez de ignorarlo', async () => {
    await expect(runtime.runService.startDirect({ projectId, agentId: 'codex', prompt: 'x', modelo: 'm', budgetUsd: 1 })).rejects.toThrow(/no informa costos/);
  });

  it('un agente sin fork rechaza ejecutar en copia', async () => {
    await expect(runtime.runService.startDirect({ projectId, agentId: 'qwen', prompt: 'x', modelo: 'm', sessionRef: 's', fork: true })).rejects.toThrow(/fork/);
  });
});
