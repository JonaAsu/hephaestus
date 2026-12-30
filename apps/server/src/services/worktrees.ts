import { lstat, mkdir, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, join, relative, sep } from 'node:path';
import { NotFoundError, type IsolatedState, type Logger, type ProjectComponent, type Task, type UnitOfWork } from '@aisd/core';
import type { ActiveRuns } from './active-runs';
import { ConflictError, ValidationError } from './errors';
import { addWorktree, applyTreeDiff, findRepoRoot, ignoredPaths, removeWorktree, snapshotWorkingTree, treeChanges } from './git';

const RECORD_FILE = 'copia.json';

/** Una copia de trabajo de la tarea: el repositorio del proyecto, dónde quedó su copia y la foto de cuando se creó. */
export interface TaskWorktree {
  /** Raíz del repositorio en la carpeta del proyecto. */
  raiz: string;
  /** Raíz de la copia de trabajo. */
  ruta: string;
  /** Árbol git de la copia recién creada: contra él se mide lo que cambió la tarea. */
  base: string;
}

interface Record_ {
  copias: TaskWorktree[];
  /** Los cambios ya se llevaron a la carpeta del proyecto: la copia no existe más y la tarea sigue ahí. */
  aplicada: boolean;
}

/** Nombres de la lista del ajuste (`node_modules, vendor`): sin vacíos, sin rutas que salgan de la carpeta. */
export function parseLinkNames(value: string): string[] {
  return [...new Set(value.split(/[,\n]/).map((name) => name.trim().replace(/\/+$/, '')))].filter((name) => name !== '' && !name.startsWith('/') && !name.split('/').includes('..') && !name.startsWith('-'));
}

const inside = (dir: string, path: string): boolean => path === dir || path.startsWith(dir + sep);

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Copias de trabajo de las tareas «aisladas» (`tasks.aislar`): cada tarea corre en un `git worktree` propio de cada
 * repositorio que toca, parado en el commit del momento, en `<raíz>/<taskId>/`. La carpeta del proyecto no cambia
 * hasta que una persona APLICA los cambios (o los descarta). Lo que la tarea necesita y git ignora (dependencias
 * instaladas, `.env`) no viaja en un worktree: los nombres del ajuste `aislarEnlaces` se enlazan a los del proyecto.
 */
export class WorktreeService {
  constructor(
    private readonly deps: {
      uow: UnitOfWork;
      active: ActiveRuns;
      logger: Logger;
      /** Dónde viven las copias; sin esto (base en memoria) las tareas aisladas no se pueden ejecutar. */
      root?: string;
      /** Nombres a enlazar (ajuste `aislarEnlaces`). */
      linkNames?: () => Promise<string>;
    },
  ) {}

  private dirFor(taskId: string): string | null {
    // El id llega de la base, pero arma una ruta que después se borra: solo caracteres de un id.
    return this.deps.root === undefined || !/^[\w-]+$/.test(taskId) ? null : join(this.deps.root, taskId);
  }

  private async read(taskId: string): Promise<Record_ | null> {
    const dir = this.dirFor(taskId);
    if (dir === null) return null;
    try {
      const parsed = JSON.parse(await readFile(join(dir, RECORD_FILE), 'utf8')) as Record_;
      return Array.isArray(parsed.copias) ? { copias: parsed.copias, aplicada: parsed.aplicada === true } : null;
    } catch {
      return null;
    }
  }

  private async write(taskId: string, record: Record_): Promise<void> {
    const dir = this.dirFor(taskId)!;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, RECORD_FILE), JSON.stringify(record, null, 2));
  }

  /** ¿La tarea corre en su copia? No si no lo pidió o si sus cambios ya se aplicaron (desde ahí sigue en el proyecto). */
  async isIsolated(task: Pick<Task, 'id' | 'aislar'>): Promise<boolean> {
    return task.aislar && (await this.read(task.id))?.aplicada !== true;
  }

  /** Las copias que la tarea tiene hoy en disco (vacío si no tiene o ya se aplicaron). */
  async current(taskId: string): Promise<TaskWorktree[]> {
    const record = await this.read(taskId);
    return record === null || record.aplicada ? [] : record.copias;
  }

  /**
   * Deja lista la copia de cada repositorio de estos componentes (crea las que falten) y devuelve los componentes con
   * su carpeta dentro de la copia. Lanza si no hay dónde crearlas o si un componente no está en un repositorio git.
   * `conCambios`: la copia nueva arranca con lo que hoy hay en la carpeta del proyecto, commiteado o no (las tareas de
   * un plan construyen sobre las anteriores). Sin eso, arranca en el último commit.
   */
  async prepare(task: Pick<Task, 'id'>, components: readonly ProjectComponent[], options: { conCambios?: boolean } = {}): Promise<{ copias: TaskWorktree[]; components: ProjectComponent[] }> {
    const dir = this.dirFor(task.id);
    if (dir === null) throw new ValidationError('Las copias de trabajo no están disponibles con la base en memoria.');
    if (components.length === 0) throw new ValidationError('El proyecto no tiene componentes: una tarea aislada necesita al menos uno con repositorio git.');

    const record = (await this.read(task.id)) ?? { copias: [], aplicada: false };
    // Una copia que alguien borró a mano se vuelve a crear (su registro ya no sirve).
    const copias: TaskWorktree[] = [];
    for (const copia of record.copias) if (await exists(copia.ruta)) copias.push(copia);

    const located: Array<{ component: ProjectComponent; raiz: string; rel: string }> = [];
    for (const component of components) {
      const raiz = await findRepoRoot(component.cwd);
      if (raiz === null) throw new ValidationError(`El componente «${component.nombre}» no está en un repositorio git: una tarea aislada necesita uno (quitale «Aislar» o sacá ese componente).`);
      const rel = relative(await realpath(raiz), await realpath(component.cwd));
      located.push({ component, raiz, rel });
    }

    const links = parseLinkNames((await this.deps.linkNames?.()) ?? '');
    for (const raiz of [...new Set(located.map((l) => l.raiz))]) {
      if (copias.some((c) => c.raiz === raiz)) continue;
      await mkdir(dir, { recursive: true });
      // Ruta real (sin enlaces en el camino): es la que git informa después como raíz de la copia.
      const ruta = join(await realpath(dir), `${copias.length + 1}-${basename(raiz).replace(/[^\w.-]+/g, '_') || 'repo'}`);
      // Restos de una copia anterior en esa ruta (registro perdido): se limpian antes de crearla.
      await removeWorktree(raiz, ruta);
      try {
        await addWorktree(raiz, ruta);
      } catch (error) {
        throw new ValidationError(`No se pudo crear la copia de trabajo de ${raiz}: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (options.conCambios === true) {
        // Se comparan dos fotos iguales (omiten secretos y submódulos en ambos lados): esos archivos no figuran como borrados.
        const [limpia, actual] = [await snapshotWorkingTree(ruta), await snapshotWorkingTree(raiz)];
        await applyTreeDiff(ruta, limpia.arbol, actual.arbol);
      }
      for (const { rel } of located.filter((l) => l.raiz === raiz)) await this.link(join(raiz, rel), join(ruta, rel), links);
      // La foto base se toma DESPUÉS de enlazar: un enlace que el repo no ignore (p. ej. `vendor/` solo ignora
      // carpetas) queda en la base y no aparece como cambio de la tarea.
      copias.push({ raiz, ruta, base: (await snapshotWorkingTree(ruta)).arbol });
      await this.write(task.id, { copias, aplicada: false });
    }
    await this.write(task.id, { copias, aplicada: false });

    const byRaiz = new Map(copias.map((c) => [c.raiz, c]));
    return {
      copias,
      components: located.map(({ component, raiz, rel }) => ({ ...component, cwd: join(byRaiz.get(raiz)!.ruta, rel) })),
    };
  }

  /** Enlaza en la copia lo que el proyecto tiene, git ignora y la copia no trae (dependencias instaladas, `.env`). */
  private async link(from: string, to: string, names: readonly string[]): Promise<void> {
    if (names.length === 0 || !(await exists(to))) return;
    const ignored = await ignoredPaths(from, names);
    for (const name of names) {
      if (!ignored.has(name) || !(await exists(join(from, name))) || (await exists(join(to, name)))) continue;
      await mkdir(join(to, name, '..'), { recursive: true }).catch(() => undefined);
      await symlink(join(from, name), join(to, name)).catch((error: unknown) => this.deps.logger.warn({ err: error, name }, 'no se pudo enlazar en la copia de trabajo'));
    }
  }

  /** ¿Esta carpeta está dentro de alguna copia de la tarea? (una sesión solo se continúa si nació ahí). */
  async owns(taskId: string, cwd: string): Promise<boolean> {
    return (await this.current(taskId)).some((c) => inside(c.ruta, cwd));
  }

  /** Raíz del proyecto que corresponde a la raíz de una copia de la tarea, exista todavía o ya se haya aplicado. */
  async projectRoot(taskId: string, raiz: string): Promise<{ raiz: string; aplicada: boolean } | null> {
    const record = await this.read(taskId);
    const copia = record?.copias.find((c) => c.ruta === raiz);
    return record === null || copia === undefined ? null : { raiz: copia.raiz, aplicada: record.aplicada };
  }

  private async requireTask(taskId: string): Promise<Task> {
    const task = await this.deps.uow.repos.tasks.get(taskId);
    if (task === null) throw new NotFoundError('tarea', taskId);
    return task;
  }

  /** Lo que la copia tiene de distinto contra el momento en que se creó, por repositorio. */
  async state(taskId: string): Promise<IsolatedState> {
    const task = await this.requireTask(taskId);
    const record = await this.read(taskId);
    if (record === null) return { aislar: task.aislar, estado: 'sin-copia', repos: [] };
    if (record.aplicada) return { aislar: task.aislar, estado: 'aplicada', repos: record.copias.map((c) => ({ raiz: c.raiz, ruta: c.ruta, archivos: [] })) };
    const repos: IsolatedState['repos'] = [];
    for (const copia of record.copias) {
      if (!(await exists(copia.ruta))) continue;
      const archivos = await treeChanges(copia.ruta, copia.base, (await snapshotWorkingTree(copia.ruta)).arbol).catch(() => []);
      repos.push({ raiz: copia.raiz, ruta: copia.ruta, archivos });
    }
    return { aislar: task.aislar, estado: repos.length === 0 ? 'sin-copia' : 'activa', repos };
  }

  private async assertIdle(task: Task): Promise<void> {
    if (task.estado === 'encolada' || task.estado === 'ejecutando' || this.deps.active.findByTask(task.id) !== undefined) {
      throw new ConflictError('La tarea está en la cola o ejecutándose: esperá a que termine.');
    }
  }

  /**
   * Lleva los cambios de la copia a la carpeta del proyecto y quita la copia. Todo o nada por repositorio: si un
   * archivo cambió también en el proyecto, git rechaza el parche y no se toca nada. Desde acá la tarea sigue en la
   * carpeta del proyecto (pedirle cambios ya no crea otra copia).
   */
  async apply(taskId: string): Promise<IsolatedState> {
    const task = await this.requireTask(taskId);
    await this.assertIdle(task);
    const record = await this.read(taskId);
    if (record === null || record.aplicada || record.copias.length === 0) throw new ConflictError('La tarea no tiene una copia de trabajo con cambios para aplicar.');
    // Con un run en marcha en la carpeta del proyecto, sus archivos pueden estar a medio escribir.
    if (this.deps.active.projects().has(task.projectId)) throw new ConflictError('Hay un run en curso en la carpeta del proyecto: esperá a que termine para aplicar los cambios.');

    // Primero se comprueba que TODOS los repositorios aceptan su parche; recién después se escribe.
    const plan: Array<{ copia: TaskWorktree; arbol: string }> = [];
    for (const copia of record.copias) {
      if (!(await exists(copia.ruta))) continue;
      plan.push({ copia, arbol: (await snapshotWorkingTree(copia.ruta)).arbol });
    }
    const hechos: string[] = [];
    for (const { copia, arbol } of plan) {
      try {
        await applyTreeDiff(copia.raiz, copia.base, arbol);
        hechos.push(copia.raiz);
      } catch (error) {
        const detalle = error instanceof Error ? error.message : String(error);
        const previos = hechos.length === 0 ? '' : ` (ya se aplicaron los de: ${hechos.join(', ')})`;
        throw new ConflictError(`Los cambios no entran limpios en ${copia.raiz}: algún archivo cambió también en la carpeta del proyecto. No se tocó nada de ese repositorio${previos}. Detalle: ${detalle.slice(0, 600)}`);
      }
    }
    for (const { copia } of plan) await removeWorktree(copia.raiz, copia.ruta);
    await this.write(taskId, { copias: record.copias, aplicada: true });
    return this.state(taskId);
  }

  /** Quita la copia y lo que tenía (sin aplicar nada). Con la tarea en marcha se rechaza. */
  async discard(taskId: string): Promise<IsolatedState> {
    const task = await this.requireTask(taskId);
    await this.assertIdle(task);
    await this.drop(taskId);
    return this.state(taskId);
  }

  /** Quita las copias de tareas que ya no están (o quedaron archivadas por la retención). Devuelve cuántas. */
  async prune(): Promise<number> {
    if (this.deps.root === undefined) return 0;
    const names = await readdir(this.deps.root).catch(() => [] as string[]);
    let removed = 0;
    for (const name of names) {
      const task = await this.deps.uow.repos.tasks.get(name).catch(() => null);
      if (task !== null && task.archivadaAt === null) continue;
      await this.drop(name);
      removed++;
    }
    return removed;
  }

  /** Borra copias y registro sin validar el estado de la tarea (empezar de nuevo, archivar, eliminar). Nunca lanza. */
  async drop(taskId: string): Promise<void> {
    const dir = this.dirFor(taskId);
    if (dir === null) return;
    try {
      const record = await this.read(taskId);
      const real = await realpath(dir).catch(() => dir);
      for (const copia of record?.copias ?? []) if (inside(real, copia.ruta) || inside(dir, copia.ruta)) await removeWorktree(copia.raiz, copia.ruta);
      await rm(dir, { recursive: true, force: true });
    } catch (error) {
      this.deps.logger.warn({ err: error, taskId }, 'no se pudo quitar la copia de trabajo de la tarea');
    }
  }
}
