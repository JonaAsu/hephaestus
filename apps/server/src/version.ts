import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Versión del proyecto: la única fuente es el `package.json` de la raíz (antes vivía duplicada en el código y se desalineaba). */
export function readVersion(baseDir: string): string {
  const pkg = JSON.parse(readFileSync(join(baseDir, 'package.json'), 'utf8')) as { version?: unknown };
  if (typeof pkg.version !== 'string' || !/^\d+\.\d+\.\d+/.test(pkg.version)) throw new Error('El package.json raíz no tiene una versión válida.');
  return pkg.version;
}
