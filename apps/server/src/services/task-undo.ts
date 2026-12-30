import { existsSync } from 'node:fs';
import { NotFoundError, type RunChanges, type Task, type UndoPreview, type UndoResult, type UnitOfWork } from '@aisd/core';
import type { ActiveRuns } from './active-runs';
import { ConflictError } from './errors';
import { isFinishedCurrentRun } from './execution-runs';
import { applyTreeDiff } from './git';
import type { RunArtifacts } from './run-artifacts';
import type { WorktreeService } from './worktrees';

interface Step {
  runId: string;
  raiz: string;
  base: string;
  despues: string;
  archivos: string[];
}

/**
 * «Deshacer los cambios» de una tarea: devuelve los archivos que cambió su ejecución actual a como estaban antes,
 * aplicando AL REVÉS la diferencia exacta de cada run (sus fotos de antes y después), del último al primero. Nunca
 * pisa trabajo ajeno: si un archivo cambió después (la persona, otra tarea), git rechaza ese parche y no se toca.
 * Solo escribe archivos del árbol de trabajo; un commit que ya se haya hecho en una rama queda como está.
 */
export class TaskUndoService {
  constructor(
    private readonly deps: {
      uow: UnitOfWork;
      active: ActiveRuns;
      artifacts?: RunArtifacts;
      worktrees?: Pick<WorktreeService, 'projectRoot'>;
      now?: () => number;
    },
  ) {}

  private async requireTask(taskId: string): Promise<Task> {
    const task = await this.deps.uow.repos.tasks.get(taskId);
    if (task === null) throw new NotFoundError('tarea', taskId);
    return task;
  }

  /** Qué se desharía, del run más nuevo al más viejo, y por qué no se puede si no se puede. */
  private async plan(task: Task): Promise<{ steps: Step[]; motivo: string | null }> {
    const { uow, artifacts } = this.deps;
    if (artifacts === undefined) return { steps: [], motivo: 'Este servidor no guarda los cambios de las ejecuciones.' };
    const steps: Step[] = [];
    let viejos = false;
    let enCopia = false;
    for (const run of [...(await uow.repos.runs.listByTask(task.id))].reverse()) {
      if (!isFinishedCurrentRun(run)) continue;
      const cambios: RunChanges | null = await artifacts.load(run.id);
      if (cambios === null || cambios.repos.length === 0 || cambios.deshechoAt !== undefined) continue;
      for (const repo of cambios.repos) {
        if (repo.base === undefined || repo.despues === undefined) {
          viejos = true;
          continue;
        }
        // Un run aislado midió en su copia: aplicada, los cambios están en el proyecto; si no, se descarta la copia.
        const copia = await this.deps.worktrees?.projectRoot(task.id, repo.raiz);
        if (copia !== null && copia !== undefined && !copia.aplicada) {
          enCopia = true;
          continue;
        }
        const raiz = copia?.aplicada === true ? copia.raiz : repo.raiz;
        if (!existsSync(raiz)) continue;
        steps.push({ runId: run.id, raiz, base: repo.base, despues: repo.despues, archivos: repo.archivos.map((a) => a.ruta) });
      }
    }
    const motivo =
      steps.length > 0
        ? null
        : enCopia
          ? 'Los cambios están en la copia de trabajo de la tarea: para deshacerlos, descartá la copia.'
          : viejos
            ? 'Esta tarea se ejecutó con una versión anterior, que no guardaba lo necesario para deshacer.'
            : 'La tarea no dejó cambios para deshacer.';
    return { steps, motivo };
  }

  async preview(taskId: string): Promise<UndoPreview> {
    const task = await this.requireTask(taskId);
    const { steps, motivo } = await this.plan(task);
    const byRaiz = new Map<string, Set<string>>();
    for (const step of steps) {
      const files = byRaiz.get(step.raiz) ?? new Set<string>();
      for (const ruta of step.archivos) files.add(ruta);
      byRaiz.set(step.raiz, files);
    }
    return { disponible: steps.length > 0, motivo, repos: [...byRaiz].map(([raiz, files]) => ({ raiz, archivos: [...files].sort() })) };
  }

  async undo(taskId: string): Promise<UndoResult> {
    const task = await this.requireTask(taskId);
    if (task.archivadaAt !== null) throw new ConflictError('La tarea está archivada: desarchivala antes de deshacer sus cambios.');
    if (!['revision', 'hecha', 'fallida'].includes(task.estado)) throw new ConflictError(`Solo se deshacen los cambios de una tarea en Revisión, Hecha o Fallida (esta está "${task.estado}").`);
    if (this.deps.active.projects().has(task.projectId)) throw new ConflictError('Hay un run en curso en este proyecto: esperá a que termine para deshacer.');
    const { steps, motivo } = await this.plan(task);
    if (steps.length === 0) throw new ConflictError(motivo ?? 'La tarea no dejó cambios para deshacer.');

    const now = (this.deps.now ?? Date.now)();
    const hechos: UndoResult['repos'] = [];
    const cerrados = new Set<string>();
    for (const [index, step] of steps.entries()) {
      try {
        // Al revés: de cómo quedó después del run a cómo estaba antes.
        await applyTreeDiff(step.raiz, step.despues, step.base);
      } catch (error) {
        const detalle = (error instanceof Error ? error.message : String(error)).slice(0, 600);
        const previos = hechos.length === 0 ? 'No se tocó nada.' : `Ya se deshicieron: ${hechos.map((h) => h.raiz).join(', ')}.`;
        throw new ConflictError(`No se pudo deshacer en ${step.raiz}: algún archivo cambió después de la tarea (o las fotos de ese momento ya no están en el repositorio). ${previos} Detalle: ${detalle}`);
      }
      hechos.push({ raiz: step.raiz, archivos: step.archivos.length });
      // El run queda marcado cuando ya no le queda ningún repositorio por deshacer.
      if (!steps.slice(index + 1).some((s) => s.runId === step.runId) && !cerrados.has(step.runId)) {
        cerrados.add(step.runId);
        await this.deps.artifacts!.markUndone(step.runId, now);
      }
    }
    return { repos: hechos };
  }
}
