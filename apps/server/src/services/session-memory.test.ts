import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { silentLogger, type Run, type TranscriptMessage } from '@aisd/core';
import { createHarness, SESSION_ID, waitFor, type Harness } from '../test/harness';
import { ValidationError } from './errors';
import { boundMaterial, renderBitacora, SessionMemoryService, sourcesOf, type Summarizer } from './session-memory';

let h: Harness;
let summarizer: { complete: ReturnType<typeof vi.fn> } & Summarizer;
let memory: SessionMemoryService;

const persona = (texto: string): TranscriptMessage => ({ rol: 'persona', texto });
const agente = (texto: string): TranscriptMessage => ({ rol: 'agente', texto });
const ambas = { runs: true, terminal: true };

beforeEach(async () => {
  h = await createHarness({ secrets: () => ['sk-secreta-123'] });
  summarizer = { complete: vi.fn().mockResolvedValue('## Decisiones\n\n- usar JWT') } as typeof summarizer;
  memory = new SessionMemoryService({ uow: h.uow, agents: h.adapters, settings: h.settings, logger: silentLogger, summarizer, secrets: () => ['sk-secreta-123'] });
  h.adapter.sessions = [{ sessionRef: 'ses-1', cwd: h.cwd, titulo: 'Login', ultimaActividad: 1_000 }];
});
afterEach(() => h.close());

describe('renderBitacora / boundMaterial', () => {
  it('lista los runs y los pedidos de la persona (los últimos 150), en una línea cada uno', () => {
    const run = { taskId: 't1', startedAt: new Date(2026, 9, 30, 9, 5).getTime(), estado: 'ok', costoUsd: 0.2234, resumen: 'Listo:\n\nera el token', error: null } as Run;
    const pedidos = Array.from({ length: 160 }, (_, i) => persona(`pedido ${i}`));
    const text = renderBitacora({ runs: [run], titulos: new Map([['t1', 'Arreglar login']]), transcript: [...pedidos, agente('no va')] });

    expect(text).toContain('- 2026-10-30 09:05 · «Arreglar login» · ok · US$ 0.22 — Listo: era el token');
    expect(text).toContain('_(los últimos 150 de 160)_');
    expect(text).toContain('- pedido 159');
    expect(text).not.toContain('- pedido 9\n');
    expect(text).not.toContain('no va');
  });

  it('un material largo conserva el principio y sobre todo el final', () => {
    const text = `${'a'.repeat(50)}${'b'.repeat(100)}${'c'.repeat(50)}`;
    const bounded = boundMaterial(text, 100);
    expect(bounded.startsWith('a'.repeat(25))).toBe(true);
    expect(bounded.endsWith('c'.repeat(50))).toBe(true);
    expect(bounded).toContain('[… 100 caracteres omitidos …]');
  });

  it('las fuentes automáticas salen del ajuste', () => {
    expect(sourcesOf({ memoriaFuentes: '' })).toEqual({ runs: false, terminal: false });
    expect(sourcesOf({ memoriaFuentes: 'runs' })).toEqual({ runs: true, terminal: false });
    expect(sourcesOf({ memoriaFuentes: 'ambas' })).toEqual({ runs: true, terminal: true });
  });
});

describe('SessionMemoryService.capture', () => {
  it('guarda bitácora y resumen, la asocia al proyecto por la carpeta y tacha secretos', async () => {
    h.adapter.transcripts.set('ses-1', [persona('Arreglá el login, la clave es sk-secreta-123'), agente('Listo.')]);
    const { memoria, aviso } = await memory.capture('fake', 'ses-1', ambas);

    expect(aviso).toBeUndefined();
    expect(memoria).toMatchObject({ projectId: h.projectId, titulo: 'Login', cwd: h.cwd, resumen: '## Decisiones\n\n- usar JWT', mensajesLeidos: 2, cubreHasta: 1_000 });
    expect(memoria.bitacora).toContain('- Arreglá el login, la clave es [REDACTED]');
    const [instructions, text] = summarizer.complete.mock.calls[0]!;
    expect(instructions).toContain('## Pendientes');
    expect(text).toContain('(ninguna: es el primer guardado)');
    expect(text).toContain('Persona: Arreglá el login');
    expect(text).not.toContain('sk-secreta-123');
  });

  it('el siguiente guardado le pasa al modelo solo lo nuevo, con la memoria anterior', async () => {
    h.adapter.transcripts.set('ses-1', [persona('primero'), agente('ok')]);
    await memory.capture('fake', 'ses-1', ambas);
    h.adapter.transcripts.set('ses-1', [persona('primero'), agente('ok'), persona('segundo')]);
    summarizer.complete.mockResolvedValueOnce('## Pendientes\n\n- nada');
    const { memoria } = await memory.capture('fake', 'ses-1', ambas);

    const text = summarizer.complete.mock.calls[1]![1] as string;
    expect(text).toContain('- usar JWT'); // la anterior
    expect(text).toContain('Persona: segundo');
    expect(text).not.toContain('Persona: primero');
    expect(memoria).toMatchObject({ resumen: '## Pendientes\n\n- nada', mensajesLeidos: 3 });
  });

  it('si el resumen falla, guarda la bitácora, conserva el resumen anterior y avisa', async () => {
    h.adapter.transcripts.set('ses-1', [persona('primero')]);
    await memory.capture('fake', 'ses-1', ambas);
    h.adapter.transcripts.set('ses-1', [persona('primero'), persona('segundo')]);
    summarizer.complete.mockRejectedValueOnce(new Error('LM Studio no responde'));
    const { memoria, aviso } = await memory.capture('fake', 'ses-1', ambas);

    expect(memoria.resumen).toBe('## Decisiones\n\n- usar JWT');
    expect(memoria.bitacora).toContain('- segundo');
    expect(aviso).toContain('LM Studio no responde');
  });

  it('con el resumen apagado no llama al modelo', async () => {
    await h.settings.update({ memoriaResumen: false });
    h.adapter.transcripts.set('ses-1', [persona('hola')]);
    const { memoria } = await memory.capture('fake', 'ses-1', ambas);
    expect(memoria.resumen).toBeNull();
    expect(summarizer.complete).not.toHaveBeenCalled();
  });

  it('sin nada que guardar da un error claro; una sesión ya borrada devuelve la memoria que tenía', async () => {
    await expect(memory.capture('fake', 'ses-1', ambas)).rejects.toBeInstanceOf(ValidationError);
    await expect(memory.capture('fake', 'no-existe', ambas)).rejects.toThrow('ya no existe');

    h.adapter.transcripts.set('ses-1', [persona('hola')]);
    const { memoria } = await memory.capture('fake', 'ses-1', ambas);
    h.adapter.sessions = [];
    expect((await memory.capture('fake', 'ses-1', ambas)).memoria).toEqual(memoria);
  });

  it('una sesión de grupo con componentes de varios proyectos queda sin proyecto, salvo que esté vinculada', async () => {
    const domain = (await h.uow.repos.domains.list())[0]!;
    const otro = await h.uow.repos.projects.create({ domainId: domain.id, nombre: 'otro' });
    await h.uow.repos.components.create({ projectId: otro.id, nombre: 'web', tipo: 'front', cwd: '/tmp/grupo/web' });
    await h.uow.repos.components.create({ projectId: h.projectId, nombre: 'cli', tipo: 'api', cwd: '/tmp/grupo/cli' });
    h.adapter.sessions = [{ sessionRef: 'grupo', cwd: '/tmp/grupo', ultimaActividad: 1 }];
    h.adapter.transcripts.set('grupo', [persona('hola')]);

    expect((await memory.capture('fake', 'grupo', ambas)).memoria.projectId).toBeNull();
    await h.uow.repos.bindings.bind({ agentId: 'fake', projectId: otro.id, sessionRef: 'grupo', cwd: '/tmp/grupo' });
    expect((await memory.capture('fake', 'grupo', ambas)).memoria.projectId).toBe(otro.id);
  });

  it('escribe la nota en sesiones/ del vault y conserva lo que la persona agregó debajo', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'aisd-vault-'));
    mkdirSync(join(vault, '.obsidian'));
    await h.settings.update({ obsidianVault: vault });
    h.adapter.transcripts.set('ses-1', [persona('Arreglá el `login`')]);
    await memory.capture('fake', 'ses-1', ambas);

    const path = join(vault, 'tablero', 'sesiones', 'sesion-ses-1.md');
    const text = readFileSync(path, 'utf8');
    expect(text).toMatch(/^---\nfecha: \d{4}-\d{2}-\d{2}\ntipo: sesion\n/);
    expect(text).toContain('aisd_sesion: ses-1');
    expect(text).toContain('proyecto: "[[proyecto-proyecto]]"');
    expect(text).toContain('- usar JWT');
    expect(text).toContain('Arreglá el \\`login\\`'); // inerte

    writeFileSync(path, `${text}\nMis notas`);
    h.adapter.transcripts.set('ses-1', [persona('Arreglá el `login`'), persona('otra cosa')]);
    await memory.capture('fake', 'ses-1', ambas);
    expect(readFileSync(path, 'utf8')).toContain('- otra cosa');
    expect(readFileSync(path, 'utf8').endsWith('Mis notas')).toBe(true);

    await h.settings.update({ memoriaVault: false });
    writeFileSync(path, 'reemplazada');
    await memory.capture('fake', 'ses-1', ambas);
    expect(readFileSync(path, 'utf8')).toBe('reemplazada');
  });
});

describe('SessionMemoryService.sweep / contextFor', () => {
  it('el barrido solo corre con las sesiones de terminal activadas y guarda las de un proyecto que cambiaron', async () => {
    h.adapter.sessions.push({ sessionRef: 'ajena', cwd: '/otra/carpeta', ultimaActividad: 1_000 });
    h.adapter.transcripts.set('ses-1', [persona('hola')]);
    h.adapter.transcripts.set('ajena', [persona('hola')]);

    expect(await memory.sweep()).toBe(0); // memoria apagada
    await h.settings.update({ memoriaFuentes: 'terminal' });
    expect(await memory.sweep()).toBe(1);
    expect(await memory.get('fake', 'ajena')).toBeNull();
    expect(await memory.sweep()).toBe(0); // sin cambios desde el guardado

    h.adapter.sessions[0]!.ultimaActividad = h.db.clock.now() + 1_000;
    expect(await memory.sweep()).toBe(1);
  });

  it('contextFor junta los resúmenes de las últimas sesiones del proyecto', async () => {
    expect(await memory.contextFor(h.projectId)).toBeNull();
    h.adapter.transcripts.set('ses-1', [persona('hola')]);
    await memory.capture('fake', 'ses-1', ambas);
    const text = await memory.contextFor(h.projectId);
    expect(text).toMatch(/^### Login \(\d{4}-\d{2}-\d{2} \d{2}:\d{2}\)\n\n## Decisiones/);
  });
});

describe('memoria en el runtime', () => {
  const paso = { agentId: 'fake', rol: 'implementar', modelo: 'fake' };
  async function run(titulo: string, step: Record<string, unknown> = {}) {
    const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: titulo, paso: { ...paso, ...step } });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await h.worker.tick();
    await waitFor(async () => (await h.uow.repos.tasks.get(task.id))?.estado === 'hecha');
    await h.runtime.executor.drain();
  }

  beforeEach(async () => {
    h.adapter.sessions = [{ sessionRef: SESSION_ID, cwd: h.cwd, titulo: 'Sesión del run', ultimaActividad: 1 }];
    // Sin modelo: el mejorador de prompts del runtime necesitaría un servidor local.
    await h.settings.update({ memoriaResumen: false });
  });

  it('con «runs del dashboard», al terminar un run se guarda la memoria de su sesión; apagada, no', async () => {
    await run('Primera');
    expect(await h.sessionMemory.get('fake', SESSION_ID)).toBeNull();

    await h.settings.update({ memoriaFuentes: 'runs' });
    await run('Segunda');
    await waitFor(async () => (await h.sessionMemory.get('fake', SESSION_ID)) !== null, 3_000, 'la memoria del run');
    const memoria = await h.sessionMemory.get('fake', SESSION_ID);
    expect(memoria?.bitacora).toContain('«Primera» · ok');
    expect(memoria?.bitacora).toContain('«Segunda» · ok · US$ 0.25 — terminado');
  });

  it('con «dársela a las sesiones nuevas», el prompt de una sesión nueva la incluye y el de una que continúa no', async () => {
    await h.sessionMemory.capture('fake', SESSION_ID, ambas).catch(() => undefined); // sin runs ni conversación: nada
    h.adapter.transcripts.set(SESSION_ID, [persona('decidimos usar JWT')]);
    await h.sessionMemory.capture('fake', SESSION_ID, ambas);
    await h.settings.update({ memoriaContexto: true });

    await run('Nueva');
    expect(h.adapter.requests.at(-1)?.prompt).toContain('## Memoria de sesiones anteriores del proyecto');
    expect(h.adapter.requests.at(-1)?.prompt).toContain('decidimos usar JWT');

    await run('Continúa', { sessionRef: SESSION_ID });
    expect(h.adapter.requests.at(-1)?.prompt).not.toContain('Memoria de sesiones anteriores');
  });

  it('eliminar una sesión con la memoria encendida la guarda antes', async () => {
    h.adapter.transcripts.set(SESSION_ID, [persona('lo que no quiero perder')]);
    await h.settings.update({ memoriaFuentes: 'terminal' });
    await h.sessionService.remove({ agentId: 'fake', sessionRef: SESSION_ID });

    expect(h.adapter.sessions).toEqual([]);
    expect((await h.sessionMemory.get('fake', SESSION_ID))?.bitacora).toContain('lo que no quiero perder');
  });
});
