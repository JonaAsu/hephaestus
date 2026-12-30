import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { privateFile } from '../private-files';

const BACKUP_NAME = /^dashboard-\d{8}-\d{6}\.db$/;

export interface BackupResult {
  path: string;
  bytes: number;
  /** Copias viejas que se borraron para respetar `keep`. */
  pruned: string[];
}

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** `dashboard-AAAAMMDD-HHMMSS.db` en hora local: ordena cronológicamente como texto. */
export function backupFileName(now: Date): string {
  return `dashboard-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.db`;
}

/**
 * Copia CONSISTENTE de la base, incluso con el servidor corriendo (usa la API de backup en línea de SQLite: copia
 * páginas con la base en uso y respeta el WAL; copiar el archivo a mano a mitad de una escritura puede dejarlo roto).
 * Nunca pisa una copia existente y conserva solo las `keep` más recientes de la carpeta (solo toca archivos con el
 * nombre de sus propias copias).
 */
export async function backupDatabase(dbPath: string, destDir: string, options: { now?: Date; keep?: number } = {}): Promise<BackupResult> {
  if (dbPath === ':memory:') throw new Error('Una base en memoria no se puede respaldar.');
  const source = resolve(dbPath);
  if (!existsSync(source)) throw new Error(`No existe la base de datos: ${source}`);
  const keep = options.keep ?? 10;
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep debe ser un entero mayor o igual que 1.');

  const dir = resolve(destDir);
  if (dir === dirname(source) && basename(source).match(BACKUP_NAME)) throw new Error('El destino no puede ser la carpeta de la propia base si se llama como una copia.');
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const target = join(dir, backupFileName(options.now ?? new Date()));
  if (existsSync(target)) throw new Error(`Ya existe una copia con ese nombre: ${target} (esperá un segundo y repetí).`);

  const db = new Database(source, { readonly: true, fileMustExist: true });
  try {
    privateFile(target);
    await db.backup(target);
  } finally {
    db.close();
  }

  const copies = readdirSync(dir).filter((name) => BACKUP_NAME.test(name)).sort();
  const pruned = copies.slice(0, Math.max(0, copies.length - keep));
  for (const name of pruned) rmSync(join(dir, name), { force: true });
  return { path: target, bytes: statSync(target).size, pruned: pruned.map((name) => join(dir, name)) };
}
