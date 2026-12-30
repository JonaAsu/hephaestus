import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotFoundError, silentLogger, type PermissionReply, type RunEvent, type Task } from '@aisd/core';
import { buildApp } from '../http/app';
import { createGate, createHarness, waitFor, type Harness, type Script } from '../test/harness';
import { ApprovalService, previewInput } from './approval-service';
import { ConflictError } from './errors';

let h: Harness;
beforeEach(async () => {
  h = await createHarness({ processEnv: { PATH: '/usr/bin', MI_TOKEN: 'secreto-super-largo-123' }, config: { auth: { envKey: 'MI_TOKEN' } } as never });
  Object.assign(h.adapter.capabilities, { aprobacionInteractiva: true });
});
afterEach(() => h.close());

const approvals = () => h.runtime.approvalService;
const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };

async function enqueue(titulo = 'Tarea'): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: titulo, paso });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  return task;
}

/** El agente pide permiso para una herramienta y cuenta qué le respondieron. */
function askingAgent(ask: { tool: string; detalle: string; input?: unknown } = { tool: 'Bash', detalle: 'npm test' }, replies: PermissionReply[] = []): Script {
  return async function* (ctx): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
    const reply = await ctx.request.onPermissionRequest!({ id: 'del-agente', ...ask });
    replies.push(reply);
    yield { tipo: 'texto', texto: `respuesta: ${reply.decision}`, parcial: false };
    yield { tipo: 'fin', ok: true, resumen: 'listo' };
  };
}

const pendingNow = async () => (await approvals().listPending())[0]!;
const runOf = async (task: Task) => (await h.uow.repos.runs.listByTask(task.id))[0]!;
const eventTypes = async (runId: string) => (await h.uow.repos.runEvents.list(runId)).map((e) => e.tipo);

describe('permisos interactivos — camino feliz', () => {
  it('permitir: el agente recibe "permitir", el run sigue y la tarea queda hecha', async () => {
    const replies: PermissionReply[] = [];
    h.adapter.script = askingAgent({ tool: 'Bash', detalle: 'npm test', input: { command: 'npm test' } }, replies);
    const task = await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);

    const view = await pendingNow();
    expect(view).toMatchObject({ tool: 'Bash', estado: 'pendiente', tarea: { titulo: 'Tarea' }, proyecto: { nombre: 'proyecto' }, run: { agentId: 'fake' } });
    expect(view.payload).toEqual({ detalle: 'npm test', input: { command: 'npm test' } });
    expect(view.expiraAt - view.solicitadoAt).toBe(60_000); // aprobacionExpiraSeg por defecto
    expect(replies).toEqual([]); // el agente sigue esperando

    const decided = await approvals().decide(view.id, 'permitir');
    expect(decided).toMatchObject({ estado: 'permitido', motivo: null });
    await h.runtime.executor.drain();

    expect(replies).toEqual([{ decision: 'permitir' }]);
    const run = await runOf(task);
    expect(run).toMatchObject({ estado: 'ok', denegaciones: 0 });
    expect((await h.uow.repos.tasks.get(task.id))!.estado).toBe('hecha');
    expect(await eventTypes(run.id)).toEqual(['inicio', 'permiso', 'permiso_resuelto', 'texto', 'fin']);
  });

  it('denegar: el agente recibe "denegar" con el motivo, el run CONTINÚA y la tarea va a Revisión', async () => {
    const replies: PermissionReply[] = [];
    h.adapter.script = askingAgent(undefined, replies);
    const task = await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);

    await approvals().decide((await pendingNow()).id, 'denegar', 'no corras tests acá');
    await h.runtime.executor.drain();

    expect(replies).toEqual([{ decision: 'denegar', motivo: 'no corras tests acá' }]);
    const run = await runOf(task);
    expect(run).toMatchObject({ estado: 'ok', denegaciones: 1 }); // el run terminó bien…
    expect((await h.uow.repos.tasks.get(task.id))!.estado).toBe('revision'); // …pero algo no se pudo hacer: alguien debe mirarlo
    const resolved = (await h.uow.repos.runEvents.list(run.id)).map((e) => e.payload as RunEvent).find((e) => e.tipo === 'permiso_resuelto');
    expect(resolved).toMatchObject({ decision: 'denegado', motivo: 'no corras tests acá' });
  });

  it('denegar sin motivo usa uno por defecto', async () => {
    const replies: PermissionReply[] = [];
    h.adapter.script = askingAgent(undefined, replies);
    await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);
    await approvals().decide((await pendingNow()).id, 'denegar', '   ');
    await h.runtime.executor.drain();
    expect(replies[0]).toEqual({ decision: 'denegar', motivo: 'Denegado desde el dashboard' });
  });

  it('varias solicitudes simultáneas del mismo run se resuelven por separado', async () => {
    const replies: Record<string, PermissionReply> = {};
    h.adapter.script = async function* (ctx): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      const [a, b] = await Promise.all([
        ctx.request.onPermissionRequest!({ id: '1', tool: 'Edit', detalle: 'a.ts' }),
        ctx.request.onPermissionRequest!({ id: '2', tool: 'Write', detalle: 'b.ts' }),
      ]);
      replies['Edit'] = a;
      replies['Write'] = b;
      yield { tipo: 'fin', ok: true };
    };
    await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 2);
    // Se piden en el mismo milisegundo: el orden de la lista no está garantizado, así que se identifican por herramienta.
    const pending = await approvals().listPending();
    const byTool = (tool: string) => pending.find((a) => a.tool === tool)!;
    await approvals().decide(byTool('Write').id, 'denegar');
    await approvals().decide(byTool('Edit').id, 'permitir');
    await h.runtime.executor.drain();
    expect(replies).toEqual({ Edit: { decision: 'permitir' }, Write: { decision: 'denegar', motivo: 'Denegado desde el dashboard' } });
  });
});

describe('permisos interactivos — cuándo NO se pregunta', () => {
  it('con el ajuste apagado el agente no recibe forma de pedir permiso (se deniega de plano)', async () => {
    await h.settings.update({ aprobacionInteractiva: false });
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: true };
    };
    await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.onPermissionRequest).toBeUndefined();
  });

  it('un agente que no soporta aprobación interactiva tampoco la recibe', async () => {
    Object.assign(h.adapter.capabilities, { aprobacionInteractiva: false });
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: true };
    };
    await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.onPermissionRequest).toBeUndefined();
  });

  it('por defecto y con soporte, sí se la entrega', async () => {
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: true };
    };
    await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    expect(h.adapter.requests[0]!.onPermissionRequest).toBeTypeOf('function');
  });
});

describe('permisos interactivos — vencimiento, cancelación y reinicio', () => {
  /** Servicio con un vencimiento de milisegundos, para probar el temporizador sin esperar un minuto. */
  async function fastService(ms: number) {
    const task = await enqueue();
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    const service = new ApprovalService({ uow: h.uow, bus: h.bus, settings: { get: async () => ({ aprobacionExpiraSeg: ms / 1000 }) } as never, logger: silentLogger });
    return { service, run };
  }

  it('si nadie responde vence sola: el agente recibe "denegar", se cuenta la denegación y queda registrada', async () => {
    const { service, run } = await fastService(40);
    const reply = await service.request(run.id, { id: 'x', tool: 'Bash', detalle: 'rm -rf /tmp/x' });
    expect(reply.decision).toBe('denegar');
    expect((reply as { motivo?: string }).motivo).toMatch(/venció sin respuesta/);

    const [approval] = await h.uow.repos.approvals.listByRun(run.id);
    expect(approval).toMatchObject({ estado: 'expirado' });
    expect((await h.uow.repos.runs.get(run.id))!.denegaciones).toBe(1);
    expect(await eventTypes(run.id)).toEqual(['permiso', 'permiso_resuelto']);
    expect(service.waiting).toBe(0);
  });

  it('responder DESPUÉS de que venció da conflicto (no se "permite" retroactivamente)', async () => {
    const { service, run } = await fastService(20);
    await service.request(run.id, { id: 'x', tool: 'Bash', detalle: 'x' });
    const [approval] = await h.uow.repos.approvals.listByRun(run.id);
    await expect(service.decide(approval!.id, 'permitir')).rejects.toThrow(ConflictError);
    expect((await h.uow.repos.approvals.get(approval!.id))!.estado).toBe('expirado');
  });

  it('decidir dos veces, o una solicitud inexistente, falla de forma clara', async () => {
    h.adapter.script = askingAgent();
    await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);
    const { id } = await pendingNow();
    await approvals().decide(id, 'permitir');
    await expect(approvals().decide(id, 'denegar')).rejects.toThrow(ConflictError);
    await expect(approvals().decide('nada', 'permitir')).rejects.toThrow(NotFoundError);
    await h.runtime.executor.drain();
  });

  it('cancelar el run con un permiso pendiente: expira, el agente deja de esperar y NO cuenta como denegación', async () => {
    const replies: PermissionReply[] = [];
    h.adapter.script = async function* (ctx): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      replies.push(await ctx.request.onPermissionRequest!({ id: 'x', tool: 'Bash', detalle: 'sleep 999' }));
      yield { tipo: 'fin', ok: false, error: 'cancelado' };
    };
    const task = await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);

    await h.service.cancel(h.runtime.active.list()[0]!.runId, 'basta');
    await h.runtime.executor.drain();

    expect(replies).toHaveLength(1);
    expect(replies[0]!.decision).toBe('denegar'); // el agente no queda colgado
    expect(await approvals().listPending()).toEqual([]);
    const run = await runOf(task);
    expect(run).toMatchObject({ estado: 'cancelado', denegaciones: 0 });
    const [approval] = await h.uow.repos.approvals.listByRun(run.id);
    expect(approval).toMatchObject({ estado: 'expirado', motivo: expect.stringContaining('run cancelado') });
    expect((await h.uow.repos.tasks.get(task.id))!.estado).toBe('revision');
  });

  it('el apagado del servidor libera a los agentes que esperan', async () => {
    const replies: PermissionReply[] = [];
    h.adapter.script = async function* (ctx): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      replies.push(await ctx.request.onPermissionRequest!({ id: 'x', tool: 'Bash', detalle: 'x' }));
      yield { tipo: 'fin', ok: false, error: 'detenido' };
    };
    await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);
    await h.runtime.stop('prueba');
    expect(replies).toHaveLength(1);
    expect(await approvals().listPending()).toEqual([]);
  });

  it('tras un crash, lo pendiente es huérfano y pasa a expirado al arrancar', async () => {
    const task = await enqueue();
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'm', claveSerializacion: 'k' });
    await h.uow.repos.approvals.create({ runId: run.id, tool: 'Bash', expiraAt: 1 });
    await h.uow.repos.approvals.create({ runId: run.id, tool: 'Edit', expiraAt: 1 });
    expect(await approvals().recoverAtBoot()).toBe(2);
    expect(await approvals().listPending()).toEqual([]);
    expect((await h.uow.repos.approvals.listByRun(run.id)).every((a) => a.estado === 'expirado' && /reinició/.test(a.motivo ?? ''))).toBe(true);
  });
});

describe('permisos interactivos — qué se guarda', () => {
  it('un secreto conocido del agente se redacta antes de guardarse y de mostrarse', async () => {
    h.adapter.script = askingAgent({ tool: 'Bash', detalle: 'curl -H "Authorization: secreto-super-largo-123" x', input: { command: 'echo secreto-super-largo-123' } });
    await enqueue();
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);
    const view = await pendingNow();
    expect(JSON.stringify(view)).not.toContain('secreto-super-largo-123');
    await approvals().decide(view.id, 'denegar');
    await h.runtime.executor.drain();
    const run = (await h.uow.repos.runs.listByEstado('ok'))[0]!;
    expect(JSON.stringify(await h.uow.repos.runEvents.list(run.id))).not.toContain('secreto-super-largo-123');
  });

  it('una entrada enorme (p. ej. un archivo entero) se acota a una vista previa', () => {
    expect(previewInput({ a: 1 })).toEqual({ a: 1 });
    expect(previewInput(undefined)).toBeUndefined();
    const huge = previewInput({ content: 'x'.repeat(50_000) }) as { _truncado: boolean; vista: string; caracteres: number };
    expect(huge._truncado).toBe(true);
    expect(huge.vista.length).toBeLessThan(20_100);
    expect(huge.caracteres).toBeGreaterThan(50_000);
  });
});

describe('permisos interactivos — HTTP', () => {
  const PORT = 8040;
  const HOST = { host: `127.0.0.1:${PORT}` };

  it('lista las pendientes con su contexto, valida el cuerpo y resuelve', async () => {
    const app = await buildApp(h.appDeps(PORT));
    const gate = createGate();
    h.adapter.script = async function* (ctx): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      const reply = await ctx.request.onPermissionRequest!({ id: 'x', tool: 'Write', detalle: 'a.txt' });
      await gate.wait;
      yield { tipo: 'texto', texto: reply.decision, parcial: false };
      yield { tipo: 'fin', ok: true };
    };
    await enqueue('Con permiso');
    await h.worker.tick();
    await waitFor(async () => (await approvals().listPending()).length === 1);

    const list = (await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: HOST })).json();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ tool: 'Write', tarea: { titulo: 'Con permiso' } });
    const id = list[0].id;
    const decide = (payload: unknown, url = `/api/v1/approvals/${id}/decision`) => app.inject({ method: 'POST', url, headers: HOST, payload: payload as object });

    expect((await decide({ decision: 'quizas' })).statusCode).toBe(400);
    expect((await decide({ decision: 'permitir', extra: 1 })).statusCode).toBe(400);
    expect((await decide({ decision: 'permitir' }, '/api/v1/approvals/nada/decision')).statusCode).toBe(404);
    const ok = await decide({ decision: 'permitir' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().estado).toBe('permitido');
    expect((await decide({ decision: 'denegar' })).statusCode).toBe(409); // ya resuelta

    gate.open();
    await h.runtime.executor.drain();
    const runId = (await h.uow.repos.runs.listByEstado('ok'))[0]!.id;
    const history = (await app.inject({ method: 'GET', url: `/api/v1/runs/${runId}/approvals`, headers: HOST })).json();
    expect(history.map((a: { estado: string }) => a.estado)).toEqual(['permitido']);
    expect((await app.inject({ method: 'GET', url: '/api/v1/runs/nada/approvals', headers: HOST })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/api/v1/approvals', headers: HOST })).json()).toEqual([]);
    await app.close();
  });
});

describe('permisos interactivos — tope de pendientes por run', () => {
  it('un agente que inunda de pedidos recibe "denegar" a partir del límite, sin llenar la base', async () => {
    const { MAX_PENDING_PER_RUN } = await import('./approval-service');
    let overflow: PermissionReply | undefined;
    h.adapter.script = async function* (ctx): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      for (let i = 0; i < MAX_PENDING_PER_RUN; i++) void ctx.request.onPermissionRequest!({ id: `${i}`, tool: 'Bash', detalle: `cmd ${i}` });
      await waitFor(async () => (await approvals().listPending()).length === MAX_PENDING_PER_RUN);
      overflow = await ctx.request.onPermissionRequest!({ id: 'extra', tool: 'Bash', detalle: 'una más' });
      await ctx.cancelled;
      yield { tipo: 'fin', ok: false, error: 'cancelado' };
    };
    await enqueue();
    await h.worker.tick();
    await waitFor(() => overflow !== undefined, 5_000, 'el rechazo por exceso');
    expect(overflow).toMatchObject({ decision: 'denegar', motivo: expect.stringContaining('demasiadas') });
    expect((await approvals().listPending()).length).toBe(MAX_PENDING_PER_RUN); // la 21ª nunca se registró
    await h.service.cancel(h.runtime.active.list()[0]!.runId, 'fin de la prueba');
    await h.runtime.executor.drain();
  });
});

describe('el resumen y el error finales de un run también se redactan', () => {
  it('un secreto conocido en fin.resumen / fin.error no llega a la base', async () => {
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'fin', ok: false, resumen: 'usé secreto-super-largo-123 para entrar', error: 'falló con secreto-super-largo-123 en stderr' };
    };
    const task = await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    const run = (await h.uow.repos.runs.listByTask(task.id))[0]!;
    expect(JSON.stringify(run)).not.toContain('secreto-super-largo-123');
    expect(run.error).toContain('[REDACTED]');
    expect(run.resumen).toContain('[REDACTED]');
  });
});

describe('se tachan TODOS los secretos que conoce el servidor, no solo la clave del agente que corre', () => {
  it('la clave de otro agente, el token de acceso o la contraseña de Postgres no llegan a la base', async () => {
    await h.close();
    h = await createHarness({ secrets: () => ['clave-de-otro-agente-9999', 'contraseña-postgres-1234'] });
    h.adapter.script = async function* (): AsyncGenerator<RunEvent> {
      yield { tipo: 'inicio', sessionRef: 's', modelo: 'fake' };
      yield { tipo: 'texto', texto: 'leí data/: clave-de-otro-agente-9999', parcial: false };
      yield { tipo: 'fin', ok: true, resumen: 'y también contraseña-postgres-1234' };
    };
    const task = await enqueue();
    await h.worker.tick();
    await h.runtime.executor.drain();
    const run = await runOf(task);
    const stored = JSON.stringify([run, await h.uow.repos.runEvents.list(run.id)]);
    expect(stored).not.toContain('clave-de-otro-agente-9999');
    expect(stored).not.toContain('contraseña-postgres-1234');
    expect(run.resumen).toContain('[REDACTED]');
  });
});
