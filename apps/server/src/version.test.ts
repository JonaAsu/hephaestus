import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readVersion } from './version';

const root = resolve(import.meta.dirname, '../../..');

describe('readVersion', () => {
  it('lee la versión del package.json raíz', () => {
    expect(readVersion(root)).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('todos los paquetes del monorepo tienen la misma versión que la raíz (nada se desalinea)', () => {
    const version = readVersion(root);
    for (const rel of ['apps/server', 'apps/web', 'packages/core', 'packages/adapters']) {
      expect(JSON.parse(readFileSync(join(root, rel, 'package.json'), 'utf8')).version, rel).toBe(version);
    }
  });

  it('la versión más reciente del CHANGELOG coincide con la del proyecto', () => {
    const latest = /^## \[(\d+\.\d+\.\d+)\]/m.exec(readFileSync(join(root, 'CHANGELOG.md'), 'utf8'))![1];
    expect(latest).toBe(readVersion(root));
  });

  it('rechaza un package.json sin versión válida', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aisd-ver-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x' }));
    expect(() => readVersion(dir)).toThrow(/versión válida/);
  });
});
