import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Dónde está cada cosa. En el repo, la app (código, migraciones, UI) y los datos del usuario (`.env`, `agents.json`,
 * `data/`) comparten la raíz. En una versión compilada (`pnpm release`) la app vive en su carpeta (`AISD_APP_DIR`, la
 * fija el lanzador) y los datos en `AISD_HOME`, así actualizar la versión no toca nada tuyo.
 * Las rutas NO se deducen del archivo que llama: dentro de un bundle todos los módulos son el mismo archivo.
 */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const bundled = (): string | undefined => {
  const dir = process.env['AISD_APP_DIR'];
  return dir === undefined || dir === '' ? undefined : resolve(dir);
};

/** Raíz de la app: ahí están el `package.json` (la versión), las migraciones y la UI compilada. */
export const appDir = (): string => bundled() ?? REPO_ROOT;

/** Raíz de los datos del usuario: las rutas relativas del `.env` se resuelven contra esta. */
export const homeDir = (): string => {
  const home = process.env['AISD_HOME'];
  return home === undefined || home === '' ? appDir() : resolve(home);
};

export const sqliteMigrationsDir = (): string => {
  const app = bundled();
  return app === undefined ? join(REPO_ROOT, 'apps/server/drizzle') : join(app, 'migrations/sqlite');
};

export const pgMigrationsDir = (): string => {
  const app = bundled();
  return app === undefined ? join(REPO_ROOT, 'apps/server/drizzle-pg') : join(app, 'migrations/pg');
};
