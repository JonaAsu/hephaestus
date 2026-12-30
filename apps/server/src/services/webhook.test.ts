import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { silentLogger } from '@aisd/core';
import { createHarness, type Harness } from '../test/harness';
import type { ChangeEvent } from './change-feed';
import { signWebhook, WebhookNotifier, type WebhookPayload } from './webhook';

const SECRET = 'c'.repeat(64);

interface Received {
  headers: IncomingMessage['headers'];
  body: string;
}

let h: Harness;
const servers: Server[] = [];

beforeEach(async () => {
  h = await createHarness();
});
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((done) => s.close(done))));
  await h.close();
});

/** Servidor que responde con los códigos dados, en orden (el último se repite), y guarda lo recibido. */
function receiver(statuses: number[], extraHeaders: Record<string, string> = {}): Promise<{ url: string; received: Received[] }> {
  const received: Received[] = [];
  return new Promise((done) => {
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString()));
      req.on('end', () => {
        received.push({ headers: req.headers, body });
        res.writeHead(statuses[Math.min(received.length - 1, statuses.length - 1)] ?? 200, extraHeaders);
        res.end();
      });
    });
    servers.push(server);
    server.listen(0, '127.0.0.1', () => done({ url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`, received }));
  });
}

const notifier = (sleeps: number[] = []) =>
  new WebhookNotifier({
    uow: h.uow,
    settings: h.settings,
    logger: silentLogger,
    secret: () => SECRET,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });

async function stateEvent(): Promise<ChangeEvent> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Arreglar el horno', descripcion: 'x', paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake' } });
  return { tipo: 'tarea.estado', task: await h.taskService.transition(task.id, 'lista'), anterior: 'backlog' };
}

describe('WebhookNotifier', () => {
  it('manda un POST firmado que el receptor puede verificar', async () => {
    const { url, received } = await receiver([200]);
    await h.settings.update({ webhookUrl: url });
    const n = notifier();
    await n.handle(await stateEvent());
    await n.idle();

    expect(received).toHaveLength(1);
    const [{ headers, body }] = received as [Received];
    // Lo que haría el receptor, calculado aparte: HMAC-SHA256 de «<fecha>.<cuerpo>».
    const expected = `sha256=${createHmac('sha256', SECRET).update(`${String(headers['x-aisd-fecha'])}.${body}`).digest('hex')}`;
    expect(headers['x-aisd-firma']).toBe(expected);
    expect(Math.abs(Number(headers['x-aisd-fecha']) - Date.now() / 1000)).toBeLessThan(60);
    expect(headers['x-aisd-evento']).toBe('tarea.estado');
    const payload = JSON.parse(body) as WebhookPayload;
    expect(payload).toMatchObject({ evento: 'tarea.estado', entrega: headers['x-aisd-entrega'], tarea: { titulo: 'Arreglar el horno', estado: 'lista', anterior: 'backlog', archivada: false, proyecto: { nombre: 'proyecto' } } });
    // Con otro secreto la firma no coincide (quien recibe puede descartar lo falsificado).
    expect(signWebhook('d'.repeat(64), String(headers['x-aisd-fecha']), body)).not.toBe(headers['x-aisd-firma']);
  });

  it('reintenta ante un 5xx con espera creciente y entrega', async () => {
    const { url, received } = await receiver([503, 500, 200]);
    await h.settings.update({ webhookUrl: url });
    const sleeps: number[] = [];
    const n = notifier(sleeps);
    await n.handle(await stateEvent());
    await n.idle();
    expect(received).toHaveLength(3);
    expect(sleeps).toEqual([1_000, 5_000]);
    // Todos los intentos son la MISMA entrega (el receptor puede deduplicar).
    expect(new Set(received.map((r) => r.headers['x-aisd-entrega'])).size).toBe(1);
  });

  it('se rinde tras 3 reintentos, y no reintenta un 4xx', async () => {
    const down = await receiver([500]);
    await h.settings.update({ webhookUrl: down.url });
    const n = notifier();
    await n.handle(await stateEvent());
    await n.idle();
    expect(down.received).toHaveLength(4);

    const rejecting = await receiver([400]);
    await h.settings.update({ webhookUrl: rejecting.url });
    await n.handle(await stateEvent());
    await n.idle();
    expect(rejecting.received).toHaveLength(1);
  });

  it('no sigue redirecciones (el aviso y su firma no van a otro lado)', async () => {
    const target = await receiver([200]);
    const redirecting = await receiver([307], { location: target.url });
    await h.settings.update({ webhookUrl: redirecting.url });
    const n = notifier();
    await n.handle(await stateEvent());
    await n.idle();
    expect(target.received).toEqual([]);
  });

  it('apagado (URL vacía) no manda nada, y los cambios menores no avisan', async () => {
    const { url, received } = await receiver([200]);
    const n = notifier();
    await n.handle(await stateEvent());
    await n.idle();
    await h.settings.update({ webhookUrl: url });
    const event = await stateEvent();
    await n.handle({ tipo: 'tarea.actualizada', task: event.task });
    await n.idle();
    expect(received).toEqual([]);
  });

  it('manda los avisos en orden', async () => {
    const { url, received } = await receiver([200]);
    await h.settings.update({ webhookUrl: url });
    const n = notifier();
    const first = await stateEvent();
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Segunda', descripcion: 'x', paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake' } });
    await n.handle(first);
    await n.handle({ tipo: 'tarea.creada', task });
    await n.idle();
    expect(received.map((r) => (JSON.parse(r.body) as WebhookPayload).tarea.titulo)).toEqual(['Arreglar el horno', 'Segunda']);
  });

  it('un permiso pendiente se avisa con la tarea, qué se pide y hasta cuándo; apagado no manda nada', async () => {
    const { url, received } = await receiver([200]);
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Arreglar el horno', descripcion: 'x', paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake' } });
    const run = await h.uow.repos.runs.create({ taskId: task.id, agentId: 'fake', cwd: '/x', modelo: 'fake', claveSerializacion: 'k' });
    const approval = await h.uow.repos.approvals.create({ runId: run.id, tool: 'Bash', payload: { detalle: `rm -rf node_modules ${'x'.repeat(900)}`, input: { command: 'rm' } }, expiraAt: 1_800_000_000_000 });
    const n = notifier();

    await n.permission(approval); // sin URL configurada
    await n.idle();
    expect(received).toHaveLength(0);

    await h.settings.update({ webhookUrl: url });
    await n.permission(approval);
    await n.idle();
    expect(received).toHaveLength(1);
    expect(received[0]!.headers['x-aisd-evento']).toBe('permiso.pendiente');
    const payload = JSON.parse(received[0]!.body) as WebhookPayload;
    expect(payload).toMatchObject({ evento: 'permiso.pendiente', tarea: { id: task.id, titulo: 'Arreglar el horno', proyecto: { nombre: 'proyecto' } }, permiso: { id: approval.id, runId: run.id, herramienta: 'Bash', venceAt: '2027-01-15T08:00:00.000Z' } });
    expect(payload.permiso!.detalle).toHaveLength(500);
    expect(payload.permiso!.detalle.startsWith('rm -rf node_modules')).toBe(true);
    expect(JSON.stringify(payload)).not.toContain('"input"'); // la entrada completa de la herramienta no viaja
  });
});
