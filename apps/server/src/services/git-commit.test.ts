import { rm, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeRepo } from '../test/git-repo';
import { branchTip, commitPathsToBranch, isValidBranchName, readGitIdentity } from './git';

const autor = { nombre: 'Persona', email: 'persona@example.com' };
const commit = (repo: ReturnType<typeof makeRepo>, over: Partial<Parameters<typeof commitPathsToBranch>[0]> = {}) =>
  commitPathsToBranch({ raiz: repo.dir, rama: 'hephaestus/pan', mensaje: 'Pan\n\nlisto', rutas: ['a.txt'], autor, continuar: false, ...over });

describe('commitPathsToBranch', () => {
  it('commitea SOLO las rutas pedidas en una rama nueva, sin tocar árbol, índice, rama actual ni stash', async () => {
    const repo = makeRepo({ 'a.txt': 'uno\n', 'b.txt': 'bee\n' });
    repo.write('a.txt', 'uno\ndos\n'); // lo de la tarea
    repo.write('b.txt', 'cambio de la persona\n'); // lo de la persona, sin commitear
    repo.write('nuevo.txt', 'sin seguimiento\n');
    repo.git('add', 'b.txt');
    const before = { status: repo.git('status', '--porcelain'), head: repo.git('rev-parse', 'HEAD'), rama: repo.git('branch', '--show-current'), cached: repo.git('diff', '--cached') };

    const result = await commit(repo);

    expect(result).toMatchObject({ creada: true, padre: before.head.trim() });
    expect({ status: repo.git('status', '--porcelain'), head: repo.git('rev-parse', 'HEAD'), rama: repo.git('branch', '--show-current'), cached: repo.git('diff', '--cached') }).toEqual(before);
    expect(repo.git('show', 'hephaestus/pan:a.txt')).toBe('uno\ndos\n');
    expect(repo.git('show', 'hephaestus/pan:b.txt')).toBe('bee\n'); // lo de la persona quedó afuera
    expect(repo.git('ls-tree', '--name-only', 'hephaestus/pan')).not.toContain('nuevo.txt');
    expect(repo.git('log', '-1', '--format=%an <%ae>|%s|%b', 'hephaestus/pan').trim()).toBe('Persona <persona@example.com>|Pan|listo');
  });

  it('una ruta borrada sale del árbol; una nueva entra; el bit de ejecución y los enlaces se respetan', async () => {
    const repo = makeRepo({ 'a.txt': 'uno\n', 'viejo.txt': 'chau\n' });
    await rm(join(repo.dir, 'viejo.txt'));
    repo.write('bin/run.sh', '#!/bin/sh\n');
    repo.git('update-index', '--chmod=+x', '--add', 'bin/run.sh'); // no importa el índice real: se mira el disco
    (await import('node:fs')).chmodSync(join(repo.dir, 'bin/run.sh'), 0o755);
    await symlink('a.txt', join(repo.dir, 'enlace'));
    await commit(repo, { rutas: ['viejo.txt', 'bin/run.sh', 'enlace'] });
    const tree = repo.git('ls-tree', '-r', 'hephaestus/pan');
    expect(tree).not.toContain('viejo.txt');
    expect(tree).toMatch(/^100755 blob \S+\tbin\/run\.sh$/m);
    expect(tree).toMatch(/^120000 blob \S+\tenlace$/m);
  });

  it('sin diferencias con el padre no crea nada (null) y la rama no aparece', async () => {
    const repo = makeRepo();
    expect(await commit(repo)).toBeNull();
    expect(await branchTip(repo.dir, 'hephaestus/pan')).toBeNull();
  });

  it('si la rama existe: falla salvo que se pida continuar, y entonces suma el commit encima de su punta', async () => {
    const repo = makeRepo();
    repo.write('a.txt', 'v1\n');
    const first = (await commit(repo))!;
    repo.write('a.txt', 'v2\n');
    await expect(commit(repo)).rejects.toThrow(/ya existe/);
    const second = (await commit(repo, { continuar: true, mensaje: 'segunda ronda' }))!;
    expect(second).toMatchObject({ padre: first.commit, creada: false });
    expect(repo.git('show', 'hephaestus/pan:a.txt')).toBe('v2\n');
    expect(repo.git('rev-list', '--count', 'hephaestus/pan').trim()).toBe('3'); // base + 2
  });

  it('en un repo sin commits crea el primero', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' }, { commit: false });
    const result = (await commit(repo))!;
    expect(result.padre).toBeNull();
    expect(repo.git('ls-tree', '--name-only', 'hephaestus/pan').trim()).toBe('a.txt');
  });

  it('rechaza nombres de rama inválidos, rutas fuera del repo y archivos que parecen secretos', async () => {
    const repo = makeRepo();
    repo.write('a.txt', 'otro\n');
    await expect(commit(repo, { rama: 'mal..nombre' })).rejects.toThrow(/no es un nombre de rama/);
    await expect(commit(repo, { rama: '-x' })).rejects.toThrow(/no es un nombre de rama/);
    await expect(commit(repo, { rutas: ['../fuera.txt'] })).rejects.toThrow(/Ruta inválida/);
    await expect(commit(repo, { rutas: ['.git/config'] })).rejects.toThrow(/Ruta inválida/);
    await expect(commit(repo, { rutas: ['/etc/passwd'] })).rejects.toThrow(/Ruta inválida/);
    await expect(commit(repo, { rutas: ['config/.env'] })).rejects.toThrow(/parecen secretos/);
    expect(repo.git('branch', '--list').trim()).not.toContain('hephaestus');
  });
});

describe('isValidBranchName / readGitIdentity', () => {
  it('valida con las reglas de git', async () => {
    const repo = makeRepo();
    for (const ok of ['hephaestus/pan-1', 'feature/x/y', 'a.b']) expect(await isValidBranchName(repo.dir, ok), ok).toBe(true);
    for (const bad of ['a..b', 'a b', 'fin/', 'x.lock', '-x', '@', 'a~1', 'a:b']) expect(await isValidBranchName(repo.dir, bad), bad).toBe(false);
  });

  it('lee la identidad local del repo; sin nombre o email devuelve null', async () => {
    const repo = makeRepo();
    repo.git('config', 'user.name', 'Local');
    repo.git('config', 'user.email', 'local@example.com');
    expect(await readGitIdentity(repo.dir)).toEqual({ nombre: 'Local', email: 'local@example.com' });
  });
});
