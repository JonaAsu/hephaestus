import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from 'node:fs';

/**
 * Los datos del tablero (prompts, respuestas, diffs, adjuntos) son de una sola persona: archivos 0600 y carpetas 0700.
 * También corrige los que ya existían. Un disco que no admite permisos (red, exFAT) no impide arrancar.
 */
const restrict = (path: string, mode: number): void => {
  try {
    chmodSync(path, mode);
  } catch {
    // sin permisos POSIX o de otro dueño: queda como está
  }
};

export function privateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  restrict(path, 0o700);
}

/** Cierra una carpeta si existe (con ella cerrada, lo de adentro tampoco se alcanza). */
export function restrictDir(path: string): void {
  if (existsSync(path)) restrict(path, 0o700);
}

/** Restringe un archivo si existe. */
export function restrictFile(path: string): void {
  if (existsSync(path)) restrict(path, 0o600);
}

/** Deja el archivo creado y restringido ANTES de que otro lo abra: SQLite le copia los permisos a su `-wal` y `-shm`. */
export function privateFile(path: string): void {
  closeSync(openSync(path, 'a', 0o600));
  restrict(path, 0o600);
}
