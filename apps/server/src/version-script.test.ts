import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = join(resolve(import.meta.dirname, '../../..'), 'scripts/version.mjs');

const CHANGELOG = (unreleased: string, latest = '1.2.3') =>
  `# Changelog\n\n## [Unreleased]\n${unreleased}\n## [${latest}] - 2026-01-01\n\n### Added\n- algo\n`;

/** Un monorepo mínimo: raíz + un app + un package, todos en la versión dada. */
function fixture(version: string, changelog: string, appVersion = version): string {
  const dir = mkdtempSync(join(tmpdir(), 'aisd-version-'));
  const pkg = (path: string, v: string) => {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'package.json'), `{\n  "name": "x",\n  "version": "${v}",\n  "private": true\n}\n`);
  };
  pkg(dir, version);
  pkg(join(dir, 'apps', 'srv'), appVersion);
  pkg(join(dir, 'packages', 'core'), version);
  writeFileSync(join(dir, 'CHANGELOG.md'), changelog);
  return dir;
}

const run = (dir: string, ...args: string[]) => spawnSync('node', [script, '--root', dir, '--date', '2026-10-28', ...args], { encoding: 'utf8' });
const versionOf = (file: string) => (JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version;

describe('version.mjs --check', () => {
  it('pasa con todo alineado', () => {
    expect(run(fixture('1.2.3', CHANGELOG('\n### Added\n- nuevo\n')), '--check').status).toBe(0);
  });

  it('falla si un workspace tiene otra versión', () => {
    const r = run(fixture('1.2.3', CHANGELOG(''), '1.0.0'), '--check');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('apps/srv/package.json');
  });

  it('falla si el CHANGELOG no cerró la versión del package.json', () => {
    const r = run(fixture('1.3.0', CHANGELOG('')), '--check');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('1.2.3');
  });
});

describe('version.mjs patch|minor|major', () => {
  it.each([
    ['patch', '1.2.4'],
    ['minor', '1.3.0'],
    ['major', '2.0.0'],
  ])('%s sube a %s en todos los package.json y cierra [Unreleased]', (kind, next) => {
    const dir = fixture('1.2.3', CHANGELOG('\n### Fixed\n- un bug\n'));
    expect(run(dir, kind).status).toBe(0);
    for (const file of ['package.json', 'apps/srv/package.json', 'packages/core/package.json']) expect(versionOf(join(dir, file))).toBe(next);
    const changelog = readFileSync(join(dir, 'CHANGELOG.md'), 'utf8');
    expect(changelog).toMatch(new RegExp(`## \\[Unreleased\\]\\n\\n## \\[${next.replaceAll('.', '\\.')}\\] - 2026-10-28\\n\\n### Fixed\\n- un bug`));
    expect(run(dir, '--check').status).toBe(0);
  });

  it('se niega con [Unreleased] vacío', () => {
    const dir = fixture('1.2.3', CHANGELOG('\n'));
    const r = run(dir, 'minor');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('vacío');
    expect(versionOf(join(dir, 'package.json'))).toBe('1.2.3');
  });

  it('se niega si el árbol ya está desalineado', () => {
    const dir = fixture('1.2.3', CHANGELOG('\n- x\n'), '0.9.0');
    expect(run(dir, 'patch').status).toBe(1);
    expect(versionOf(join(dir, 'package.json'))).toBe('1.2.3');
  });
});
