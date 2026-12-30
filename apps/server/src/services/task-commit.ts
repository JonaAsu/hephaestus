import { existsSync } from 'node:fs';
import { NotFoundError, type CommitPreview, type CommitRequest, type CommitResult, type Settings, type Task, type UnitOfWork } from '@aisd/core';
import type { ActiveRuns } from './active-runs';
import { ConflictError, ValidationError } from './errors';
import { isFinishedCurrentRun } from './execution-runs';
import { branchTip, commitPathsToBranch, readGitIdentity, type GitIdentity } from './git';
import type { RunArtifacts } from './run-artifacts';
import type { SettingsService } from './settings-service';
import type { TaskService } from './task-service';
import type { WorktreeService } from './worktrees';

/** Tope del mensaje de commit que se acepta desde el diálogo. */
export const MAX_COMMIT_MESSAGE = 10_000;

/** Título → trozo de nombre de rama: sin acentos, minúsculas, guiones; nunca vacío. */
export function slug(text: string, max = 40): string {
  const clean = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  // Al recortar, no se deja una palabra partida (salvo que sea la única).
  const head = clean.slice(0, max);
  const cut = clean.length <= max || clean[max] === '-' ? head : head.replace(/-[^-]*$/, '') || head;
  return cut === '' ? 'tarea' : cut;
}

/** Reemplaza {variable} por su valor; una variable desconocida queda tal cual (se ve en la vista previa). */
export function renderPattern(pattern: string, vars: Readonly<Record<string, string>>): string {
  return pattern.replace(/\{([a-z]+)\}/g, (whole, name: string) => vars[name] ?? whole);
}

export function parseAuthor(value: string): GitIdentity | null {
  const match = /^(.+?) <([^<>\s]+)>$/.exec(value.trim());
  return match === null ? null : { nombre: match[1]!, email: match[2]! };
}

const fecha = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
};

/** Lo que la ejecución actual de la tarea cambió, por repositorio (la ruta → su último estado). */
interface TaskChanges {
  repos: Map<string, Map<string, string>>;
  /** Respuesta final del último run que cambió archivos. */
  resumen: string;
  agente: string;
}

/**
 * Guarda el trabajo de una tarea en una rama de git: un commit por repositorio con SOLO los archivos que cambió la
 * tarea (los runs de su ejecución actual), armado sin checkout (`commitPathsToBranch`). Nombre de rama, mensaje y
 * autor salen de los ajustes `git*`; la persona los ve y los puede cambiar en el diálogo antes de confirmar.
 */
export class TaskCommitService {
  constructor(
    private readonly deps: {
      uow: UnitOfWork;
      artifacts?: RunArtifacts;
      settings: SettingsService;
      active: ActiveRuns;
      taskService: TaskService;
      /** Copias de trabajo: una tarea aislada commitea desde su copia o, ya aplicada, desde la carpeta del proyecto. */
      worktrees?: Pick<WorktreeService, 'projectRoot'>;
      now?: () => number;
    },
  ) {}

  async preview(taskId: string): Promise<CommitPreview> {
    const task = await this.requireTask(taskId);
    const settings = await this.deps.settings.get();
    const [changes, previous, project] = await Promise.all([this.changesOf(taskId), this.deps.uow.repos.taskCommits.listByTask(taskId), this.deps.uow.repos.projects.get(task.projectId)]);
    const now = (this.deps.now ?? Date.now)();
    const vars = {
      titulo: task.titulo,
      tarea: slug(task.titulo),
      id: task.id.replace(/-/g, '').slice(-8),
      proyecto: slug(project?.nombre ?? 'proyecto'),
      agente: changes.agente,
      fecha: fecha(now),
    };
    const configured = settings.gitAutor.trim() === '' ? null : parseAuthor(settings.gitAutor);

    const repos: CommitPreview['repos'] = [];
    for (const [raiz, files] of changes.repos) {
      const own = [...previous].reverse().find((c) => c.raiz === raiz);
      const rama = own?.rama ?? renderPattern(settings.gitRama, vars);
      const identity = configured ?? (await readGitIdentity(raiz));
      repos.push({
        raiz,
        rama,
        ramaExiste: (await branchTip(raiz, rama)) !== null,
        ramaDeLaTarea: own !== undefined,
        mensaje: this.message(settings, task, vars, changes),
        autor: identity === null ? null : `${identity.nombre} <${identity.email}>`,
        archivos: [...files].map(([ruta, estado]) => ({ ruta, estado })).sort((a, b) => a.ruta.localeCompare(b.ruta)),
      });
    }
    return { modo: settings.gitCommit as CommitPreview['modo'], repos, commits: previous };
  }

  async commit(taskId: string, request: CommitRequest): Promise<CommitResult> {
    const task = await this.requireTask(taskId);
    const settings = await this.deps.settings.get();
    if (settings.gitCommit === '') throw new ConflictError('Los commits en rama están apagados: se activan en Configuración → Integraciones → Git.');
    if (task.estado !== 'revision' && task.estado !== 'hecha') throw new ConflictError(`Solo se commitea una tarea en Revisión o Hecha (esta está "${task.estado}").`);
    // Con un run del proyecto en marcha, los archivos pueden estar a medio escribir.
    if (this.deps.active.projects().has(task.projectId)) throw new ConflictError('Hay un run en curso en este proyecto: esperá a que termine para commitear.');
    if (request.repos.length === 0) throw new ValidationError('Elegí al menos un repositorio.');

    const preview = await this.preview(taskId);
    const byRaiz = new Map(preview.repos.map((r) => [r.raiz, r]));
    const configured = settings.gitAutor.trim() === '' ? null : parseAuthor(settings.gitAutor);

    // Todo se valida antes de commitear nada.
    const plan = await Promise.all(
      request.repos.map(async (pedido) => {
        const repo = byRaiz.get(pedido.raiz);
        if (repo === undefined) throw new ValidationError(`${pedido.raiz} no es un repositorio con cambios de esta tarea.`);
        const rama = pedido.rama.trim();
        const mensaje = pedido.mensaje.trim();
        if (rama === '') throw new ValidationError('El nombre de la rama no puede estar vacío.');
        if (mensaje === '') throw new ValidationError('El mensaje del commit no puede estar vacío.');
        if (mensaje.length > MAX_COMMIT_MESSAGE) throw new ValidationError(`El mensaje no puede superar ${MAX_COMMIT_MESSAGE} caracteres.`);
        const allowed = new Set(repo.archivos.map((a) => a.ruta));
        const rutas = [...new Set(pedido.rutas)];
        if (rutas.length === 0) throw new ValidationError(`Elegí al menos un archivo de ${repo.raiz}.`);
        const ajena = rutas.find((r) => !allowed.has(r));
        if (ajena !== undefined) throw new ValidationError(`${ajena} no es un archivo que haya cambiado esta tarea.`);
        const propia = preview.commits.some((c) => c.raiz === repo.raiz && c.rama === rama);
        if (!propia && (await branchTip(repo.raiz, rama)) !== null) throw new ConflictError(`La rama «${rama}» ya existe y no es de esta tarea: elegí otro nombre.`);
        const autor = configured ?? (await readGitIdentity(repo.raiz));
        if (autor === null) throw new ValidationError(`git no tiene nombre o email configurado en ${repo.raiz}: configuralos (git config user.name / user.email) o elegí un autor en Configuración → Git.`);
        return { raiz: repo.raiz, rama, mensaje, rutas, autor, continuar: propia };
      }),
    );

    const hechos: CommitResult['commits'] = [];
    for (const item of plan) {
      let result;
      try {
        result = await commitPathsToBranch(item);
      } catch (error) {
        const detalle = error instanceof Error ? error.message : String(error);
        const previos = hechos.length === 0 ? '' : ` (ya quedó guardado en: ${hechos.map((h) => `${h.rama} de ${h.raiz}`).join(', ')})`;
        throw new ConflictError(`No se pudo commitear en ${item.raiz}: ${detalle}${previos}`);
      }
      if (result === null) {
        hechos.push({ raiz: item.raiz, rama: item.rama, commit: null, archivos: item.rutas });
        continue;
      }
      await this.deps.uow.repos.taskCommits.add({ taskId, raiz: item.raiz, rama: item.rama, commit: result.commit, archivos: item.rutas });
      hechos.push({ raiz: item.raiz, rama: item.rama, commit: result.commit, archivos: item.rutas });
    }

    const updated = request.aprobar === true && task.estado === 'revision' ? await this.deps.taskService.transition(taskId, 'hecha') : task;
    return { task: updated, commits: hechos };
  }

  private message(settings: Settings, task: Task, vars: Readonly<Record<string, string>>, changes: TaskChanges): string {
    const asunto = renderPattern(settings.gitAsunto, vars).trim() || task.titulo;
    const descripcion = (task.promptMejorado ?? task.descripcion).trim();
    const cuerpo =
      settings.gitCuerpo === 'resumen'
        ? changes.resumen
        : settings.gitCuerpo === 'descripcion'
          ? descripcion
          : settings.gitCuerpo === 'ambos'
            ? [descripcion, changes.resumen].filter((p) => p !== '').join('\n\n')
            : '';
    const pie = renderPattern(settings.gitPie, vars).trim();
    return [asunto, cuerpo.trim(), pie].filter((p) => p !== '').join('\n\n');
  }

  private async changesOf(taskId: string): Promise<TaskChanges> {
    const { uow, artifacts } = this.deps;
    const repos = new Map<string, Map<string, string>>();
    let resumen = '';
    let agente = '';
    if (artifacts === undefined) return { repos, resumen, agente };
    for (const run of await uow.repos.runs.listByTask(taskId)) {
      if (!isFinishedCurrentRun(run)) continue;
      const cambios = await artifacts.load(run.id);
      if (cambios === null || cambios.repos.length === 0 || cambios.deshechoAt !== undefined) continue;
      for (const repo of cambios.repos) {
        // Un run aislado midió sus cambios en la copia: aplicada, los archivos ya están en el proyecto (misma ruta
        // relativa); descartada, ese trabajo no existe más y no hay qué commitear.
        const copia = await this.deps.worktrees?.projectRoot(taskId, repo.raiz);
        const raiz = copia?.aplicada === true ? copia.raiz : repo.raiz;
        if (!existsSync(raiz)) continue;
        const files = repos.get(raiz) ?? new Map<string, string>();
        for (const archivo of repo.archivos) {
          // Un renombre ("viejo → nuevo") es borrar el viejo y agregar el nuevo.
          const [viejo, nuevo] = archivo.ruta.split(' → ');
          if (nuevo !== undefined) {
            files.set(viejo!, 'D');
            files.set(nuevo, 'A');
          } else files.set(archivo.ruta, archivo.estado);
        }
        repos.set(raiz, files);
      }
      resumen = run.resumen ?? resumen;
      agente = run.agentId;
    }
    return { repos, resumen, agente };
  }

  private async requireTask(id: string): Promise<Task> {
    const task = await this.deps.uow.repos.tasks.get(id);
    if (task === null) throw new NotFoundError('tarea', id);
    return task;
  }
}
