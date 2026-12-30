import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { makeRepo } from '../test/git-repo';
import type { DescribeCandidate, DescribeResult } from './project-map-describe';
import { readExcerpt, resolveLocal, scanComponent } from './project-map-scan';

const tienda = (): Record<string, string> => ({
  'package.json': JSON.stringify({ name: 'tienda-api', scripts: { dev: 'vite', test: 'vitest' }, dependencies: { fastify: '^5' } }),
  'src/main.ts': "import { cobrar } from './pagos/cobro.js';\nimport { Carrito } from './carrito';\nimport fastify from 'fastify';\nexport function arrancar() {}\n",
  'src/carrito.ts': "export class Carrito {}\nexport const TOPE = 3;\nexport interface Linea {}\n",
  'src/pagos/cobro.ts': "import { Carrito } from '../carrito';\nexport async function cobrar() {}\napp.get('/pedidos/:id', async () => {});\nrouter.post(`/cobros`, async () => {});\n",
  'src/pagos/index.ts': "export * from './cobro';\n",
  'db/esquema.sql': 'CREATE TABLE IF NOT EXISTS pedidos (id int);\ncreate table `lineas` (id int);\n',
  'app/rutas.php': "<?php\nRoute::get('/stock', 'StockController@index');\nrequire __DIR__ . '/helpers.php';\nclass StockController {}\n",
  'app/helpers.php': '<?php\nfunction formato() {}\n',
  'package-lock.json': '{}',
  'node_modules/x/index.js': 'export const x = 1;',
  '.env': 'CLAVE=secreta\n',
  'README.md': '# tienda\n',
});

describe('scanComponent', () => {
  it('arma el índice y el mapa: carpetas, exports, imports locales, rutas y tablas', async () => {
    const repo = makeRepo(tienda());
    const result = await scanComponent({ cwd: repo.dir, nombre: 'tienda-api', now: () => Date.UTC(2026, 10, 1, 12, 0) });

    expect(result.commit).toBe(repo.git('rev-parse', 'HEAD').trim());
    expect(result.indice).toContain('# Mapa de tienda-api');
    expect(result.indice).toContain('- src/: 4 archivos');
    expect(result.indice).toContain('Lenguajes: ');
    expect(result.indice).toContain('## Rutas: 3');
    expect(result.indice).toContain('## Tablas SQL: 2');
    expect(result.indice).toContain('src/carrito.ts (2)'); // lo importan main.ts y cobro.ts

    expect(result.mapa).toContain('- src/main.ts — ');
    expect(result.mapa).toMatch(/src\/main\.ts — \d+ líneas · exporta arrancar · usa src\/pagos\/cobro\.ts, src\/carrito\.ts/);
    expect(result.mapa).toContain('exporta Carrito, TOPE, Linea');
    expect(result.mapa).toContain('- GET /pedidos/:id — src/pagos/cobro.ts');
    expect(result.mapa).toContain('- POST /cobros — src/pagos/cobro.ts');
    expect(result.mapa).toContain('- GET /stock — app/rutas.php');
    expect(result.mapa).toContain('- pedidos — db/esquema.sql');
    expect(result.mapa).toContain('- lineas — db/esquema.sql');
    expect(result.mapa).toContain('app/rutas.php — ');
    expect(result.mapa).toContain('usa app/helpers.php'); // require __DIR__ . '/helpers.php'
    expect(result.mapa).toContain('- package.json: tienda-api');
    expect(result.mapa).toContain('scripts: dev, test');
    expect(result.mapa).toContain('generado 2026-11-01 12:00 UTC');
  });

  it('deja afuera dependencias, locks y secretos, y los archivos nuevos sin commit sí entran', async () => {
    const repo = makeRepo(tienda());
    repo.write('src/nuevo.ts', 'export const nuevo = 1;\n');
    const { mapa, archivos } = await scanComponent({ cwd: repo.dir, nombre: 'tienda-api' });

    expect(mapa).not.toContain('node_modules');
    expect(mapa).not.toContain('package-lock.json');
    expect(mapa).not.toContain('.env');
    expect(mapa).not.toContain('secreta');
    expect(mapa).toContain('src/nuevo.ts');
    expect(archivos).toBe(10); // 11 de la lista de arriba menos node_modules, lock y .env, más el nuevo (README incluido)
  });

  it('no sigue enlaces simbólicos: ni los lee ni los lista', async () => {
    const repo = makeRepo({ 'src/a.ts': 'export const a = 1;\n' });
    repo.write('afuera.txt', 'export const robado = 1;\n');
    symlinkSync(join(repo.dir, 'afuera.txt'), join(repo.dir, 'src/enlace.ts'));
    repo.git('add', '-A');

    const { mapa } = await scanComponent({ cwd: repo.dir, nombre: 'x' });
    expect(mapa).toContain('src/a.ts');
    expect(mapa).not.toContain('enlace.ts');
    expect(mapa).not.toContain('robado');
  });

  it('un repo sin commits igual se escanea (commit null)', async () => {
    const repo = makeRepo({ 'a.ts': 'export const a = 1;\n' }, { commit: false });
    repo.git('add', '-A');
    const result = await scanComponent({ cwd: repo.dir, nombre: 'x' });
    expect(result.commit).toBeNull();
    expect(result.mapa).toContain('- a.ts — ');
  });

  it('una carpeta que no es un repositorio da error en vez de un mapa vacío', async () => {
    await expect(scanComponent({ cwd: '/tmp/aisd-no-existe-xyz', nombre: 'x' })).rejects.toThrow();
  });

  it('el índice respeta su tope y el mapa completo también', async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 400; i++) files[`modulo${i}/archivo-con-nombre-largo-${i}.ts`] = `export const valor${i} = ${i};\nexport function f${i}() {}\n`;
    const repo = makeRepo(files);
    const { indice, mapa } = await scanComponent({ cwd: repo.dir, nombre: 'grande' });
    expect(indice.length).toBeLessThanOrEqual(3_000);
    expect(mapa.length).toBeLessThanOrEqual(150_000);
    expect(indice).toContain('- modulo');
  });
});

describe('scanComponent: descripciones', () => {
  const largo = (extra: string) => `${extra}\nexport const a = 1;\nexport const b = 2;\nexport const c = 3;\nexport const d = 4;\nexport const e = 5;\n`;
  const files = (): Record<string, string> => ({
    'src/main.ts': largo("import { util } from './util';"),
    'src/util.ts': largo('// utilidades'),
    'src/otro.ts': largo('// otro'),
    'src/corto.ts': 'export const x = 1;\n',
    'db/esquema.sql': 'CREATE TABLE a (id int);\nCREATE TABLE b (id int);\nCREATE TABLE c (id int);\nCREATE TABLE d (id int);\nCREATE TABLE e (id int);\n',
  });
  const answer = (descripciones: Record<string, string>) => async (_files?: DescribeCandidate[]): Promise<DescribeResult> => ({ descripciones: new Map(Object.entries(descripciones)) });

  it('pide solo los archivos de código con suficiente cuerpo, primero los más importados, y los muestra en el mapa y en el índice', async () => {
    const repo = makeRepo(files());
    const asked: DescribeCandidate[][] = [];
    const result = await scanComponent({
      cwd: repo.dir,
      nombre: 'x',
      describe: async (list) => {
        asked.push(list);
        return { descripciones: new Map(list.map((f) => [f.path, `Describe ${f.path}`])) };
      },
    });

    expect(asked).toHaveLength(1);
    expect(asked[0]!.map((f) => f.path)).toEqual(['src/util.ts', 'src/main.ts', 'src/otro.ts']); // util lo importa main; sin corto.ts ni el .sql
    expect(Object.keys(result.descripciones).sort()).toEqual(['src/main.ts', 'src/otro.ts', 'src/util.ts']);
    expect(result.mapa).toContain('- src/util.ts — Describe src/util.ts — ');
    expect(result.mapa).toContain('- src/corto.ts — 2 líneas'); // sin descripción
    expect(result.indice).toContain('- src/util.ts (1) — Describe src/util.ts');
  });

  it('reutiliza lo descripto si el contenido no cambió (aunque cambie de ruta) y vuelve a pedir lo que cambió', async () => {
    const repo = makeRepo(files());
    const first = await scanComponent({ cwd: repo.dir, nombre: 'x', describe: answer({ 'src/main.ts': 'M', 'src/util.ts': 'U', 'src/otro.ts': 'O' }) });

    repo.git('mv', 'src/otro.ts', 'src/renombrado.ts'); // mismo contenido, otra ruta
    repo.write('src/util.ts', largo('// utilidades, ahora distintas'));
    const describe = vi.fn(answer({ 'src/util.ts': 'U2' }));
    const second = await scanComponent({ cwd: repo.dir, nombre: 'x', descripciones: first.descripciones, describe });

    expect(describe).toHaveBeenCalledTimes(1);
    expect(describe.mock.calls[0]![0]!.map((f: DescribeCandidate) => f.path)).toEqual(['src/util.ts']);
    expect(second.descripciones['src/renombrado.ts']?.d).toBe('O');
    expect(second.descripciones['src/main.ts']?.d).toBe('M');
    expect(second.descripciones['src/util.ts']?.d).toBe('U2');
    expect(second.descripciones['src/otro.ts']).toBeUndefined(); // la ruta que ya no existe se olvida
  });

  it('sin función para describir solo reutiliza lo anterior y nunca pide nada nuevo', async () => {
    const repo = makeRepo(files());
    const first = await scanComponent({ cwd: repo.dir, nombre: 'x', describe: answer({ 'src/main.ts': 'M' }) });
    repo.write('src/nuevo.ts', largo('// nuevo'));
    const second = await scanComponent({ cwd: repo.dir, nombre: 'x', descripciones: first.descripciones });
    expect(Object.keys(second.descripciones)).toEqual(['src/main.ts']);
    expect(second.mapa).toContain('- src/nuevo.ts — ');
  });

  it('si no describieron todo, el mapa sale igual y el aviso se informa', async () => {
    const repo = makeRepo(files());
    const result = await scanComponent({ cwd: repo.dir, nombre: 'x', describe: async () => ({ descripciones: new Map([['src/main.ts', 'M']]), aviso: 'cortado' }) });
    expect(result.aviso).toBe('cortado');
    expect(result.descripciones['src/main.ts']?.d).toBe('M');
    expect(result.mapa).toContain('src/otro.ts');
  });

  it('readExcerpt lee archivos regulares y devuelve vacío para lo que no existe', async () => {
    const repo = makeRepo({ 'a.ts': 'export const a = 1;\n' });
    expect(await readExcerpt(repo.dir, 'a.ts')).toContain('export const a');
    expect(await readExcerpt(repo.dir, 'no-esta.ts')).toBe('');
  });
});

describe('resolveLocal', () => {
  const files = new Set(['src/a.ts', 'src/b/index.ts', 'src/c.tsx', 'lib/x.php', 'pkg/__init__.py']);

  it('resuelve extensiones, el .js de TypeScript y carpetas con index', () => {
    expect(resolveLocal('src/main.ts', './a', files)).toBe('src/a.ts');
    expect(resolveLocal('src/main.ts', './a.js', files)).toBe('src/a.ts');
    expect(resolveLocal('src/main.ts', './b', files)).toBe('src/b/index.ts');
    expect(resolveLocal('src/main.ts', './c', files)).toBe('src/c.tsx');
    expect(resolveLocal('lib/y.php', './x.php', files)).toBe('lib/x.php');
    expect(resolveLocal('x.py', './pkg', files)).toBe('pkg/__init__.py');
  });

  it('lo que no existe o sale del componente es null', () => {
    expect(resolveLocal('src/main.ts', './nada', files)).toBeNull();
    expect(resolveLocal('src/main.ts', '../../afuera', files)).toBeNull();
  });
});
