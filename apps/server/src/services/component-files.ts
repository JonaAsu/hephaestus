import { open, readdir, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, sep } from 'node:path';
import { NotFoundError, redactSecrets, type ComponentDirEntry, type ComponentDirListing, type ComponentDocList, type ComponentFileView, type ComponentGitBranch, type ComponentGitChange, type ComponentGitDiff, type ComponentGitStatus, type GitChangeEstado, type ProjectComponent, type UnitOfWork } from '@aisd/core';
import { ValidationError } from './errors';
import { branchState, commitDiff, commitFiles, findRepoRoot, ignoredPaths, listBranches, listRepoFiles, recentCommits, SECRET_PATH, workingChanges, workingDiff, type WorkingChange } from './git';

/** Lo máximo que se devuelve de un archivo: más que esto no se lee en pantalla y no vale la pena mandarlo. */
const MAX_FILE_BYTES = 512 * 1024;
const MAX_ENTRIES = 2_000;
const MAX_DOCS = 1_000;
/** Sin git no hay `.gitignore` que consultar: lo que nunca interesa se oculta por nombre. */
const NOISE_DIRS = new Set(['node_modules', 'vendor', 'dist', 'build', 'coverage', 'target', '.next', '.cache', '.venv', '__pycache__']);
const WALK_MAX_DEPTH = 8;
const GIT_MAX_COMMITS = 30;
const GIT_MAX_BRANCHES = 200;
const GIT_MAX_DIFF_CHARS = 1024 * 1024;
const GIT_MAX_PATHS = 500;
const COMMIT_HASH = /^[0-9a-f]{7,64}$/;

/** Lo que no se muestra nunca, ni pidiéndolo por su ruta: el repo por dentro, carpetas de secretos y archivos con pinta de secreto. */
const HIDDEN_DIR = /(^|\/)(\.git|\.ssh|\.aws|\.gnupg|secrets?)(\/|$)/i;
const isHidden = (ruta: string): boolean => ruta !== '' && (HIDDEN_DIR.test(ruta) || SECRET_PATH.test(ruta));

const DOC_EXT = new Set(['.md', '.mdx', '.markdown', '.rst', '.adoc', '.txt']);
const DOC_NAME = /(^|\/)(readme|changelog|contributing|license|licence|authors|notice)$/i;
const isDoc = (ruta: string): boolean => DOC_EXT.has(extname(ruta).toLowerCase()) || DOC_NAME.test(ruta);
const isMarkdown = (ruta: string): boolean => ['.md', '.mdx', '.markdown'].includes(extname(ruta).toLowerCase());

const CONFLICTOS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);
function estadoOf({ x, y }: WorkingChange): GitChangeEstado {
  if (CONFLICTOS.has(`${x}${y}`)) return 'conflicto';
  if (x === '?' || x === 'A') return 'nuevo';
  if (x === 'R' || y === 'R' || x === 'C' || y === 'C') return 'renombrado';
  if (x === 'D' || y === 'D') return 'eliminado';
  return 'modificado';
}

const byName = (a: string, b: string): number => a.localeCompare(b, 'es', { sensitivity: 'base' });

/**
 * Lectura en vivo de las carpetas de los componentes, para el explorador de Proyectos → Componentes. Solo lectura y
 * encerrada en la carpeta del componente: una ruta con `..` o un enlace simbólico que sale de ella se rechaza. Lo que
 * el repo ignora tampoco se muestra (ahí suele vivir la configuración con credenciales) y el contenido pasa por el
 * redactor de secretos, como todo lo que llega a la UI.
 */
export class ComponentFilesService {
  constructor(private readonly deps: { uow: UnitOfWork; secrets?: () => readonly string[] }) {}

  async list(projectId: string, componentId: string, ruta: string): Promise<ComponentDirListing> {
    const { root, target, rel } = await this.resolve(projectId, componentId, ruta);
    if (!(await stat(target)).isDirectory()) throw new ValidationError(`«${ruta}» no es una carpeta`);

    const inRepo = (await findRepoRoot(root)) !== null;
    const dirents = (await readdir(target, { withFileTypes: true })).sort((a, b) => byName(a.name, b.name));
    const visible = dirents.filter((d) => !isHidden(join(rel, d.name)) && (inRepo || !NOISE_DIRS.has(d.name)));
    const ignored = inRepo ? await ignoredPaths(target, visible.map((d) => d.name)) : new Set<string>();

    const entradas: ComponentDirEntry[] = [];
    for (const dirent of visible) {
      if (entradas.length >= MAX_ENTRIES) break;
      if (ignored.has(dirent.name)) continue;
      const full = join(target, dirent.name);
      // Un enlace simbólico cuenta como lo que apunta, y solo si apunta adentro del componente.
      const real = await realpath(full).catch(() => null);
      if (real === null || !isInside(real, root) || isHidden(relative(root, real))) continue;
      const info = await stat(real).catch(() => null);
      if (info === null || (!info.isDirectory() && !info.isFile())) continue;
      entradas.push({ nombre: dirent.name, ruta: join(rel, dirent.name), tipo: info.isDirectory() ? 'carpeta' : 'archivo', tamano: info.isDirectory() ? null : info.size });
    }
    entradas.sort((a, b) => Number(b.tipo === 'carpeta') - Number(a.tipo === 'carpeta') || byName(a.nombre, b.nombre));
    return { ruta: rel, entradas, truncado: visible.length > MAX_ENTRIES };
  }

  async read(projectId: string, componentId: string, ruta: string): Promise<ComponentFileView> {
    const { root, target, rel } = await this.resolve(projectId, componentId, ruta);
    const info = await stat(target);
    if (!info.isFile()) throw new ValidationError(`«${ruta}» no es un archivo`);
    if ((await findRepoRoot(root)) !== null && (await ignoredPaths(root, [relative(root, target)])).size > 0) {
      throw new ValidationError(`«${ruta}» está ignorado por git y no se muestra: suele ser configuración con credenciales`);
    }

    const handle = await open(target, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(info.size, MAX_FILE_BYTES));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      const bytes = buffer.subarray(0, bytesRead);
      const binario = bytes.includes(0);
      return {
        ruta: rel,
        tamano: info.size,
        modificadoAt: info.mtimeMs,
        markdown: isMarkdown(rel),
        binario,
        truncado: info.size > MAX_FILE_BYTES,
        contenido: binario ? null : redactSecrets(bytes.toString('utf8'), this.deps.secrets?.() ?? []),
      };
    } finally {
      await handle.close();
    }
  }

  /**
   * Comprueba una ruta que alguien quiere señalar dentro del componente (los puntos de partida de un plan): que exista,
   * no salga de la carpeta ni sea algo que no se muestra. Devuelve la ruta normalizada y si es carpeta o archivo.
   */
  async reference(projectId: string, componentId: string, ruta: string): Promise<{ ruta: string; tipo: 'carpeta' | 'archivo' }> {
    const { target, rel } = await this.resolve(projectId, componentId, ruta);
    const info = await stat(target);
    return { ruta: rel.split(sep).join('/'), tipo: info.isDirectory() ? 'carpeta' : 'archivo' };
  }

  /** La documentación del componente en toda su profundidad: para llegar a un .md sin recorrer carpeta por carpeta. */
  async documents(projectId: string, componentId: string): Promise<ComponentDocList> {
    const { root } = await this.resolve(projectId, componentId, '');
    const files = (await findRepoRoot(root)) === null ? await walk(root) : await listRepoFiles(root);
    const docs = files.filter((path) => isDoc(path) && !isHidden(path)).sort(byName);
    return { rutas: docs.slice(0, MAX_DOCS), truncado: docs.length > MAX_DOCS };
  }

  /** El estado de git de la carpeta. Solo lectura: nunca toca el índice ni el árbol de trabajo. */
  async gitStatus(projectId: string, componentId: string): Promise<ComponentGitStatus> {
    const { root } = await this.resolve(projectId, componentId, '');
    if ((await findRepoRoot(root)) === null) return { repo: false, rama: null, adelante: null, atras: null, cambios: [], ocultos: 0, commits: [], ramas: [], ramasOmitidas: 0 };
    const [branch, changes, commits, branches] = await Promise.all([branchState(root), workingChanges(root), recentCommits(root, GIT_MAX_COMMITS), listBranches(root)]);
    const secrets = this.deps.secrets?.() ?? [];
    const visible = changes.filter((c) => !isHidden(c.ruta) && (c.rutaAnterior === null || !isHidden(c.rutaAnterior)));
    const cambios: ComponentGitChange[] = visible
      .map((c) => ({ ruta: c.ruta, rutaAnterior: c.rutaAnterior, estado: estadoOf(c), preparado: c.x !== ' ' && c.x !== '?' }))
      .sort((a, b) => byName(a.ruta, b.ruta));
    // Un repo recién creado tiene rama pero ninguna referencia todavía: la actual se lista igual.
    const todas: ComponentGitBranch[] = branch.rama !== null && !branches.some((b) => !b.remota && b.nombre === branch.rama) ? [{ nombre: branch.rama, actual: true, remota: false, fecha: null }, ...branches] : branches;
    const ramas = todas.slice(0, GIT_MAX_BRANCHES).map((b) => ({ ...b, nombre: redactSecrets(b.nombre, secrets) }));
    return {
      repo: true,
      ...branch,
      cambios,
      ocultos: changes.length - visible.length,
      commits: commits.map((c) => ({ ...c, mensaje: redactSecrets(c.mensaje, secrets) })),
      ramas,
      ramasOmitidas: todas.length - ramas.length,
    };
  }

  /** El diff de un cambio sin commitear. Solo de una ruta que `git status` lista: nada que no esté ahí, ni lo que se oculta. */
  async gitChange(projectId: string, componentId: string, ruta: string): Promise<ComponentGitDiff> {
    const { root } = await this.resolve(projectId, componentId, '');
    if ((await findRepoRoot(root)) === null) throw new ValidationError('Esta carpeta no está en un repositorio git');
    const change = (await workingChanges(root)).find((c) => c.ruta === ruta);
    if (change === undefined) throw new NotFoundError('cambio', ruta);
    if (isHidden(change.ruta) || (change.rutaAnterior !== null && isHidden(change.rutaAnterior))) throw new ValidationError(`«${ruta}» no se muestra: puede contener secretos`);
    return this.diffView(await workingDiff(root, { ruta: change.ruta, rutaAnterior: change.rutaAnterior, nuevo: change.x === '?' }));
  }

  /** El diff de un commit dentro de la carpeta del componente, sin los archivos que parecen secretos. */
  async gitCommit(projectId: string, componentId: string, hash: string): Promise<ComponentGitDiff> {
    const { root } = await this.resolve(projectId, componentId, '');
    if (!COMMIT_HASH.test(hash)) throw new ValidationError('Commit inválido');
    if ((await findRepoRoot(root)) === null) throw new ValidationError('Esta carpeta no está en un repositorio git');
    const files = await commitFiles(root, hash).catch(() => null);
    if (files === null) throw new NotFoundError('commit', hash);
    const paths = files.filter((path) => !isHidden(path));
    if (paths.length === 0) return { diff: '', truncado: false };
    const view = this.diffView(await commitDiff(root, hash, paths.slice(0, GIT_MAX_PATHS)));
    return paths.length > GIT_MAX_PATHS ? { ...view, truncado: true } : view;
  }

  private diffView(diff: string): ComponentGitDiff {
    return { diff: redactSecrets(diff.slice(0, GIT_MAX_DIFF_CHARS), this.deps.secrets?.() ?? []), truncado: diff.length > GIT_MAX_DIFF_CHARS };
  }

  private async component(projectId: string, componentId: string): Promise<ProjectComponent> {
    const components = await this.deps.uow.repos.components.listByProject(projectId);
    const component = components.find((c) => c.id === componentId);
    if (component === undefined) throw new NotFoundError('componente', componentId);
    return component;
  }

  private async resolve(projectId: string, componentId: string, ruta: string): Promise<{ root: string; target: string; rel: string }> {
    const component = await this.component(projectId, componentId);
    if (ruta.includes('\0') || isAbsolute(ruta) || ruta.split(/[\\/]/).includes('..')) throw new ValidationError('Ruta inválida: tiene que ser relativa a la carpeta del componente');
    const root = await realpath(component.cwd).catch(() => null);
    if (root === null) throw new ValidationError(`La carpeta ${component.cwd} no existe en esta máquina`);
    const target = await realpath(join(root, ruta)).catch(() => null);
    if (target === null) throw new NotFoundError('archivo', ruta);
    const rel = relative(root, target);
    if (!isInside(target, root)) throw new ValidationError('Ruta inválida: sale de la carpeta del componente');
    if (isHidden(ruta) || isHidden(rel)) throw new ValidationError(`«${ruta}» no se muestra: puede contener secretos`);
    return { root, target, rel };
  }
}

const isInside = (path: string, root: string): boolean => path === root || path.startsWith(`${root}${sep}`);

/** Los archivos de una carpeta sin git, con topes: nunca sigue enlaces simbólicos. */
async function walk(root: string): Promise<string[]> {
  const files: string[] = [];
  const pending: Array<{ dir: string; depth: number }> = [{ dir: '', depth: 0 }];
  while (pending.length > 0 && files.length < MAX_ENTRIES * 5) {
    const { dir, depth } = pending.pop()!;
    const dirents = await readdir(join(root, dir), { withFileTypes: true }).catch(() => []);
    for (const dirent of dirents) {
      const path = join(dir, dirent.name);
      if (dirent.isFile()) files.push(path);
      else if (dirent.isDirectory() && depth < WALK_MAX_DEPTH && !NOISE_DIRS.has(dirent.name) && !isHidden(path)) pending.push({ dir: path, depth: depth + 1 });
    }
  }
  return files;
}
