import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { openDatabase } from './open';
import { backupDatabase, backupFileName } from './backup';

const tmp = () => mkdtempSync(join(tmpdir(), 'aisd-backup-'));

async function realDb() {
  const dir = tmp();
  const url = join(dir, 'dashboard.db');
  const db = openDatabase({ driver: 'sqlite', url });
  const domain = await db.uow.repos.domains.create({ nombre: 'Trabajo', color: '#123456' });
  await db.uow.repos.projects.create({ domainId: domain.id, nombre: 'tienda' });
  return { dir, url, db };
}

describe('backupFileName', () => {
  it('usa hora local y ordena cronológicamente como texto', () => {
    expect(backupFileName(new Date(2026, 9, 22, 4, 5, 6))).toBe('dashboard-20261022-040506.db');
    expect(backupFileName(new Date(2026, 0, 2, 3, 4, 5)) < backupFileName(new Date(2026, 9, 1, 0, 0, 0))).toBe(true);
  });
});

describe('backupDatabase', () => {
  it('la copia es una base válida con TODOS los datos, hecha con el servidor abierto (modo WAL)', async () => {
    const { dir, url, db } = await realDb();
    const result = await backupDatabase(url, join(dir, 'backups'), { now: new Date(2026, 9, 22, 1, 2, 3) });
    expect(result.path.endsWith('dashboard-20261022-010203.db')).toBe(true);
    expect(result.bytes).toBeGreaterThan(0);

    const copy = new Database(result.path, { readonly: true });
    expect(copy.prepare('select nombre from projects').all()).toEqual([{ nombre: 'tienda' }]);
    expect(copy.prepare('pragma integrity_check').get()).toEqual({ integrity_check: 'ok' });
    copy.close();
    db.close();
  });

  it('lo escrito DESPUÉS del backup no aparece en la copia', async () => {
    const { dir, url, db } = await realDb();
    const result = await backupDatabase(url, join(dir, 'b'));
    const domain = (await db.uow.repos.domains.list())[0]!;
    await db.uow.repos.projects.create({ domainId: domain.id, nombre: 'posterior' });
    const copy = new Database(result.path, { readonly: true });
    expect(copy.prepare('select count(*) as n from projects').get()).toEqual({ n: 1 });
    copy.close();
    db.close();
  });

  it('conserva solo las N más recientes y no toca archivos ajenos', async () => {
    const { dir, url, db } = await realDb();
    const dest = join(dir, 'b');
    for (let i = 1; i <= 4; i++) await backupDatabase(url, dest, { keep: 3, now: new Date(2026, 0, i, 12, 0, 0) });
    writeFileSync(join(dest, 'notas-mias.txt'), 'no me borres');
    const last = await backupDatabase(url, dest, { keep: 3, now: new Date(2026, 0, 5, 12, 0, 0) });

    expect(readdirSync(dest).sort()).toEqual(['dashboard-20260103-120000.db', 'dashboard-20260104-120000.db', 'dashboard-20260105-120000.db', 'notas-mias.txt']);
    expect(last.pruned).toHaveLength(1);
    db.close();
  });

  it('nunca pisa una copia existente', async () => {
    const { dir, url, db } = await realDb();
    const when = new Date(2026, 5, 1, 1, 1, 1);
    await backupDatabase(url, join(dir, 'b'), { now: when });
    await expect(backupDatabase(url, join(dir, 'b'), { now: when })).rejects.toThrow(/Ya existe una copia/);
    db.close();
  });

  it('rechaza una base en memoria, una inexistente y un keep inválido', async () => {
    await expect(backupDatabase(':memory:', tmp())).rejects.toThrow(/memoria/);
    await expect(backupDatabase(join(tmp(), 'no-existe.db'), tmp())).rejects.toThrow(/No existe/);
    const { dir, url, db } = await realDb();
    await expect(backupDatabase(url, dir, { keep: 0 })).rejects.toThrow(/keep/);
    expect(existsSync(join(dir, 'dashboard.db'))).toBe(true);
    db.close();
  });
});
