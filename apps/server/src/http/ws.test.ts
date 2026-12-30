import { createServer } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { Run, RunEventRow } from '@aisd/core';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app';
import { createGate, createHarness, SESSION_ID, type Harness } from '../test/harness';

type Frame = { type: 'event'; row: RunEventRow } | { type: 'run'; run: Run };

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const address = probe.address();
  if (address === null || typeof address === 'string') throw new Error('sin puerto');
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return address.port;
}

let h: Harness;
let app: FastifyInstance;
let port: number;

beforeEach(async () => {
  h = await createHarness();
  port = await freePort();
  app = await buildApp(h.appDeps(port));
  await app.listen({ port, host: '127.0.0.1' });
});
afterEach(async () => {
  await app.close();
  await h.close();
});

/** Conecta, junta TODOS los frames hasta que el servidor cierra, y devuelve también el código de cierre. */
function collectUntilClose(path: string, headers: Record<string, string> = {}): Promise<{ frames: Frame[]; code: number }> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
    const frames: Frame[] = [];
    socket.on('message', (data) => frames.push(JSON.parse(data.toString()) as Frame));
    socket.on('close', (code) => resolve({ frames, code }));
    socket.on('error', reject);
  });
}

const events = (frames: Frame[]) => frames.filter((f): f is Extract<Frame, { type: 'event' }> => f.type === 'event').map((f) => f.row);
const dispatch = () => h.service.startDirect({ projectId: h.projectId, agentId: 'fake', prompt: 'x', modelo: 'fake' });

describe('WebSocket /ws/runs/:id', () => {
  it('un run ya terminado entrega el histórico completo y el estado final, y cierra', async () => {
    const { runId } = await dispatch();
    await h.service.drain();

    const { frames, code } = await collectUntilClose(`/ws/runs/${runId}`);
    expect(events(frames).map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect(frames.at(-1)).toMatchObject({ type: 'run', run: { estado: 'ok' } });
    expect(code).toBe(1000);
  });

  it('con desdeSeq entrega solo lo posterior (reconexión sin duplicados)', async () => {
    const { runId } = await dispatch();
    await h.service.drain();
    const { frames } = await collectUntilClose(`/ws/runs/${runId}?desdeSeq=2`);
    expect(events(frames).map((e) => e.seq)).toEqual([3, 4]);
  });

  it('conectarse A MITAD de un run: histórico + vivo, contiguo, sin huecos ni duplicados', async () => {
    const midway = createGate();
    const finish = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      yield { tipo: 'texto', texto: 'antes', parcial: false };
      midway.open(); // aviso al test: ya hay histórico
      await finish.wait;
      for (let i = 0; i < 20; i++) yield { tipo: 'texto', texto: `vivo ${i}`, parcial: false };
      yield { tipo: 'fin', ok: true };
    };
    const { runId } = await dispatch();
    await midway.wait;

    const pending = collectUntilClose(`/ws/runs/${runId}`);
    await new Promise((resolve) => setTimeout(resolve, 50)); // el socket ya está suscripto y con el histórico
    finish.open();

    const { frames, code } = await pending;
    const seqs = events(frames).map((e) => e.seq);
    expect(seqs).toEqual(Array.from({ length: 23 }, (_, i) => i + 1)); // 2 previos + 20 vivos + fin, estrictamente contiguos
    expect(new Set(seqs).size).toBe(seqs.length); // sin duplicados
    expect(frames.at(-1)).toMatchObject({ type: 'run', run: { estado: 'ok' } });
    expect(code).toBe(1000);
  });

  it('varios suscriptores reciben el mismo stream', async () => {
    const finish = createGate();
    const started = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      started.open();
      await finish.wait;
      yield { tipo: 'texto', texto: 'x', parcial: false };
      yield { tipo: 'fin', ok: true };
    };
    const { runId } = await dispatch();
    await started.wait;
    const a = collectUntilClose(`/ws/runs/${runId}`);
    const b = collectUntilClose(`/ws/runs/${runId}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
    finish.open();
    const [ra, rb] = await Promise.all([a, b]);
    expect(events(ra.frames).map((e) => e.seq)).toEqual(events(rb.frames).map((e) => e.seq));
    expect(events(ra.frames)).toHaveLength(3);
  });

  it('se desuscribe del bus al cerrar el socket (sin fugas)', async () => {
    const finish = createGate();
    const started = createGate();
    h.adapter.script = async function* () {
      yield { tipo: 'inicio', sessionRef: SESSION_ID, modelo: 'fake' };
      started.open();
      await finish.wait;
      yield { tipo: 'fin', ok: true };
    };
    const { runId } = await dispatch();
    await started.wait;

    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/runs/${runId}`);
    await new Promise<void>((resolve) => socket.once('open', () => resolve()));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.bus.subscriberCount(runId)).toBe(1);

    socket.close();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(h.bus.subscriberCount(runId)).toBe(0);
    finish.open();
  });

  it('un run inexistente cierra con 4404', async () => {
    const { code } = await collectUntilClose('/ws/runs/no-existe');
    expect(code).toBe(4404);
  });

  it('rechaza el handshake con un Origin ajeno (CSRF por WebSocket)', async () => {
    const { runId } = await dispatch();
    await h.service.drain();
    const statusCode = await new Promise<number>((resolve) => {
      const socket = new WebSocket(`ws://127.0.0.1:${port}/ws/runs/${runId}`, { headers: { Origin: 'https://evil.com' } });
      socket.on('unexpected-response', (_req, res) => resolve(res.statusCode ?? 0));
      socket.on('open', () => resolve(101));
      socket.on('error', () => undefined);
    });
    expect(statusCode).toBe(403);
  });
});
