import { LESSON_LIMITS, NotFoundError, cleanLesson, lessonsBlock, type Logger, type ProjectLesson, type UnitOfWork } from '@aisd/core';
import { ConflictError, ValidationError } from './errors';

const STORE_KEY = 'interno.lecciones';

type Store = Record<string, ProjectLesson[]>;

export interface LessonDeps {
  uow: UnitOfWork;
  logger: Logger;
  newId: () => string;
  now?: () => number;
}

/**
 * Lecciones por proyecto (ver `core/lessons.ts`). Son pocas y cortas: viven en un ajuste interno, por id de proyecto.
 * Las de un proyecto borrado se descartan la próxima vez que se guarda algo.
 */
export class LessonService {
  private readonly now: () => number;

  constructor(private readonly deps: LessonDeps) {
    this.now = deps.now ?? Date.now;
  }

  private async load(): Promise<Store> {
    const raw = await this.deps.uow.repos.settings.get(STORE_KEY);
    if (raw === null) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Store) : {};
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'no se pudieron leer las lecciones de los proyectos');
      return {};
    }
  }

  private async save(store: Store): Promise<void> {
    const alive = new Set((await this.deps.uow.repos.projects.list()).map((p) => p.id));
    const clean = Object.fromEntries(Object.entries(store).filter(([projectId, lessons]) => alive.has(projectId) && lessons.length > 0));
    await this.deps.uow.repos.settings.set(STORE_KEY, JSON.stringify(clean));
  }

  private async requireProject(projectId: string): Promise<void> {
    if ((await this.deps.uow.repos.projects.get(projectId)) === null) throw new NotFoundError('proyecto', projectId);
  }

  /** Las lecciones del proyecto, la más nueva primero. */
  async list(projectId: string): Promise<ProjectLesson[]> {
    await this.requireProject(projectId);
    return [...((await this.load())[projectId] ?? [])].sort((a, b) => b.createdAt - a.createdAt);
  }

  async add(projectId: string, input: { texto: string; origen?: ProjectLesson['origen']; taskId?: string | null }): Promise<ProjectLesson> {
    await this.requireProject(projectId);
    let texto: string;
    try {
      texto = cleanLesson(input.texto);
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : String(error));
    }
    const store = await this.load();
    const current = store[projectId] ?? [];
    // La misma corrección pedida dos veces no se guarda dos veces.
    const repeated = current.find((l) => l.texto.toLowerCase() === texto.toLowerCase());
    if (repeated !== undefined) return repeated;
    if (current.length >= LESSON_LIMITS.porProyecto) throw new ConflictError(`El proyecto ya tiene ${LESSON_LIMITS.porProyecto} lecciones: borrá las que ya no valgan.`);
    const lesson: ProjectLesson = { id: this.deps.newId(), texto, origen: input.origen ?? 'manual', taskId: input.taskId ?? null, createdAt: this.now() };
    await this.save({ ...store, [projectId]: [...current, lesson] });
    return lesson;
  }

  async remove(projectId: string, id: string): Promise<void> {
    await this.requireProject(projectId);
    const store = await this.load();
    const current = store[projectId] ?? [];
    if (!current.some((l) => l.id === id)) throw new NotFoundError('lección', id);
    await this.save({ ...store, [projectId]: current.filter((l) => l.id !== id) });
  }

  /** El bloque para el prompt de un paso de agente del proyecto; null si no tiene lecciones. */
  async contextFor(projectId: string): Promise<string | null> {
    return lessonsBlock((await this.load())[projectId] ?? []);
  }
}
