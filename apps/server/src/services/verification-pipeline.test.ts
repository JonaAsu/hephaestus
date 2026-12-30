import { existsSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { templatesFrom, verificationStep, type NewStep, type RunEvent, type Task } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { FakeAdapter, createHarness, type Harness, type Script } from '../test/harness';
import { CORRECCION_HEADING } from './prompt';

let h: Harness;
afterEach(() => h?.close());

type RepoFixture = ReturnType<typeof makeRepo>;

/** Un proyecto con un componente cuyo comando de verificación pasa solo si existe `listo.txt`. */
async function setup(options: { comando?: string | null; vueltas?: number } = {}): Promise<RepoFixture> {
  const repo = makeRepo({ 'a.txt': 'uno\n' });
  h = await createHarness({ cwd: repo.dir, artifactsDir: await mkdtemp(join(tmpdir(), 'aisd-verif-pipe-')), processEnv: { PATH: process.env['PATH'] ?? '/usr/bin:/bin' } });
  await h.uow.repos.roleTemplates.insertMissing(templatesFrom({ implementar: 'Tarea: {{titulo}}\n\n{{descripcion}}', revisar: 'Revisá: {{titulo}}\n\n{{handoff}}' }));
  const [component] = await h.uow.repos.components.listByProject(h.projectId);
  const comando = options.comando === undefined ? 'test -f listo.txt || { echo "FAIL falta listo.txt"; exit 1; }' : options.comando;
  if (comando !== null) await h.uow.repos.components.update(component!.id, { verificacion: comando });
  if (options.vueltas !== undefined) await h.settings.update({ verificacionVueltas: options.vueltas });
  return repo;
}

const agente = (rol = 'implementar', extra: Partial<NewStep> = {}): NewStep => ({ agentId: 'fake', rol, modelo: 'fake', ...extra });

async function enqueue(titulo: string, pasos: NewStep[]): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: `desc ${titulo}`, pasos });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  h.db.clock.advance(10);
  return task;
}

const run = (resumen: string, edit?: () => void, sessionRef = 's-uno'): Script =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef, modelo: 'fake' };
    edit?.();
    yield { tipo: 'fin', ok: true, resumen };
  };

async function advance(): Promise<void> {
  await h.worker.tick();
  await h.runtime.executor.drain();
}

const taskOf = async (t: Task) => (await h.uow.repos.tasks.get(t.id))!;
const stepsOf = async (t: Task) => h.uow.repos.steps.listByTask(t.id);
const estados = async (t: Task) => (await stepsOf(t)).map((s) => s.estado);
const runsOf = async (t: Task) => (await h.uow.repos.runs.listByTask(t.id)).map((r) => [r.agentId, r.estado]);

describe('paso de verificación en un pipeline', () => {
  it('si el comando pasa, la tarea termina hecha y el run de verificación no deja sesión ni costo', async () => {
    const repo = await setup();
    h.adapter.script = run('listo', () => repo.write('listo.txt', 'ok\n'));
    const task = await enqueue('Amasar', [agente(), verificationStep()]);

    await advance();
    expect((await taskOf(task)).estado).toBe('encolada');
    await advance();

    expect((await taskOf(task)).estado).toBe('hecha');
    expect(await estados(task)).toEqual(['ok', 'ok']);
    expect(await runsOf(task)).toEqual([['fake', 'ok'], ['verificacion', 'ok']]);
    const verificacion = (await h.uow.repos.runs.listByTask(task.id))[1]!;
    expect(verificacion).toMatchObject({ sessionRef: null, costoUsd: null, facturacion: null, modelo: '-' });
    expect(verificacion.prompt).toContain('test -f listo.txt');
    expect(verificacion.resumen).toContain('Verificación correcta');
    // Una verificación no es una sesión del proyecto.
    expect((await h.uow.repos.bindings.listByProject(h.projectId)).map((b) => b.agentId)).toEqual(['fake']);
    expect(h.adapter.requests).toHaveLength(1);
  });

  it('si falla, le devuelve la salida al agente (en su misma sesión), que corrige; después vuelve a verificar', async () => {
    const repo = await setup();
    h.adapter.sessions = [{ sessionRef: 's-uno', cwd: repo.dir, ultimaActividad: 1 }];
    h.adapter.script = run('hice el cambio pero olvidé el archivo');
    const task = await enqueue('Amasar', [agente(), verificationStep()]);

    await advance(); // el agente
    await advance(); // la verificación falla
    expect((await taskOf(task)).estado).toBe('encolada');
    let steps = await stepsOf(task);
    expect(steps.map((s) => s.estado)).toEqual(['pendiente', 'pendiente']);
    expect(steps[0]!.correccion).toContain('FAIL falta listo.txt');
    expect(steps[1]!.vueltas).toBe(1);

    h.adapter.script = run('ahora sí', () => repo.write('listo.txt', 'ok\n'));
    await advance(); // el agente corrige
    const correccion = h.adapter.requests[1]!;
    expect(correccion.prompt).toContain(`${CORRECCION_HEADING} de «Amasar»`);
    expect(correccion.prompt).toContain('código de salida 1');
    expect(correccion.prompt).toContain('FAIL falta listo.txt');
    expect(correccion.prompt).toContain('desc Amasar'); // la tarea original va como contexto
    expect(correccion.sessionRef).toBe('s-uno');
    expect((await stepsOf(task))[0]!.correccion).toBeNull(); // ya la aplicó: no se manda de nuevo

    await advance(); // la verificación pasa
    expect((await taskOf(task)).estado).toBe('hecha');
    steps = await stepsOf(task);
    expect(steps.map((s) => s.estado)).toEqual(['ok', 'ok']);
    expect(await runsOf(task)).toEqual([['fake', 'ok'], ['verificacion', 'fallo'], ['fake', 'ok'], ['verificacion', 'ok']]);
  });

  it('sin vueltas disponibles la tarea queda en Revisión (no Fallida) y lo que seguía no se ejecuta', async () => {
    await setup({ vueltas: 1 });
    h.adapter.script = run('no lo arreglo');
    const task = await enqueue('Amasar', [agente(), verificationStep(), agente('revisar')]);

    await advance(); // agente
    await advance(); // verificación falla → vuelta 1
    await advance(); // agente otra vez
    await advance(); // verificación falla → sin vueltas
    expect((await taskOf(task)).estado).toBe('revision');
    expect(await estados(task)).toEqual(['ok', 'fallo', 'saltado']);
    expect(h.adapter.requests).toHaveLength(2);
    const ultimo = (await h.uow.repos.runs.listByTask(task.id)).at(-1)!;
    expect(ultimo.error).toContain('La verificación de «api» falló');
  });

  it('con 0 vueltas una verificación fallida va directo a Revisión', async () => {
    await setup({ vueltas: 0 });
    const task = await enqueue('Amasar', [agente(), verificationStep()]);
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    expect(h.adapter.requests).toHaveLength(1);
  });

  it('reanudar desde Revisión da vueltas nuevas', async () => {
    const repo = await setup({ vueltas: 1 });
    h.adapter.script = run('sin arreglo');
    const task = await enqueue('Amasar', [agente(), verificationStep()]);
    for (let i = 0; i < 4; i += 1) await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    expect((await stepsOf(task))[1]!.vueltas).toBe(1);

    await h.taskService.transition(task.id, 'encolada');
    expect((await stepsOf(task))[1]!.vueltas).toBe(0);
    repo.write('listo.txt', 'ok\n'); // lo arregló la persona
    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('el paso que sigue a una verificación recibe lo que hizo el AGENTE anterior, no la verificación', async () => {
    const repo = await setup();
    h.adapter.script = run('Agregué listo.txt', () => repo.write('listo.txt', 'ok\n'));
    const task = await enqueue('Amasar', [agente(), verificationStep(), agente('revisar')]);
    await advance();
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
    const prompt = h.adapter.requests[1]!.prompt;
    expect(prompt).toContain('Resultado del paso 1 de 3 (implementar, fake)');
    expect(prompt).toContain('Agregué listo.txt');
    expect(prompt).toContain('verificación automática');
    expect(prompt).toContain('listo.txt');
  });

  it('una verificación sin agente antes no tiene a quién devolverle el trabajo: Revisión', async () => {
    await setup();
    const task = await enqueue('Solo verificar', [verificationStep()]);
    await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    expect(h.adapter.requests).toHaveLength(0);
  });

  it('no se puede encolar si ningún componente tiene comando de verificación', async () => {
    await setup({ comando: null });
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: '', pasos: [agente(), verificationStep()] });
    await h.taskService.transition(task.id, 'lista');
    await expect(h.taskService.transition(task.id, 'encolada')).rejects.toThrow(/comando de verificación/);
  });

  it('un paso de verificación se guarda siempre con sus valores fijos, mande lo que mande el cliente', async () => {
    await setup();
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: '', pasos: [agente(), { tipo: 'verificacion', agentId: 'fake', rol: 'implementar', modelo: 'x', permisos: 'automatico' }] });
    expect((await stepsOf(task))[1]).toMatchObject({ tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-', permisos: null });
  });

  it('«pedir cambios» con una verificación al final se le pide al último agente', async () => {
    const repo = await setup();
    h.adapter.script = run('listo', () => repo.write('listo.txt', 'ok\n'));
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: '', revisarCambios: true, pasos: [agente('implementar', { esfuerzo: 'high' }), verificationStep()] });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('revision');

    await h.taskService.requestChanges(task.id, 'Que el archivo diga «listo».');
    const steps = await stepsOf(task);
    expect(steps).toHaveLength(3);
    expect(steps[2]).toMatchObject({ tipo: 'agente', agentId: 'fake', esfuerzo: 'high', instrucciones: 'Que el archivo diga «listo».' });
  });

  it('cancelar una verificación en curso deja la tarea en Revisión, sin devolverla al agente', async () => {
    await setup({ comando: 'sleep 30' });
    const task = await enqueue('Amasar', [agente(), verificationStep()]);
    await advance();
    await h.worker.tick();
    const activo = h.runtime.active.list()[0]!;
    await h.runtime.executor.cancel(activo.runId, 'la persona lo canceló');
    await h.runtime.executor.drain();
    expect((await taskOf(task)).estado).toBe('revision');
    expect(await estados(task)).toEqual(['ok', 'cancelado']);
    expect(existsSync(h.cwd)).toBe(true);
  });
});

describe('paso de revisión con veredicto', () => {
  const revisor = (extra: Partial<NewStep> = {}): NewStep => ({ tipo: 'revision', agentId: 'fake2', rol: 'revisar', modelo: 'fake', permisos: 'planificar', ...extra });

  async function setupReview(vueltas?: number) {
    const repo = await setup({ comando: null });
    const second = new FakeAdapter('fake2');
    h.adapters.set('fake2', { adapter: second, config: { ...h.adapters.get('fake')!.config, id: 'fake2' } });
    if (vueltas !== undefined) await h.settings.update({ revisionVueltas: vueltas });
    return { repo, second };
  }
  const veredicto = (texto: string, bloque: string): Script => run(`${texto}\n\n\`\`\`veredicto\n${bloque}\n\`\`\``, undefined, 's-revisor');

  it('al revisor se le pide el veredicto; si aprueba, el pipeline sigue como siempre', async () => {
    const { repo, second } = await setupReview();
    h.adapter.script = run('Agregué la validación', () => repo.write('a.txt', 'uno\ndos\n'));
    second.script = veredicto('Está bien.', 'aprobado');
    const task = await enqueue('Amasar', [agente(), revisor()]);
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
    expect(second.requests[0]!.prompt).toContain('## Veredicto');
    expect(second.requests[0]!.permisos).toBe('planificar');
    expect(h.adapter.requests[0]!.prompt).not.toContain('## Veredicto'); // solo el revisor
  });

  it('si pide cambios, el agente anterior los recibe y corrige; después se revisa de nuevo', async () => {
    const { repo, second } = await setupReview();
    h.adapter.sessions = [{ sessionRef: 's-uno', cwd: repo.dir, ultimaActividad: 1 }];
    h.adapter.script = run('Agregué la validación', () => repo.write('a.txt', 'uno\ndos\n'));
    second.script = veredicto('Hay un problema.', 'cambios\n- a.txt: falta la línea tres.');
    const task = await enqueue('Amasar', [agente(), revisor(), agente('implementar')]);

    await advance(); // implementa
    await advance(); // el revisor pide cambios
    expect((await taskOf(task)).estado).toBe('encolada');
    let steps = await stepsOf(task);
    expect(steps.map((s) => s.estado)).toEqual(['pendiente', 'pendiente', 'pendiente']);
    expect(steps[0]!.correccion).toContain('El revisor (paso 2, fake2)');
    expect(steps[0]!.correccion).toContain('- a.txt: falta la línea tres.');
    expect(steps[1]!.vueltas).toBe(1);
    // El run del revisor terminó bien: pedir cambios no es un fallo.
    expect((await runsOf(task)).at(-1)).toEqual(['fake2', 'ok']);

    h.adapter.script = run('Agregué la línea tres', () => repo.write('a.txt', 'uno\ndos\ntres\n'));
    second.script = veredicto('Ahora sí.', 'aprobado');
    await advance(); // corrige
    const correccion = h.adapter.requests[1]!;
    expect(correccion.prompt).toContain(`${CORRECCION_HEADING} de «Amasar»`);
    expect(correccion.prompt).toContain('- a.txt: falta la línea tres.');
    expect(correccion.prompt).not.toContain('comando de verificación');
    expect(correccion.sessionRef).toBe('s-uno');

    await advance(); // el revisor vuelve a mirar, con lo último que hizo el agente
    expect(second.requests[1]!.prompt).toContain('Agregué la línea tres');
    expect((await taskOf(task)).estado).toBe('encolada'); // queda el tercer paso
    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
    steps = await stepsOf(task);
    expect(steps.map((s) => s.estado)).toEqual(['ok', 'ok', 'ok']);
  });

  it('agotadas las vueltas, un «cambios» deja la tarea en Revisión para que decida una persona', async () => {
    const { second } = await setupReview(1);
    second.script = veredicto('Sigue mal.', 'cambios\n- a.txt: mal.');
    const task = await enqueue('Amasar', [agente(), revisor(), agente('implementar')]);
    for (let i = 0; i < 4; i += 1) await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    expect(await estados(task)).toEqual(['ok', 'ok', 'saltado']);
    expect(h.adapter.requests).toHaveLength(2);
    expect(second.requests).toHaveLength(2);
  });

  it('sin un veredicto legible el paso cuenta como uno común y el pipeline sigue', async () => {
    const { second } = await setupReview();
    second.script = run('Me parece que habría que cambiar algo, pero no escribí el bloque.', undefined, 's-revisor');
    const task = await enqueue('Amasar', [agente(), revisor()]);
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('hecha');
  });

  it('«pedir cambios» desde Revisión va al agente que hizo el trabajo, no al revisor', async () => {
    const { repo, second } = await setupReview();
    h.adapter.script = run('listo', () => repo.write('a.txt', 'uno\ndos\n'));
    second.script = veredicto('Bien.', 'aprobado');
    const task = await h.taskService.create({ projectId: h.projectId, titulo: 'Amasar', descripcion: '', revisarCambios: true, pasos: [agente('implementar', { permisos: 'edicion' }), revisor()] });
    await h.taskService.transition(task.id, 'lista');
    await h.taskService.transition(task.id, 'encolada');
    await advance();
    await advance();
    expect((await taskOf(task)).estado).toBe('revision');
    await h.taskService.requestChanges(task.id, 'Sumá la línea tres.');
    expect((await stepsOf(task))[2]).toMatchObject({ tipo: 'agente', agentId: 'fake', permisos: 'edicion', instrucciones: 'Sumá la línea tres.' });
  });
});
