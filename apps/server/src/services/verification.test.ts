import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunEvent, RunHandle } from '@aisd/core';
import { describeVerification, runVerification } from './verification';

const ENV = { PATH: process.env['PATH'] ?? '/usr/bin:/bin' };
const dir = (): string => mkdtempSync(join(tmpdir(), 'aisd-verif-'));

async function collect(handle: RunHandle): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  for await (const event of handle.events) events.push(event);
  return events;
}
const finOf = (events: RunEvent[]) => events.find((e): e is Extract<RunEvent, { tipo: 'fin' }> => e.tipo === 'fin')!;
const textOf = (events: RunEvent[]): string => events.flatMap((e) => (e.tipo === 'texto' ? [e.texto] : [])).join('\n');

describe('runVerification', () => {
  it('todos los comandos pasan: un solo fin ok con el detalle, y la salida va a la consola', async () => {
    const cwd = dir();
    const events = await collect(runVerification({ commands: [{ componente: 'horno', cwd, comando: 'echo masa lista' }, { componente: 'despensa', cwd, comando: 'true' }], timeoutMs: 10_000 }, ENV));
    const fin = finOf(events);
    expect(events.filter((e) => e.tipo === 'fin')).toHaveLength(1);
    expect(fin.ok).toBe(true);
    expect(fin.resumen).toContain('horno: `echo masa lista`');
    expect(fin.resumen).toContain('despensa: `true`');
    expect(textOf(events)).toContain('masa lista');
    expect(events.filter((e) => e.tipo === 'herramienta').map((e) => e.detalle)).toEqual(['echo masa lista', 'true']);
    expect(events.filter((e) => e.tipo === 'herramienta_fin').every((e) => e.ok)).toBe(true);
  });

  it('se detiene en el primero que falla y el fin lleva el código y la salida para el agente', async () => {
    const cwd = dir();
    const marca = join(cwd, 'no-deberia-existir');
    const events = await collect(
      runVerification({ commands: [{ componente: 'horno', cwd, comando: 'echo "FAIL quemado" >&2; exit 3' }, { componente: 'despensa', cwd, comando: `touch ${marca}` }], timeoutMs: 10_000 }, ENV),
    );
    const fin = finOf(events);
    expect(fin).toMatchObject({ ok: false, exitCode: 3 });
    expect(fin.error).toContain('«horno»');
    expect(fin.resumen).toContain('código de salida 3');
    expect(fin.resumen).toContain('FAIL quemado'); // stderr también cuenta
    expect(events.filter((e) => e.tipo === 'herramienta')).toHaveLength(1); // el segundo no corrió
  });

  it('corre en la carpeta del componente y sin heredar el entorno del servidor', async () => {
    const cwd = dir();
    writeFileSync(join(cwd, 'receta.txt'), 'harina\n');
    process.env['AISD_SECRETO_DE_PRUEBA'] = 'no-debe-verse';
    try {
      const events = await collect(runVerification({ commands: [{ componente: 'horno', cwd, comando: 'cat receta.txt; echo "[${AISD_SECRETO_DE_PRUEBA:-vacio}]"' }], timeoutMs: 10_000 }, ENV));
      expect(finOf(events).ok).toBe(true);
      expect(textOf(events)).toContain('harina');
      expect(textOf(events)).toContain('[vacio]');
    } finally {
      delete process.env['AISD_SECRETO_DE_PRUEBA'];
    }
  });

  it('una carpeta que no existe no es una falla del código: no lleva código de salida', async () => {
    const fin = finOf(await collect(runVerification({ commands: [{ componente: 'horno', cwd: '/no/existe/aisd', comando: 'true' }], timeoutMs: 10_000 }, ENV)));
    expect(fin.ok).toBe(false);
    expect(fin.exitCode).toBeUndefined();
    expect(fin.error).toContain('no existe');
  });

  it('un comando que excede el tiempo se corta con «tiempo excedido»', async () => {
    const fin = finOf(await collect(runVerification({ commands: [{ componente: 'horno', cwd: dir(), comando: 'sleep 30' }], timeoutMs: 150, cancelGraceMs: 100 }, ENV)));
    expect(fin).toMatchObject({ ok: false, error: 'tiempo excedido' });
    expect(fin.exitCode).toBeUndefined();
  });

  it('cancelar mata el comando (y a sus hijos) y termina con un fin cancelado', async () => {
    const handle = runVerification({ commands: [{ componente: 'horno', cwd: dir(), comando: 'sleep 30 & wait' }], timeoutMs: 60_000, cancelGraceMs: 100 }, ENV);
    const started = Date.now();
    const pending = collect(handle);
    await new Promise((resolve) => setTimeout(resolve, 150));
    await handle.cancel('la persona lo canceló');
    const fin = finOf(await pending);
    expect(fin).toMatchObject({ ok: false, error: 'cancelado: la persona lo canceló' });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it('no informa sesión (y no deja un rechazo sin atender)', async () => {
    const handle = runVerification({ commands: [{ componente: 'horno', cwd: dir(), comando: 'true' }], timeoutMs: 10_000 }, ENV);
    await expect(handle.sessionRef).rejects.toThrow(/sin informar una sesión/);
    await collect(handle);
  });

  it('quita los colores de la salida', async () => {
    const events = await collect(runVerification({ commands: [{ componente: 'horno', cwd: dir(), comando: "printf '\\033[31mrojo\\033[0m\\n'" }], timeoutMs: 10_000 }, ENV));
    expect(textOf(events)).toContain('rojo');
    expect(textOf(events)).not.toContain('\u001b');
  });

  it('describe qué se ejecutó, para el historial', () => {
    expect(describeVerification([{ componente: 'horno', cwd: '/x/horno', comando: 'pnpm test' }])).toContain('- horno (/x/horno): pnpm test');
  });
});
