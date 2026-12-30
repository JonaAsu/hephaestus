import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '../../..');
const privacy = join(repoRoot, 'scripts/check-privacy.mjs');
const exportScript = join(repoRoot, 'scripts/export-public.sh');

/** Un repositorio git mínimo con los archivos dados (versionados) y un seeds.json local (sin versionar). */
function fixture(files: Record<string, string>, local: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'aisd-privacy-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
  git('init', '-q');
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  writeFileSync(join(dir, '.gitignore'), 'seeds.json\n.privacy-denylist\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  // Como en el repo real: los archivos locales con tus términos están gitignoreados.
  writeFileSync(join(dir, '.gitignore'), 'seeds.json\n.privacy-denylist\n');
  for (const [rel, content] of Object.entries(local)) writeFileSync(join(dir, rel), content);
  return dir;
}

const run = (dir: string, ...extra: string[]) => spawnSync('node', [privacy, '--root', dir, ...extra], { encoding: 'utf8' });

// Los textos sensibles se arman por partes para que ESTE archivo no dispare la revisión del propio repositorio.
const home = ['', 'Users', 'persona', 'proyectos'].join('/');
const ip = ['192', '168', '1', '40'].join('.');
const mail = ['alguien', 'empresa.com'].join('@');
const key = `sk-${'q'.repeat(30)}`;
const pk = `-----BEGIN ${'PRIVATE'} KEY-----`;

describe('check-privacy', () => {
  it('un árbol limpio pasa', () => {
    const r = run(fixture({ 'a.txt': 'hola\nsolo texto genérico /Users/x/proyecto y user@example.com\n' }));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('privacidad OK');
  });

  it.each([
    ['una ruta de home personal', `ruta ${home}/api`, 'ruta de home'],
    ['una IP privada', `host ${ip}`, 'IP privada'],
    ['un email real', `contacto ${mail}`, 'email'],
    ['una clave con forma de secreto', `API=${key}`, 'clave con forma'],
    ['una clave privada', pk, 'clave privada'],
  ])('detecta %s', (_name, content, rule) => {
    const r = run(fixture({ 'conf.txt': content }));
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(rule);
    expect(r.stderr).toContain('conf.txt');
  });

  it('las claves obviamente falsas de los tests no cuentan', () => {
    expect(run(fixture({ 't.txt': `k = sk-FAKE${'a'.repeat(30)} y AKIAIOSFODNN7EXAMPLE` })).status).toBe(0);
  });

  it('bloquea los nombres de TUS proyectos (seeds.json local) aunque el repo no los nombre', () => {
    const seeds = JSON.stringify({ dominios: [{ nombre: 'Interno', proyectos: [{ nombre: 'proyecto-secreto', componentes: [{ nombre: 'api-secreta', tipo: 'api', cwd: '/x/y/carpeta-privada' }] }] }] });
    const dir = fixture({ 'doc.md': 'trabajo en proyecto-secreto y en la carpeta-privada\n', 'ok.md': 'nada raro\n' }, { 'seeds.json': seeds });
    const r = run(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/término local\] proyecto-secreto/);
    expect(r.stderr).toMatch(/término local\] carpeta-privada/);
    expect(r.stderr).not.toContain('ok.md');
  });

  it('respeta límites de palabra (un término dentro de otra palabra no coincide) y es insensible a mayúsculas', () => {
    const dir = fixture({ 'a.md': 'PROYECTO-SECRETO en mayúsculas\nsuperproyecto-secretoso no cuenta\n' }, { '.privacy-denylist': '# comentario\nproyecto-secreto\n' });
    const r = run(dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('1: [término local] PROYECTO-SECRETO');
    expect(r.stderr).not.toContain('2:');
  });

  it('--terms-from lee los términos de otro directorio (el export no los trae)', () => {
    const terms = fixture({ 'x.txt': 'x' }, { '.privacy-denylist': 'palabra-prohibida\n' });
    const dir = fixture({ 'a.md': 'aquí está la palabra-prohibida\n' });
    expect(run(dir).status).toBe(0); // sin términos, no la conoce
    expect(run(dir, '--terms-from', terms).status).toBe(1);
  });

  it('los términos de una sola palabra común ("api", "web") no se bloquean', () => {
    const seeds = JSON.stringify({ dominios: [{ nombre: 'Trabajo', proyectos: [{ nombre: 'api', componentes: [{ nombre: 'web', tipo: 'front', cwd: '/x/app' }] }] }] });
    expect(run(fixture({ 'a.md': 'la api y la web y una app\n' }, { 'seeds.json': seeds })).status).toBe(0);
  });
});

describe('export-public.sh', () => {
  it('exporta HEAD como un repositorio de un solo commit con tag, y falla si el árbol tiene datos sensibles', () => {
    // El script vive en el repo real: se prueba contra una copia mínima con su propio package.json y scripts.
    const dir = fixture({
      'package.json': JSON.stringify({ name: 'x', version: '9.9.9' }),
      'README.md': 'limpio\n',
      'scripts/check-privacy.mjs': execFileSync('cat', [privacy], { encoding: 'utf8' }),
      'scripts/export-public.sh': execFileSync('cat', [exportScript], { encoding: 'utf8' }),
    });
    const exec = (dest: string) => spawnSync('bash', ['scripts/export-public.sh', dest], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });

    const dest = join(mkdtempSync(join(tmpdir(), 'aisd-pub-')), 'out');
    const ok = exec(dest);
    expect(ok.status, ok.stderr).toBe(0);
    expect(execFileSync('git', ['rev-list', '--count', 'HEAD'], { cwd: dest, encoding: 'utf8' }).trim()).toBe('1');
    expect(execFileSync('git', ['tag'], { cwd: dest, encoding: 'utf8' }).trim()).toBe('v9.9.9');

    // No pisa una carpeta con contenido.
    expect(exec(dest).status).toBe(1);
  });
});

describe('setup.mjs', () => {
  const setup = join(repoRoot, 'scripts/setup.mjs');
  const examples = ['.env.example', 'agents.example.json', 'seeds.example.json'];

  it('copia los ejemplos que faltan y NUNCA pisa un archivo existente', () => {
    const dir = fixture(Object.fromEntries(examples.map((f) => [f, `ejemplo de ${f}\n`])));
    writeFileSync(join(dir, 'agents.json'), 'MI CONFIGURACION');
    const r = spawnSync('node', [setup, '--root', dir], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('+ .env creado');
    expect(r.stdout).toContain('+ seeds.json creado');
    expect(r.stdout).toContain('= agents.json ya existe');
    expect(readFileSync(join(dir, 'agents.json'), 'utf8')).toBe('MI CONFIGURACION');
    expect(readFileSync(join(dir, 'seeds.json'), 'utf8')).toContain('ejemplo de seeds.example.json');
    // Idempotente: una segunda corrida no cambia nada.
    expect(spawnSync('node', [setup, '--root', dir], { encoding: 'utf8' }).stdout).not.toContain('creado');
  });

  it('si falta un ejemplo lo dice y sale con error', () => {
    const r = spawnSync('node', [setup, '--root', fixture({ '.env.example': 'x\n' })], { encoding: 'utf8' });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('falta agents.example.json');
  });
});
