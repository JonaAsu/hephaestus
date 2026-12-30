/**
 * Un diff unificado de git (el `diff.patch` de un run) separado por archivo, para mostrarlo con colores. Función
 * pura: el texto llega ya redactado y recortado por el servidor, y se muestra siempre como TEXTO (nunca como HTML).
 */

export type DiffLineKind = 'add' | 'del' | 'ctx' | 'hunk' | 'meta';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
}

export interface DiffFile {
  /** Repositorio al que pertenece (del encabezado `# ===== repositorio: … =====`); null si el diff no lo trae. */
  repo: string | null;
  /** Ruta del archivo (la nueva si se renombró; la vieja si se borró). */
  path: string;
  /** Ruta anterior, solo si se renombró. */
  oldPath: string | null;
  status: 'nuevo' | 'borrado' | 'renombrado' | 'modificado';
  binary: boolean;
  added: number;
  removed: number;
  lines: DiffLine[];
}

const REPO_HEADER = /^# ===== repositorio: (.+) =====$/;
const FILE_HEADER = /^diff --git a\/(.+?) b\/(.+)$/;

export function parseUnifiedDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let repo: string | null = null;
  let current: DiffFile | null = null;
  let inHunk = false;

  for (const line of text.split('\n')) {
    const repoMatch = REPO_HEADER.exec(line);
    if (repoMatch) {
      repo = repoMatch[1]!;
      current = null;
      continue;
    }
    const fileMatch = FILE_HEADER.exec(line);
    if (fileMatch) {
      current = { repo, path: fileMatch[2]!, oldPath: null, status: 'modificado', binary: false, added: 0, removed: 0, lines: [] };
      files.push(current);
      inHunk = false;
      continue;
    }
    if (current === null) continue; // líneas sueltas antes del primer archivo (o un recorte a mitad de camino)

    if (line.startsWith('@@')) {
      inHunk = true;
      current.lines.push({ kind: 'hunk', text: line });
      continue;
    }
    if (!inHunk) {
      // Metadatos entre `diff --git` y el primer `@@`: modo, índice, renombres, binarios…
      if (line.startsWith('new file mode')) current.status = 'nuevo';
      else if (line.startsWith('deleted file mode')) current.status = 'borrado';
      else if (line.startsWith('rename from ')) {
        current.status = 'renombrado';
        current.oldPath = line.slice('rename from '.length);
      } else if (line.startsWith('Binary files') || line === 'GIT binary patch') current.binary = true;
      else if (line.startsWith('--- a/') && current.status === 'borrado') current.path = line.slice('--- a/'.length);
      // De los metadatos solo se muestran los que la persona necesita leer (no modos ni índices).
      if (line.startsWith('Binary files') || line.startsWith('rename ') || line.startsWith('similarity ')) current.lines.push({ kind: 'meta', text: line });
      continue;
    }
    if (line.startsWith('+')) {
      current.added++;
      current.lines.push({ kind: 'add', text: line });
    } else if (line.startsWith('-')) {
      current.removed++;
      current.lines.push({ kind: 'del', text: line });
    } else if (line.startsWith('\\')) {
      current.lines.push({ kind: 'meta', text: line }); // «\ No newline at end of file»
    } else if (line !== '' || current.lines.length > 0) {
      current.lines.push({ kind: 'ctx', text: line });
    }
  }
  // La línea vacía final del archivo no es contexto.
  for (const file of files) while (file.lines.at(-1)?.kind === 'ctx' && file.lines.at(-1)!.text === '') file.lines.pop();
  return files;
}
