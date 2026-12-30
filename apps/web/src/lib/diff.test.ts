import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from './diff';

const PATCH = [
  '# ===== repositorio: /x/projects/Interno/tienda =====',
  'diff --git a/src/a.txt b/src/a.txt',
  'index 1111111..2222222 100644',
  '--- a/src/a.txt',
  '+++ b/src/a.txt',
  '@@ -1,2 +1,2 @@',
  ' uno',
  '-dos',
  '+tres',
  '\\ No newline at end of file',
  'diff --git a/nuevo.txt b/nuevo.txt',
  'new file mode 100644',
  'index 0000000..3333333',
  '--- /dev/null',
  '+++ b/nuevo.txt',
  '@@ -0,0 +1 @@',
  '+hola',
  'diff --git a/viejo.txt b/viejo.txt',
  'deleted file mode 100644',
  '--- a/viejo.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-adiós',
  '# ===== repositorio: /x/projects/Interno/api-tienda =====',
  'diff --git a/logo.png b/logo.png',
  'index 4444444..5555555 100644',
  'Binary files a/logo.png and b/logo.png differ',
  'diff --git a/x.ts b/y.ts',
  'similarity index 90%',
  'rename from x.ts',
  'rename to y.ts',
  '',
].join('\n');

describe('parseUnifiedDiff', () => {
  const files = parseUnifiedDiff(PATCH);

  it('separa por archivo y recuerda el repositorio de cada uno', () => {
    expect(files.map((f) => [f.repo, f.path, f.status])).toEqual([
      ['/x/projects/Interno/tienda', 'src/a.txt', 'modificado'],
      ['/x/projects/Interno/tienda', 'nuevo.txt', 'nuevo'],
      ['/x/projects/Interno/tienda', 'viejo.txt', 'borrado'],
      ['/x/projects/Interno/api-tienda', 'logo.png', 'modificado'],
      ['/x/projects/Interno/api-tienda', 'y.ts', 'renombrado'],
    ]);
  });

  it('cuenta líneas agregadas y quitadas sin contar los encabezados --- / +++', () => {
    expect(files.map((f) => [f.added, f.removed])).toEqual([
      [1, 1],
      [1, 0],
      [0, 1],
      [0, 0],
      [0, 0],
    ]);
  });

  it('clasifica cada línea para colorearla', () => {
    expect(files[0]!.lines.map((l) => l.kind)).toEqual(['hunk', 'ctx', 'del', 'add', 'meta']);
    expect(files[0]!.lines[3]).toEqual({ kind: 'add', text: '+tres' });
  });

  it('marca binarios y renombres', () => {
    expect(files[3]!.binary).toBe(true);
    expect(files[4]).toMatchObject({ oldPath: 'x.ts', path: 'y.ts' });
  });

  it('un diff vacío o recortado antes del primer archivo no rompe nada', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
    expect(parseUnifiedDiff('@@ -1 +1 @@\n+suelta')).toEqual([]);
    // Sin encabezado de repositorio (diffs de otra fuente), el repo queda en null.
    expect(parseUnifiedDiff('diff --git a/a b/a\n@@ -1 +1 @@\n-x\n+y')[0]).toMatchObject({ repo: null, added: 1, removed: 1 });
  });
});
