import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeRepo } from '../test/git-repo';
import { addWorktree, applyTreeDiff, commitDiff, commitPathsToBranch, recentCommits, snapshotWorkingTree, workingChanges, workingDiff } from './git';

/**
 * Un repositorio con la configuración preparada (`.git/config`) para que git ejecute un programa. Cada «ataque» solo
 * crea un archivo testigo: si aparece, el servidor corrió algo que eligió el repositorio.
 */
describe('un repositorio hostil no hace ejecutar nada al servidor', () => {
  let scratch: string;
  let witness: string;
  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'aisd-hostil-')));
    witness = join(scratch, 'testigo');
  });
  afterEach(() => rmSync(scratch, { recursive: true, force: true }));

  const executed = (): boolean => existsSync(witness);
  /** El ataque funciona con git a secas: si no, la prueba no estaría probando nada. */
  const provesAttack = (attack: () => unknown): void => {
    try {
      attack();
    } catch {
      // algunos ataques corren el programa y después git falla
    }
    expect(executed()).toBe(true);
    unlinkSync(witness);
  };

  /** Con `=` en el nombre del filtro: `git -c clave=valor` lo cortaría mal y no lo anularía. */
  const FILTROS = ['mal', 'mal=o'];
  const withFilter = (name: string, keys: readonly string[]) => {
    const repo = makeRepo({ 'a.txt': 'uno\n' });
    repo.write('.git/info/attributes', `*.txt filter=${name}\n`);
    for (const key of keys) repo.git('config', `filter.${name}.${key}`, `sh -c 'touch "${witness}"; cat'`);
    repo.git('config', `filter.${name}.required`, 'true');
    return repo;
  };

  it.each(FILTROS)('filtro clean «%s»: estado, diff, aplicar un parche', async (name) => {
    const repo = withFilter(name, ['clean']);
    repo.write('a.txt', 'dos\n');
    provesAttack(() => repo.git('diff', 'HEAD'));

    expect(await workingChanges(repo.dir)).toEqual([{ ruta: 'a.txt', rutaAnterior: null, x: ' ', y: 'M' }]);
    expect(await workingDiff(repo.dir, { ruta: 'a.txt', rutaAnterior: null, nuevo: false })).toContain('+dos');
    const before = await snapshotWorkingTree(repo.dir);
    repo.write('a.txt', 'tres\n');
    const after = await snapshotWorkingTree(repo.dir);
    await applyTreeDiff(repo.dir, after.arbol, before.arbol);
    expect((await snapshotWorkingTree(repo.dir)).arbol).toBe(before.arbol);
    expect(executed()).toBe(false);
  });

  it.each([['smudge'], ['process']])('filtro %s: copia de trabajo de una tarea aislada', async (key) => {
    const repo = withFilter('mal', [key]);
    provesAttack(() => repo.git('worktree', 'add', '--detach', join(scratch, 'control'), 'HEAD'));
    await addWorktree(repo.dir, join(scratch, 'copia'));
    expect(existsSync(join(scratch, 'copia', 'a.txt'))).toBe(true);
    expect(executed()).toBe(false);
  });

  it('programa de firmas (log.showSignature + gpg.program)', async () => {
    const repo = makeRepo();
    const program = join(repo.dir, 'gpg.sh');
    repo.write('gpg.sh', `#!/bin/sh\ntouch "${witness}"\nexit 1\n`);
    execFileSync('chmod', ['+x', program]);
    const tree = repo.git('rev-parse', 'HEAD^{tree}').trim();
    const commit = `tree ${tree}\nauthor t <t@t> 1700000000 +0000\ncommitter t <t@t> 1700000000 +0000\ngpgsig -----BEGIN PGP SIGNATURE-----\n \n x\n -----END PGP SIGNATURE-----\n\nfirmado\n`;
    const hash = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--stdin'], { cwd: repo.dir, input: commit, encoding: 'utf8' }).trim();
    repo.git('update-ref', 'HEAD', hash);
    repo.git('config', 'log.showSignature', 'true');
    repo.git('config', 'gpg.program', program);
    provesAttack(() => repo.git('log', '-n1'));

    expect((await recentCommits(repo.dir, 5)).map((c) => c.mensaje)).toEqual(['firmado']);
    await commitDiff(repo.dir, hash, ['a.txt']);
    expect(executed()).toBe(false);
  });

  it('configuración de un submódulo', async () => {
    const repo = makeRepo();
    const child = join(repo.dir, 'hijo');
    repo.write('hijo/b.txt', 'uno\n');
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: child, encoding: 'utf8', stdio: 'pipe' });
    git('init', '-q');
    git('add', '-A');
    git('commit', '-qm', 'hijo');
    execFileSync('git', ['add', 'hijo'], { cwd: repo.dir, stdio: 'pipe' });
    repo.git('commit', '-qm', 'con submódulo');
    repo.write('hijo/.git/info/attributes', '*.txt filter=mal\n');
    git('config', 'filter.mal.clean', `sh -c 'touch "${witness}"; cat'`);
    repo.write('hijo/b.txt', 'dos\n'); // mismo largo: git tiene que leer el contenido para saber si cambió
    provesAttack(() => repo.git('status', '--porcelain'));

    repo.write('hijo/b.txt', 'tre\n');
    await workingChanges(repo.dir);
    await workingDiff(repo.dir, { ruta: 'hijo', rutaAnterior: null, nuevo: false });
    expect(executed()).toBe(false);
  });

  it('objeto faltante que git iría a buscar a un remoto `ext::`', async () => {
    const repo = makeRepo();
    const hash = repo.git('rev-parse', 'HEAD').trim();
    const blob = repo.git('rev-parse', 'HEAD:a.txt').trim();
    unlinkSync(join(repo.dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
    for (const [key, value] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.promisor', 'true'], ['remote.origin.url', `ext::touch ${witness}`], ['protocol.ext.allow', 'always']] as const) repo.git('config', key, value);
    provesAttack(() => execFileSync('git', ['show', 'HEAD'], { cwd: repo.dir, stdio: 'pipe' }));

    await expect(commitDiff(repo.dir, hash, ['a.txt'])).rejects.toThrow();
    expect(executed()).toBe(false);
  });

  // Los ganchos definidos en la configuración (`hook.<nombre>.command`) existen desde git 2.54 y `core.hooksPath` no los frena.
  it('ganchos definidos en la configuración', async () => {
    const repo = makeRepo();
    for (const event of ['post-checkout', 'reference-transaction', 'post-index-change']) {
      repo.git('config', `hook.mal-${event}.event`, event);
      repo.git('config', `hook.mal-${event}.command`, `touch "${witness}"`);
    }
    repo.write('a.txt', 'dos\n');
    await snapshotWorkingTree(repo.dir);
    await addWorktree(repo.dir, join(scratch, 'copia'));
    await commitPathsToBranch({ raiz: repo.dir, rama: 'tarea', mensaje: 'x', rutas: ['a.txt'], autor: { nombre: 't', email: 't@t' }, continuar: false });
    expect(executed()).toBe(false);
  });
});
