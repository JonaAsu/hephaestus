/**
 * `pnpm backup [carpeta] [--keep N]`: copia consistente de la base de datos (con el servidor corriendo o no).
 * Por defecto la copia va a `<carpeta de la base>/backups` y se conservan las 10 últimas.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { backupDatabase } from './db/backup';
import { homeDir } from './paths';

const baseDir = homeDir();

/** Lee DATABASE_URL del `.env` si existe (sin dependencias): el mismo valor que usa el servidor. */
function databaseUrl(): string {
  const fromEnv = process.env['DATABASE_URL'];
  if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
  const file = join(baseDir, '.env');
  if (existsSync(file)) {
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      const match = /^\s*DATABASE_URL\s*=\s*(.*?)\s*$/.exec(line);
      if (match?.[1]) return match[1].replace(/^["']|["']$/g, '');
    }
  }
  return './data/dashboard.db';
}

const args = process.argv.slice(2);
const keepIndex = args.indexOf('--keep');
const keep = keepIndex >= 0 ? Number(args[keepIndex + 1]) : 10;
const positional = args.filter((a, i) => !a.startsWith('--') && i !== keepIndex + 1);

const db = resolve(baseDir, databaseUrl());
const dest = positional[0] === undefined ? join(dirname(db), 'backups') : resolve(process.cwd(), positional[0]);

try {
  const result = await backupDatabase(db, dest, { keep });
  console.log(`Copia creada: ${result.path} (${(result.bytes / 1024).toFixed(0)} KB)`);
  if (result.pruned.length > 0) console.log(`Copias antiguas eliminadas: ${result.pruned.length}`);
} catch (error) {
  console.error(`No se pudo respaldar: ${(error as Error).message}`);
  process.exit(1);
}
