import { chmodSync, mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backupDatabase } from './db/backup';
import { openDatabase } from './db/open';
import { privateDir } from './private-files';

const modeOf = (path: string): string => (statSync(path).mode & 0o777).toString(8);
const tmp = (): string => mkdtempSync(join(tmpdir(), 'aisd-permisos-'));

describe('permisos de los datos', () => {
  it('la base, su WAL y sus copias solo las lee su dueño', async () => {
    const dir = tmp();
    const url = join(dir, 'datos', 'tablero.db');
    const db = openDatabase({ driver: 'sqlite', url });
    try {
      const files = readdirSync(join(dir, 'datos'));
      expect(files).toContain('tablero.db-wal');
      for (const file of files) expect([file, modeOf(join(dir, 'datos', file))]).toEqual([file, '600']);
      expect(modeOf(join(dir, 'datos'))).toBe('700');
      const copy = await backupDatabase(url, join(dir, 'copias'));
      expect(modeOf(copy.path)).toBe('600');
    } finally {
      db.close();
    }
  });

  it('una base que ya existía con permisos abiertos se corrige; su carpeta, que puede ser compartida, no se toca', () => {
    const dir = tmp();
    chmodSync(dir, 0o755);
    const url = join(dir, 'tablero.db');
    openDatabase({ driver: 'sqlite', url }).close();
    chmodSync(url, 0o644);
    writeFileSync(`${url}.bak`, 'x', { mode: 0o644 });
    openDatabase({ driver: 'sqlite', url }).close();
    expect([modeOf(url), modeOf(`${url}.bak`), modeOf(dir)]).toEqual(['600', '600', '755']);
  });

  it('privateDir crea la carpeta cerrada y cierra la que ya estaba', () => {
    const dir = tmp();
    mkdirSync(join(dir, 'vieja'), { mode: 0o755 });
    for (const name of ['vieja', 'nueva']) {
      privateDir(join(dir, name));
      expect(modeOf(join(dir, name))).toBe('700');
    }
  });
});
