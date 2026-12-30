import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { makeRepo } from '../test/git-repo';
import { createHarness, type Harness } from '../test/harness';
import { ComponentFilesService } from './component-files';

let h: Harness;
afterEach(() => h.close());

const write = (root: string, files: Record<string, string | Buffer>): void => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
};

async function setup(cwd: string, secrets: readonly string[] = []) {
  h = await createHarness({ cwd });
  const [component] = await h.uow.repos.components.listByProject(h.projectId);
  const service = new ComponentFilesService({ uow: h.uow, secrets: () => secrets });
  return {
    list: (ruta = '') => service.list(h.projectId, component!.id, ruta),
    read: (ruta: string) => service.read(h.projectId, component!.id, ruta),
    docs: () => service.documents(h.projectId, component!.id),
    status: () => service.gitStatus(h.projectId, component!.id),
    change: (ruta: string) => service.gitChange(h.projectId, component!.id, ruta),
    commit: (hash: string) => service.gitCommit(h.projectId, component!.id, hash),
    service,
    componentId: component!.id,
  };
}

const horno = (): string => mkdtempSync(join(tmpdir(), 'aisd-archivos-'));

describe('ComponentFilesService en un repo', () => {
  it('lista carpetas primero, con tamaño, y oculta lo ignorado por git, .git y lo que parece secreto', async () => {
    const repo = makeRepo({ 'README.md': '# Horno\n', 'src/main.ts': 'x\n', '.gitignore': 'config.local.php\nlogs/\n' });
    write(repo.dir, { 'config.local.php': '<?php $clave = 1;', 'logs/a.log': 'l', '.env': 'A=1', 'clave.pem': 'x', 'secrets/db.txt': 'x' });
    const { list } = await setup(repo.dir);

    const { entradas, ruta, truncado } = await list();
    expect(ruta).toBe('');
    expect(truncado).toBe(false);
    expect(entradas.map((e) => e.nombre)).toEqual(['src', '.gitignore', 'README.md']);
    expect(entradas[0]).toEqual({ nombre: 'src', ruta: 'src', tipo: 'carpeta', tamano: null });
    expect(entradas[2]).toMatchObject({ ruta: 'README.md', tipo: 'archivo', tamano: 8 });
    expect((await list('src')).entradas.map((e) => e.ruta)).toEqual(['src/main.ts']);
  });

  it('tampoco entrega por su ruta lo que no lista: ignorado, secreto ni .git', async () => {
    const repo = makeRepo({ 'README.md': '# Horno\n', '.gitignore': 'config.local.php\n' });
    write(repo.dir, { 'config.local.php': '<?php $clave = 1;', '.env': 'A=1', 'conf/.env.prod': 'A=1', 'secrets/db.txt': 'x' });
    const { read, list } = await setup(repo.dir);

    await expect(read('config.local.php')).rejects.toThrow(/ignorado/);
    for (const ruta of ['.env', 'conf/.env.prod', 'secrets/db.txt', '.git/config']) await expect(read(ruta)).rejects.toThrow(/secretos/);
    await expect(list('.git')).rejects.toThrow(/secretos/);
  });

  it('documentación: los .md y README de toda la profundidad, sin lo ignorado', async () => {
    const repo = makeRepo({ 'README.md': 'a', 'docs/guia.md': 'b', 'docs/deep/notas.txt': 'c', 'src/main.ts': 'x', LICENSE: 'l', '.gitignore': 'privado/\n' });
    write(repo.dir, { 'privado/oculto.md': 'no', 'nuevo.md': 'sin commitear' });
    const { docs } = await setup(repo.dir);
    expect((await docs()).rutas).toEqual(['docs/deep/notas.txt', 'docs/guia.md', 'LICENSE', 'nuevo.md', 'README.md']);
  });
});

describe('ComponentFilesService: encierro en la carpeta', () => {
  it('rechaza .. y rutas absolutas', async () => {
    const { read, list } = await setup(horno());
    for (const ruta of ['../afuera.txt', 'a/../../afuera.txt', '/etc/passwd']) await expect(read(ruta)).rejects.toThrow(/Ruta inválida/);
    await expect(list('..')).rejects.toThrow(/Ruta inválida/);
  });

  it('un enlace simbólico que sale de la carpeta no se lista ni se lee; uno interno, sí', async () => {
    const root = horno();
    const afuera = horno();
    write(afuera, { 'secreto.txt': 'no' });
    write(root, { 'real.md': '# si' });
    symlinkSync(join(afuera, 'secreto.txt'), join(root, 'fuga.txt'));
    symlinkSync(afuera, join(root, 'fuga-dir'));
    symlinkSync(join(root, 'real.md'), join(root, 'interno.md'));
    const { read, list } = await setup(root);

    expect((await list()).entradas.map((e) => e.nombre)).toEqual(['interno.md', 'real.md']);
    await expect(read('fuga.txt')).rejects.toThrow(/sale de la carpeta/);
    await expect(read('fuga-dir/secreto.txt')).rejects.toThrow(/sale de la carpeta/);
    expect((await read('interno.md')).contenido).toBe('# si');
  });

  it('un componente de otro proyecto no se puede explorar', async () => {
    const { service, componentId } = await setup(horno());
    await expect(service.list('otro-proyecto', componentId, '')).rejects.toThrow(/componente/);
  });

  it('una ruta que no existe es 404, no un error interno', async () => {
    const { read } = await setup(horno());
    await expect(read('no-existe.md')).rejects.toThrow(/archivo/);
  });
});

describe('ComponentFilesService: contenido', () => {
  it('marca el Markdown y redacta los secretos conocidos', async () => {
    const root = horno();
    write(root, { 'guia.md': '# Guia\nclave: horno-secreto-123\n' });
    const { read } = await setup(root, ['horno-secreto-123']);
    const view = await read('guia.md');
    expect(view).toMatchObject({ ruta: 'guia.md', markdown: true, binario: false, truncado: false });
    expect(view.contenido).toContain('# Guia');
    expect(view.contenido).not.toContain('horno-secreto-123');
  });

  it('un binario no devuelve contenido y uno enorme se corta', async () => {
    const root = horno();
    write(root, { 'logo.png': Buffer.from([1, 0, 2]), 'grande.txt': 'x'.repeat(600 * 1024) });
    const { read } = await setup(root);
    expect(await read('logo.png')).toMatchObject({ binario: true, contenido: null });
    const big = await read('grande.txt');
    expect(big.truncado).toBe(true);
    expect(big.contenido).toHaveLength(512 * 1024);
  });

  it('sin git oculta las carpetas de dependencias y las recorre sin entrar en ellas', async () => {
    const root = horno();
    write(root, { 'node_modules/x/README.md': 'no', 'vendor/y/README.md': 'no', 'docs/a.md': 'si', 'b.md': 'si' });
    const { list, docs } = await setup(root);
    expect((await list()).entradas.map((e) => e.nombre)).toEqual(['docs', 'b.md']);
    expect((await docs()).rutas).toEqual(['b.md', 'docs/a.md']);
  });
});

describe('ComponentFilesService: git', () => {
  it('lista los cambios con su estado, rama y commits; lo que parece secreto no aparece y se cuenta', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n', 'b.ts': 'dos\n', 'c.ts': 'tres\n', 'clave.pem': 'vieja\n', 'viejo.ts': 'renombrame\n' });
    write(repo.dir, { 'a.ts': 'uno cambiado\n', 'nuevo.ts': 'hola\n', 'clave.pem': 'nueva\n', '.env': 'A=1\n' });
    rmSync(join(repo.dir, 'b.ts'));
    repo.git('mv', 'viejo.ts', 'movido.ts');
    write(repo.dir, { 'c.ts': 'preparado\n' });
    repo.git('add', 'c.ts');
    const { status } = await setup(repo.dir);

    const state = await status();
    expect(state.repo).toBe(true);
    expect(state.rama).not.toBeNull();
    expect(state.adelante).toBeNull();
    expect(state.cambios).toEqual([
      { ruta: 'a.ts', rutaAnterior: null, estado: 'modificado', preparado: false },
      { ruta: 'b.ts', rutaAnterior: null, estado: 'eliminado', preparado: false },
      { ruta: 'c.ts', rutaAnterior: null, estado: 'modificado', preparado: true },
      { ruta: 'movido.ts', rutaAnterior: 'viejo.ts', estado: 'renombrado', preparado: true },
      { ruta: 'nuevo.ts', rutaAnterior: null, estado: 'nuevo', preparado: false },
    ]);
    expect(state.ocultos).toBe(2);
    expect(state.commits).toHaveLength(1);
    expect(state.commits[0]).toMatchObject({ hash: repo.git('rev-parse', 'HEAD').trim(), mensaje: expect.any(String) });
    expect(state.commits[0]!.fecha).toBeGreaterThan(0);
  });

  it('el diff de un cambio, también de un archivo nuevo; una ruta que no cambió o que parece secreto, no', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n', 'quieto.ts': 'igual\n', 'clave.pem': 'vieja\n' });
    write(repo.dir, { 'a.ts': 'uno cambiado\n', 'nuevo.ts': 'hola\n', 'clave.pem': 'nueva\n' });
    const { change } = await setup(repo.dir);

    expect((await change('a.ts')).diff).toMatch(/-uno\n\+uno cambiado/);
    expect((await change('nuevo.ts')).diff).toMatch(/\+hola/);
    await expect(change('quieto.ts')).rejects.toThrow(/cambio/);
    await expect(change('../fuera.ts')).rejects.toThrow(/cambio/);
    await expect(change('clave.pem')).rejects.toThrow(/secretos/);
  });

  it('el diff de un commit deja afuera lo que parece secreto y redacta los secretos conocidos', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n', 'clave.pem': 'vieja\n' });
    write(repo.dir, { 'a.ts': 'horno-secreto-123\n', 'clave.pem': 'nueva\n' });
    repo.git('add', '-A');
    repo.git('commit', '-qm', 'cambia todo');
    const { commit, status } = await setup(repo.dir, ['horno-secreto-123']);

    const [ultimo] = (await status()).commits;
    expect(ultimo!.mensaje).toBe('cambia todo');
    const { diff } = await commit(ultimo!.hash);
    expect(diff).toContain('a.ts');
    expect(diff).not.toContain('clave.pem');
    expect(diff).not.toContain('horno-secreto-123');
  });

  it('un hash inválido o inexistente se rechaza sin pasarlo a git como opción', async () => {
    const { commit } = await setup(makeRepo({ 'a.ts': 'uno\n' }).dir);
    await expect(commit('--output=/tmp/x')).rejects.toThrow(/inválido/);
    await expect(commit('HEAD')).rejects.toThrow(/inválido/);
    await expect(commit('0123456789abcdef')).rejects.toThrow(/commit/);
  });

  it('solo mira la carpeta del componente: un subdirectorio de un repo ve sus cambios y sus rutas relativas', async () => {
    const repo = makeRepo({ 'api/a.ts': 'uno\n', 'web/b.ts': 'dos\n' });
    write(repo.dir, { 'api/a.ts': 'cambiado\n', 'web/b.ts': 'ajeno\n' });
    const { status, change } = await setup(join(repo.dir, 'api'));
    expect((await status()).cambios.map((c) => c.ruta)).toEqual(['a.ts']);
    expect((await change('a.ts')).diff).toContain('a/a.ts');
  });

  it('consultar no toca el índice del repo', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n' });
    const index = join(repo.dir, '.git', 'index');
    // El archivo cambia de fecha pero no de contenido: un `git status` común aprovecharía para reescribir el índice.
    utimesSync(join(repo.dir, 'a.ts'), new Date(), new Date(Date.now() + 5_000));
    const antes = { mtime: statSync(index).mtimeMs, bytes: readFileSync(index) };
    const { status } = await setup(repo.dir);
    await status();
    expect(statSync(index).mtimeMs).toBe(antes.mtime);
    expect(readFileSync(index).equals(antes.bytes)).toBe(true);
  });

  it('lista las ramas: la actual primero, después las locales y las remotas sin copia local, sin origin/HEAD', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n' });
    repo.git('branch', '-M', 'principal');
    repo.git('branch', 'feature/pan');
    repo.git('branch', 'hotfix');
    repo.git('update-ref', 'refs/remotes/origin/principal', 'HEAD');
    repo.git('update-ref', 'refs/remotes/origin/hotfix', 'HEAD');
    repo.git('update-ref', 'refs/remotes/origin/solo-remota', 'HEAD');
    repo.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/principal');
    const { status } = await setup(repo.dir);

    const { rama, ramas, ramasOmitidas } = await status();
    expect(rama).toBe('principal');
    // Mismo commit, misma fecha: el desempate es por nombre.
    expect(ramas.map((b) => [b.nombre, b.actual, b.remota])).toEqual([
      ['principal', true, false],
      ['feature/pan', false, false],
      ['hotfix', false, false],
      ['origin/solo-remota', false, true],
    ]);
    expect(ramas.every((b) => b.fecha !== null && b.fecha > 0)).toBe(true);
    expect(ramasOmitidas).toBe(0);
  });

  it('un repo recién creado, sin commits, igual muestra su rama actual', async () => {
    const repo = makeRepo({}, { commit: false });
    const { status } = await setup(repo.dir);
    const state = await status();
    expect(state.repo).toBe(true);
    expect(state.rama).not.toBeNull();
    expect(state.ramas).toEqual([{ nombre: state.rama, actual: true, remota: false, fecha: null }]);
  });

  it('con HEAD suelto no hay rama actual, pero las ramas se listan', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n' });
    repo.git('branch', '-M', 'principal');
    repo.git('checkout', '-q', '--detach');
    const { status } = await setup(repo.dir);
    const state = await status();
    expect(state.rama).toBeNull();
    expect(state.ramas.map((b) => [b.nombre, b.actual])).toEqual([['principal', false]]);
  });

  it('el nombre de una rama pasa por el redactor de secretos', async () => {
    const repo = makeRepo({ 'a.ts': 'uno\n' });
    repo.git('branch', 'fix-sk-horno-secreta');
    const { status } = await setup(repo.dir, ['sk-horno-secreta']);
    const nombres = (await status()).ramas.map((b) => b.nombre).join(' ');
    expect(nombres).not.toContain('sk-horno-secreta');
  });

  it('sin repo lo dice en vez de fallar', async () => {
    const { status, change, commit } = await setup(horno());
    expect(await status()).toEqual({ repo: false, rama: null, adelante: null, atras: null, cambios: [], ocultos: 0, commits: [], ramas: [], ramasOmitidas: 0 });
    await expect(change('a.ts')).rejects.toThrow(/repositorio/);
    await expect(commit('0123456')).rejects.toThrow(/repositorio/);
  });
});
