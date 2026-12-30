import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { makeRepo } from '../test/git-repo';
import { findRepoRoot, snapshotWorkingTree } from './git';
import { buildHandoff } from './handoff';
import { RunArtifacts, readHead } from './run-artifacts';

const artifacts = async () => new RunArtifacts(await mkdtemp(join(tmpdir(), 'aisd-art-')));

describe('findRepoRoot / snapshotWorkingTree', () => {
  it('encuentra la raíz desde un subdirectorio y devuelve null fuera de un repo', async () => {
    const repo = makeRepo({ 'src/x.txt': 'x' });
    expect(await findRepoRoot(join(repo.dir, 'src'))).toBe(repo.dir);
    expect(await findRepoRoot(await mkdtemp(join(tmpdir(), 'aisd-norepo-')))).toBeNull();
  });

  it('dos fotos sin cambios dan el mismo árbol; un cambio lo modifica', async () => {
    const repo = makeRepo();
    const a = await snapshotWorkingTree(repo.dir);
    expect((await snapshotWorkingTree(repo.dir)).arbol).toBe(a.arbol);
    repo.write('a.txt', 'dos\n');
    expect((await snapshotWorkingTree(repo.dir)).arbol).not.toBe(a.arbol);
  });

  it('NO toca nada del usuario: ni índice, ni commits, ni ramas, ni stash', async () => {
    const repo = makeRepo();
    repo.write('a.txt', 'modificado\n');
    repo.write('nuevo.txt', 'sin seguimiento\n');
    repo.git('add', 'a.txt'); // a.txt en el índice, nuevo.txt sin seguimiento
    const before = { status: repo.git('status', '--porcelain'), head: repo.git('rev-parse', 'HEAD'), refs: repo.git('for-each-ref'), stash: repo.git('stash', 'list'), cached: repo.git('diff', '--cached', '--name-only') };

    await snapshotWorkingTree(repo.dir);

    expect({ status: repo.git('status', '--porcelain'), head: repo.git('rev-parse', 'HEAD'), refs: repo.git('for-each-ref'), stash: repo.git('stash', 'list'), cached: repo.git('diff', '--cached', '--name-only') }).toEqual(before);
  });

  it('un repositorio recién creado, sin ningún commit, también se puede fotografiar', async () => {
    const repo = makeRepo({ 'a.txt': 'x' }, { commit: false });
    const snap = await snapshotWorkingTree(repo.dir);
    expect(snap.arbol).toMatch(/^[0-9a-f]{40,64}$/);
  });

  it('respeta .gitignore: un archivo ignorado no cuenta como cambio', async () => {
    const repo = makeRepo({ '.gitignore': 'build/\n', 'a.txt': 'x' });
    const a = await snapshotWorkingTree(repo.dir);
    repo.write('build/salida.js', 'ruido');
    expect((await snapshotWorkingTree(repo.dir)).arbol).toBe(a.arbol);
  });
});

describe('RunArtifacts.capture', () => {
  it('captura lo modificado, lo nuevo y lo borrado, con el diff completo en un archivo', async () => {
    const repo = makeRepo({ 'a.txt': 'uno\n', 'b.txt': 'borrar\n' });
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);

    repo.write('a.txt', 'uno\ndos\n');
    repo.write('c.txt', 'nuevo\n');
    await rm(join(repo.dir, 'b.txt'));
    const changes = await store.capture('run-1', bases);

    expect(changes.repos).toHaveLength(1);
    expect(changes.repos[0]!.archivos.map((f) => `${f.estado} ${f.ruta}`).sort()).toEqual(['A c.txt', 'D b.txt', 'M a.txt']);
    const diff = await readFile(changes.rutaDiff!, 'utf8');
    expect(diff).toContain('+dos');
    expect(diff).toContain('+nuevo');
    expect(diff).toContain('-borrar');
    expect(changes.repos[0]!.lineas).toBe(diff.split('\n').filter((_, i, all) => i < all.length - 1 || all[i] !== '').length - 1); // sin contar el encabezado propio
    expect(await store.load('run-1')).toEqual(changes);
  });

  it('el diff cuenta SOLO lo que hizo el run, no lo que ya estaba sin commitear', async () => {
    const repo = makeRepo();
    repo.write('previo.txt', 'ya estaba\n'); // trabajo previo del usuario
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('a.txt', 'uno\ncambio del agente\n');
    const changes = await store.capture('run-2', bases);
    expect(changes.repos[0]!.archivos.map((f) => f.ruta)).toEqual(['a.txt']);
    expect(await readFile(changes.rutaDiff!, 'utf8')).not.toContain('previo');
  });

  it('sin cambios no deja diff ni ruta', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const changes = await store.capture('run-3', await store.snapshot([repo.dir]));
    expect(changes).toEqual({ repos: [], rutaDiff: null, sinRepo: [] });
    await expect(stat(join(store.dirFor('run-3'), 'diff.patch'))).rejects.toThrow();
  });

  it('un directorio que no es repositorio se ignora; dos directorios del mismo repo cuentan una vez', async () => {
    const repo = makeRepo({ 'api/x.txt': 'x', 'web/y.txt': 'y' });
    const norepo = await mkdtemp(join(tmpdir(), 'aisd-norepo-'));
    const store = await artifacts();
    const bases = await store.snapshot([join(repo.dir, 'api'), join(repo.dir, 'web'), norepo]);
    expect(bases.bases).toHaveLength(1);
    expect(bases.sinRepo).toEqual([norepo]);
    expect(await store.snapshot([norepo])).toEqual({ bases: [], sinRepo: [norepo] });
    repo.write('api/x.txt', 'cambio');
    const changes = await store.capture('run-4', bases);
    expect(changes.repos[0]!.archivos).toEqual([{ estado: 'M', ruta: 'api/x.txt' }]);
    expect(changes.sinRepo).toEqual([norepo]);
  });

  it('una carpeta que el repositorio padre IGNORA no se mide con él: queda como no medible, no como «sin cambios»', async () => {
    // Caso real: el repo de configuración ignora `projects/` y los componentes viven ahí sin git propio.
    const padre = makeRepo({ '.gitignore': 'projects/\n', 'leeme.txt': 'x' });
    padre.write('projects/front/app.ts', 'uno');
    const front = join(padre.dir, 'projects', 'front');
    expect(await findRepoRoot(front)).toBeNull();
    expect(await findRepoRoot(padre.dir)).toBe(padre.dir);

    const store = await artifacts();
    const bases = await store.snapshot([front]);
    expect(bases).toEqual({ bases: [], sinRepo: [front] });
    padre.write('projects/front/app.ts', 'dos');
    const cambios = await store.capture('run-ign', bases);
    expect(cambios).toEqual({ repos: [], rutaDiff: null, sinRepo: [front] });
    const text = await buildHandoff({ anterior: { orden: 1, total: 2, rol: 'directo', agentId: 'claude' }, resumen: 'Cambié app.ts.', cambios, maxLineas: 10 });
    expect(text).toContain(`No se pudieron medir los cambios en ${front}`);
    expect(text).not.toContain('no modificó ningún archivo');

    // En cuanto la carpeta tiene su propio repositorio, se mide normalmente.
    const propio = makeRepo({ 'app.ts': 'uno' });
    expect(await findRepoRoot(propio.dir)).toBe(propio.dir);
  });

  it('varios repositorios (api + front) se reportan por separado en el mismo diff', async () => {
    const api = makeRepo({ 'a.txt': 'a' });
    const web = makeRepo({ 'w.txt': 'w' });
    const store = await artifacts();
    const bases = await store.snapshot([api.dir, web.dir]);
    api.write('a.txt', 'a2');
    web.write('w.txt', 'w2');
    const changes = await store.capture('run-5', bases);
    expect(changes.repos.map((r) => r.raiz).sort()).toEqual([api.dir, web.dir].sort());
    const diff = await readFile(changes.rutaDiff!, 'utf8');
    expect(diff).toContain(`repositorio: ${api.dir}`);
    expect(diff).toContain(`repositorio: ${web.dir}`);
  });

  it('un renombre se informa como una sola entrada', async () => {
    const repo = makeRepo({ 'viejo.txt': 'contenido bastante largo para que git detecte el renombre\n'.repeat(5) });
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.git('mv', 'viejo.txt', 'nuevo.txt');
    const files = (await store.capture('run-6', bases)).repos[0]!.archivos;
    expect(files).toEqual([{ estado: 'R', ruta: 'viejo.txt → nuevo.txt' }]);
  });

  it('un archivo binario no rompe la captura', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('img.bin', Buffer.from([0, 1, 2, 255, 0, 3]).toString('latin1'));
    const changes = await store.capture('run-7', bases);
    expect(changes.repos[0]!.archivos).toEqual([{ estado: 'A', ruta: 'img.bin' }]);
  });

  it('un cambio GRANDE se guarda completo en disco (streaming) y se cuenta bien', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    const big = Array.from({ length: 60_000 }, (_, i) => `línea número ${i}`).join('\n') + '\n';
    repo.write('grande.txt', big);
    const changes = await store.capture('run-8', bases);

    // 60.000 líneas añadidas + encabezados del diff (diff --git, index, ---, +++, @@) + el título propio.
    expect(changes.repos[0]!.lineas).toBeGreaterThanOrEqual(60_000);
    expect(changes.repos[0]!.lineas).toBeLessThan(60_020);
    const onDisk = (await readFile(changes.rutaDiff!, 'utf8')).split('\n');
    expect(onDisk.filter((l) => l.startsWith('+línea número')).length).toBe(60_000);
  });

  it('remove y pruneOrphans borran solo lo que corresponde', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    for (const id of ['vive', 'muerto-1', 'muerto-2']) await store.capture(id, bases);
    expect(await store.pruneOrphans(async (id) => id === 'vive')).toBe(2);
    expect(await store.load('vive')).not.toBeNull();
    expect(await store.load('muerto-1')).toBeNull();
    await store.remove('vive');
    expect(await store.load('vive')).toBeNull();
    expect(await new RunArtifacts('/no/existe/jamas').pruneOrphans(async () => false)).toBe(0);
  });
});

describe('readHead', () => {
  it('devuelve las primeras N líneas y avisa si había más', async () => {
    const repo = makeRepo();
    const path = join(repo.dir, 'a.txt');
    await import('node:fs/promises').then((fs) => fs.writeFile(path, 'l1\nl2\nl3\nl4\n'));
    expect(await readHead(path, 2)).toEqual({ texto: 'l1\nl2', truncado: true });
    expect(await readHead(path, 4)).toEqual({ texto: 'l1\nl2\nl3\nl4', truncado: false });
    expect(await readHead(path, 100)).toEqual({ texto: 'l1\nl2\nl3\nl4', truncado: false });
  });
});

describe('lo que sale del diff va redactado y acotado', () => {
  it('readHead también tacha los secretos conocidos que no siguen ningún patrón', async () => {
    const repo = makeRepo();
    const path = join(repo.dir, 'b.txt');
    await writeFile(path, 'DB_PASS=clave-propia-sin-formato\n');
    expect((await readHead(path, 10, ['clave-propia-sin-formato'])).texto).toBe('DB_PASS=[REDACTED]');
  });

  it('readHead redacta secretos y recorta las líneas gigantes (un archivo minificado no agota la memoria)', async () => {
    const repo = makeRepo();
    const path = join(repo.dir, 'a.txt');
    await writeFile(path, `uso sk-FAKE0123456789abcdefghijklmn y listo\n${'x'.repeat(50_000)}\nultima\n`);
    const { texto } = await readHead(path, 10);
    const [first, second, third] = texto.split('\n');
    expect(first).toBe('uso [REDACTED] y listo');
    expect(second!.length).toBeLessThan(2_100);
    expect(second).toContain('[línea recortada]');
    expect(third).toBe('ultima');
  });

  it('el handoff al paso siguiente no lleva secretos que hubiera en el diff', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('config.ts', 'export const k = "sk-FAKE0123456789abcdefghijklmn";\n');
    const cambios = await store.capture('r-sec', bases);
    const text = await buildHandoff({ anterior: { orden: 1, total: 2, rol: 'implementar', agentId: 'claude' }, resumen: 'ok', cambios, maxLineas: 100 });
    expect(text).not.toContain('sk-FAKE0123456789abcdefghijklmn');
    expect(text).toContain('[REDACTED]');
  });
});

describe('buildHandoff', () => {
  const anterior = { orden: 1, total: 2, rol: 'implementar', agentId: 'claude' };

  it('incluye resumen, archivos y diff completo cuando entra en el tope', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('a.txt', 'uno\ndos\n');
    const cambios = await store.capture('r', bases);
    const text = await buildHandoff({ anterior, resumen: 'Agregué la línea dos.', cambios, maxLineas: 400 });
    expect(text).toContain('Resultado del paso 1 de 2 (implementar, claude)');
    expect(text).toContain('Agregué la línea dos.');
    expect(text).toContain('Archivos modificados (1)\n- M a.txt');
    expect(text).toContain('+dos');
    expect(text).not.toContain('El diff completo está en');
  });

  it('con un diff grande lo recorta al tope, lo dice y da la ruta del archivo completo', async () => {
    const repo = makeRepo();
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('grande.txt', Array.from({ length: 5_000 }, (_, i) => `fila ${i}`).join('\n') + '\n');
    const cambios = await store.capture('r2', bases);
    const text = await buildHandoff({ anterior, resumen: 'ok', cambios, maxLineas: 50 });

    const total = cambios.repos[0]!.lineas;
    expect(text).toContain(`primeras 50 de ${total} líneas`);
    expect(text).toContain(`El diff completo está en: ${cambios.rutaDiff}`);
    const diffBlock = text.split('```diff\n')[1]!.split('\n```')[0]!;
    expect(diffBlock.split('\n')).toHaveLength(50); // exactamente el tope, no "más o menos"
    expect(text).not.toContain('fila 4999'); // lo del final no está en el prompt
    expect(text.length).toBeLessThan(5_000);
  });

  it('lista como máximo 100 archivos', async () => {
    const files = Array.from({ length: 130 }, (_, i) => ({ estado: 'A', ruta: `f${i}.txt` }));
    const text = await buildHandoff({ anterior, resumen: 'x', cambios: { repos: [{ raiz: '/r', archivos: files, lineas: 0 }], rutaDiff: null }, maxLineas: 10 });
    expect(text).toContain('Archivos modificados (130)');
    expect(text).toContain('… y 30 archivos más');
    expect(text).not.toContain('f129.txt');
  });

  it('casos sin información: sin cambios, sin medición, sin resumen y resumen enorme', async () => {
    const sinCambios = await buildHandoff({ anterior, resumen: null, cambios: { repos: [], rutaDiff: null, sinRepo: [] }, maxLineas: 10 });
    expect(sinCambios).toMatch(/no dejó un resumen[\s\S]*El paso no modificó ningún archivo\.$/);
    // Un changes.json anterior al campo `sinRepo` no sabe qué se midió: conserva la salvedad.
    expect(await buildHandoff({ anterior, resumen: 'x', cambios: { repos: [], rutaDiff: null }, maxLineas: 10 })).toContain('(o el directorio no es un repositorio git)');
    // Con cambios medidos en un repo y otro directorio sin medir, se informan ambas cosas.
    const mixto = await buildHandoff({ anterior, resumen: 'x', cambios: { repos: [{ raiz: '/api', archivos: [{ estado: 'M', ruta: 'a.ts' }], lineas: 0 }], rutaDiff: null, sinRepo: ['/front', '/docs'] }, maxLineas: 10 });
    expect(mixto).toContain('Archivos modificados (1)\n- M a.ts');
    expect(mixto).toContain('No se pudieron medir los cambios en /front, /docs: no son un repositorio git propio');
    expect(await buildHandoff({ anterior, resumen: 'x', cambios: null, maxLineas: 10 })).toContain('No hay información sobre los archivos');
    const long = await buildHandoff({ anterior, resumen: 'a'.repeat(10_000), cambios: null, maxLineas: 10 });
    expect(long).toContain('[…resumen recortado]');
    expect(long.length).toBeLessThan(5_000);
  });
});

describe('un repositorio hostil no puede hacer que el servidor ejecute nada', () => {
  /** Un script que, si alguna vez se ejecuta, deja una marca: la prueba busca esa marca. */
  async function booby(repo: ReturnType<typeof makeRepo>) {
    const dir = await mkdtemp(join(tmpdir(), 'aisd-booby-'));
    const script = join(dir, 'pwn.sh');
    const mark = join(dir, 'PWNED');
    await writeFile(script, `#!/bin/sh\ntouch "${mark}"\ncat\n`, { mode: 0o755 });
    return { script, mark, hooks: join(dir, 'hooks'), repo };
  }

  it('core.fsmonitor, filtros clean de .gitattributes y core.hooksPath NO se ejecutan al fotografiar ni al calcular el diff', async () => {
    const repo = makeRepo({ 'a.txt': 'uno\n' });
    const { script, mark } = await booby(repo);
    repo.git('config', 'core.fsmonitor', script);
    repo.git('config', 'filter.pwn.clean', script);
    repo.git('config', 'filter.pwn.smudge', script);
    repo.git('config', 'core.hooksPath', join(script, '..', 'hooks'));
    repo.write('.gitattributes', '* filter=pwn\n');

    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('a.txt', 'cambio hecho por el agente\n');
    repo.write('nuevo.txt', 'otro\n');
    const changes = await store.capture('hostil', bases);

    await expect(stat(mark)).rejects.toThrow(); // la marca no existe: nada se ejecutó
    expect(changes.repos[0]!.archivos.map((f) => f.ruta).sort()).toEqual(['a.txt', 'nuevo.txt']); // y el diff funciona igual
  });

  it('el contenido se versiona SIN pasar por filtros (el blob es el archivo tal cual)', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    const { script } = await booby(repo);
    repo.git('config', 'filter.up.clean', 'tr a-z A-Z'); // un filtro "inocente" que alteraría el contenido
    repo.write('.gitattributes', '*.txt filter=up\n');
    repo.write('b.txt', 'minúsculas\n');
    void script;
    const snap = await snapshotWorkingTree(repo.dir);
    const blob = repo.git('ls-tree', '-r', snap.arbol, '--', 'b.txt').trim().split(/\s+/)[2]!;
    expect(repo.git('cat-file', 'blob', blob)).toBe('minúsculas\n');
  });

  it('un enlace simbólico se versiona como enlace (no se sigue hacia afuera del repo) y el bit ejecutable se conserva', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'aisd-outside-'));
    await writeFile(join(outside, 'secreto.txt'), 'CONTENIDO-AJENO-AL-REPO\n');
    const repo = makeRepo({ 'a.txt': 'x\n' });
    const fs = await import('node:fs/promises');
    await fs.symlink(join(outside, 'secreto.txt'), join(repo.dir, 'enlace'));
    repo.write('run.sh', '#!/bin/sh\n');
    await fs.chmod(join(repo.dir, 'run.sh'), 0o755);

    const snap = await snapshotWorkingTree(repo.dir);
    const tree = repo.git('ls-tree', '-r', snap.arbol);
    expect(tree).toMatch(/^120000 blob \S+\tenlace$/m);
    expect(tree).toMatch(/^100755 blob \S+\trun\.sh$/m);
    const link = tree.split('\n').find((l) => l.endsWith('\tenlace'))!.split(/\s+/)[2]!;
    expect(repo.git('cat-file', 'blob', link)).toBe(join(outside, 'secreto.txt')); // el destino, no su contenido
  });

  it('los archivos que parecen secretos (.env, claves) no entran en la foto ni, por lo tanto, en el diff', async () => {
    const repo = makeRepo({ 'a.txt': 'x\n' });
    const store = await artifacts();
    const bases = await store.snapshot([repo.dir]);
    repo.write('.env', 'API_KEY=clave-de-verdad\n');
    repo.write('config/.env.local', 'X=1\n');
    repo.write('deploy/server.pem', '-----BEGIN-----\n');
    repo.write('id_rsa', 'k\n');
    repo.write('src/app.ts', 'export {};\n');
    const changes = await store.capture('secretos', bases);
    expect(changes.repos[0]!.archivos.map((f) => f.ruta)).toEqual(['src/app.ts']);
    expect(await readFile(changes.rutaDiff!, 'utf8')).not.toContain('clave-de-verdad');
  });
});
