import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunEvent, Task } from '@aisd/core';
import { makeRepo } from '../test/git-repo';
import { createHarness, type Harness, type Script } from '../test/harness';
import { ConflictError, ValidationError } from './errors';
import { parseAuthor, renderPattern, slug, type TaskCommitService } from './task-commit';

let h: Harness;
let service: TaskCommitService;
afterEach(() => h?.close());

async function setup(settings: Record<string, unknown> = { gitCommit: 'manual' }) {
  const repo = makeRepo({ 'a.txt': 'uno\n', 'b.txt': 'bee\n', 'viejo.txt': 'chau\n' });
  repo.git('config', 'user.name', 'Persona');
  repo.git('config', 'user.email', 'persona@example.com');
  h = await createHarness({ cwd: repo.dir, artifactsDir: await mkdtemp(join(tmpdir(), 'aisd-commit-')) });
  await h.settings.update(settings);
  service = h.runtime.taskCommits;
  return repo;
}

const okRun = (edit: () => void | Promise<void>, resumen = 'Subí la temperatura.'): Script =>
  async function* (): AsyncGenerator<RunEvent> {
    yield { tipo: 'inicio', sessionRef: 's-1', modelo: 'fake' };
    await edit();
    yield { tipo: 'fin', ok: true, resumen };
  };

async function runTask(titulo = 'Subir la temperatura'): Promise<Task> {
  const task = await h.taskService.create({ projectId: h.projectId, titulo, descripcion: 'Cambiá a.txt', paso: { agentId: 'fake', rol: 'implementar', modelo: 'fake' }, revisarCambios: true });
  await h.taskService.transition(task.id, 'lista');
  await h.taskService.transition(task.id, 'encolada');
  await h.worker.tick();
  await h.runtime.executor.drain();
  return (await h.uow.repos.tasks.get(task.id))!;
}

describe('patrones', () => {
  it('slug: sin acentos, minúsculas y guiones, acotado y nunca vacío', () => {
    expect(slug('¡Subí la Temperatura del horno!')).toBe('subi-la-temperatura-del-horno');
    expect(slug('una frase bastante larga que no entra en cuarenta caracteres')).toBe('una-frase-bastante-larga-que-no-entra-en');
    expect(slug('¿?')).toBe('tarea');
  });

  it('renderPattern reemplaza las variables conocidas y deja las desconocidas a la vista', () => {
    expect(renderPattern('feature/{proyecto}/{tarea}-{nada}', { proyecto: 'horno', tarea: 'pan' })).toBe('feature/horno/pan-{nada}');
  });

  it('parseAuthor acepta «Nombre <email>»', () => {
    expect(parseAuthor('Ana Pérez <ana@example.com>')).toEqual({ nombre: 'Ana Pérez', email: 'ana@example.com' });
    expect(parseAuthor('sin email')).toBeNull();
  });
});

describe('vista previa', () => {
  it('arma rama, mensaje y autor desde los ajustes, con los archivos que cambió la tarea', async () => {
    const repo = await setup({ gitCommit: 'manual', gitRama: 'feature/{proyecto}/{tarea}', gitAsunto: 'feat: {titulo}', gitCuerpo: 'ambos', gitPie: 'Co-Authored-By: {agente} <bot@example.com>' });
    h.adapter.script = okRun(async () => {
      repo.write('a.txt', 'uno\ndos\n');
      repo.write('nuevo.txt', 'hola\n');
      await rm(join(repo.dir, 'viejo.txt'));
    });
    const task = await runTask();
    const preview = await service.preview(task.id);
    expect(preview.modo).toBe('manual');
    expect(preview.repos).toHaveLength(1);
    expect(preview.repos[0]).toMatchObject({
      raiz: repo.dir,
      rama: 'feature/proyecto/subir-la-temperatura',
      ramaExiste: false,
      ramaDeLaTarea: false,
      autor: 'Persona <persona@example.com>',
      mensaje: 'feat: Subir la temperatura\n\nCambiá a.txt\n\nSubí la temperatura.\n\nCo-Authored-By: fake <bot@example.com>',
    });
    expect(preview.repos[0]!.archivos).toEqual([
      { ruta: 'a.txt', estado: 'M' },
      { ruta: 'nuevo.txt', estado: 'A' },
      { ruta: 'viejo.txt', estado: 'D' },
    ]);
  });

  it('el autor de los ajustes reemplaza la identidad del repo', async () => {
    const repo = await setup({ gitCommit: 'manual', gitAutor: 'Equipo <equipo@example.com>' });
    h.adapter.script = okRun(() => repo.write('a.txt', 'x\n'));
    const task = await runTask();
    expect((await service.preview(task.id)).repos[0]!.autor).toBe('Equipo <equipo@example.com>');
  });
});

describe('commit', () => {
  it('commitea solo los archivos elegidos en la rama, sin tocar la carpeta, y lo registra en la tarea', async () => {
    const repo = await setup();
    h.adapter.script = okRun(() => {
      repo.write('a.txt', 'uno\ndos\n');
      repo.write('nuevo.txt', 'hola\n');
    });
    const task = await runTask();
    repo.write('b.txt', 'de la persona\n'); // trabajo propio, fuera de la tarea
    const status = repo.git('status', '--porcelain');
    const { repos: [r] } = await service.preview(task.id);

    const result = await service.commit(task.id, { repos: [{ raiz: r!.raiz, rama: r!.rama, mensaje: 'Mi mensaje', rutas: ['a.txt'] }] });

    expect(result.commits).toEqual([{ raiz: repo.dir, rama: r!.rama, commit: expect.stringMatching(/^[0-9a-f]{40}$/), archivos: ['a.txt'] }]);
    expect(repo.git('status', '--porcelain')).toBe(status);
    expect(repo.git('ls-tree', '-r', '--name-only', r!.rama).split('\n')).not.toContain('nuevo.txt'); // destildado
    expect(repo.git('show', `${r!.rama}:b.txt`)).toBe('bee\n');
    expect(repo.git('log', '-1', '--format=%an|%s', r!.rama).trim()).toBe('Persona|Mi mensaje');
    expect(result.task.estado).toBe('revision'); // sin «aprobar», sigue en Revisión
    expect((await h.uow.repos.taskCommits.listByTask(task.id)).map((c) => c.commit)).toEqual([result.commits[0]!.commit]);
  });

  it('con «aprobar» la tarea pasa a Hecha; un segundo commit tras pedir cambios se suma en la misma rama', async () => {
    const repo = await setup({ gitCommit: 'al-aprobar' });
    h.adapter.script = okRun(() => repo.write('a.txt', 'v1\n'));
    const task = await runTask();
    const first = (await service.preview(task.id)).repos[0]!;
    await service.commit(task.id, { repos: [{ raiz: first.raiz, rama: first.rama, mensaje: 'v1', rutas: ['a.txt'] }] });

    h.adapter.sessions = [{ sessionRef: 's-1', cwd: repo.dir, ultimaActividad: 1 }];
    await h.taskService.requestChanges(task.id, 'Mejor v2');
    h.adapter.script = okRun(() => repo.write('a.txt', 'v2\n'));
    await h.worker.tick();
    await h.runtime.executor.drain();

    const second = (await service.preview(task.id)).repos[0]!;
    expect(second).toMatchObject({ rama: first.rama, ramaExiste: true, ramaDeLaTarea: true });
    const result = await service.commit(task.id, { repos: [{ raiz: second.raiz, rama: second.rama, mensaje: 'v2', rutas: ['a.txt'] }], aprobar: true });
    expect(result.task.estado).toBe('hecha');
    expect(repo.git('log', '--format=%s', first.rama).trim().split('\n')).toEqual(['v2', 'v1', 'base']);
  });

  it('si no hay diferencias con la rama no crea un commit vacío', async () => {
    const repo = await setup();
    h.adapter.script = okRun(() => repo.write('a.txt', 'v1\n'));
    const task = await runTask();
    const r = (await service.preview(task.id)).repos[0]!;
    await service.commit(task.id, { repos: [{ raiz: r.raiz, rama: r.rama, mensaje: 'v1', rutas: ['a.txt'] }] });
    const again = await service.commit(task.id, { repos: [{ raiz: r.raiz, rama: r.rama, mensaje: 'otra vez', rutas: ['a.txt'] }] });
    expect(again.commits[0]!.commit).toBeNull();
    expect(await h.uow.repos.taskCommits.listByTask(task.id)).toHaveLength(1);
  });

  it('valida antes de commitear: apagado, estado, rama ajena, archivos fuera de la tarea, mensaje vacío, sin identidad', async () => {
    const repo = await setup({ gitCommit: '' });
    h.adapter.script = okRun(() => repo.write('a.txt', 'x\n'));
    const task = await runTask();
    const r = (await service.preview(task.id)).repos[0]!;
    const pedido = (over: Partial<{ rama: string; mensaje: string; rutas: string[]; raiz: string }> = {}) => ({ repos: [{ raiz: r.raiz, rama: r.rama, mensaje: 'm', rutas: ['a.txt'], ...over }] });

    await expect(service.commit(task.id, pedido())).rejects.toThrow(/apagados/);
    await h.settings.update({ gitCommit: 'manual' });
    repo.git('branch', 'ocupada');
    await expect(service.commit(task.id, pedido({ rama: 'ocupada' }))).rejects.toBeInstanceOf(ConflictError);
    await expect(service.commit(task.id, pedido({ rutas: ['b.txt'] }))).rejects.toThrow(/no es un archivo que haya cambiado/);
    await expect(service.commit(task.id, pedido({ mensaje: '   ' }))).rejects.toBeInstanceOf(ValidationError);
    await expect(service.commit(task.id, pedido({ raiz: '/otro/repo' }))).rejects.toBeInstanceOf(ValidationError);
    await expect(service.commit(task.id, pedido({ rama: 'mal..nombre' }))).rejects.toThrow(/no es un nombre de rama/);
    repo.git('config', '--unset', 'user.name');
    // Sin identidad local cae a la global de quien corre los tests: solo se comprueba el error si tampoco hay global.
    if ((await service.preview(task.id)).repos[0]!.autor === null) await expect(service.commit(task.id, pedido())).rejects.toThrow(/git no tiene nombre o email/);
    expect(repo.git('branch', '--list', 'hephaestus/*').trim()).toBe('');

    await h.taskService.transition(task.id, 'lista');
    await expect(service.commit(task.id, pedido())).rejects.toThrow(/Revisión o Hecha/);
  });
});
