import {
  NotFoundError,
  PIPELINE_LIMITS,
  cleanPipelineSteps,
  parsePipelinePlan,
  plannerInstructions,
  resolveConnection,
  verificationCommands,
  type Logger,
  type PipelinePlan,
  type PipelinePreset,
  type PlannerCatalog,
  type UnitOfWork,
} from '@aisd/core';
import type { AdapterEntry } from './adapters';
import { ConflictError, ValidationError } from './errors';

const STORE_KEY = 'interno.pipelines';
const PLAN_TIMEOUT_MS = 120_000;
const MAX_TASK_CHARS = 12_000;

export interface PipelineDeps {
  uow: UnitOfWork;
  adapters: ReadonlyMap<string, AdapterEntry>;
  logger: Logger;
  /** Consulta de solo texto al motor de «Mejora de prompts» (servidor local o agente). */
  complete: (instructions: string, text: string, options: { tarea: string; timeoutMs: number }) => Promise<string>;
  newId: () => string;
  now?: () => number;
}

/**
 * Pipelines guardados (una lista chica, en un ajuste interno: no justifica una tabla) y el planificador que propone
 * el pipeline de una tarea. Ninguno de los dos ejecuta nada: devuelven pasos para el formulario de la tarea.
 */
export class PipelineService {
  private readonly now: () => number;

  constructor(private readonly deps: PipelineDeps) {
    this.now = deps.now ?? Date.now;
  }

  async list(): Promise<PipelinePreset[]> {
    const raw = await this.deps.uow.repos.settings.get(STORE_KEY);
    if (raw === null) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as PipelinePreset[]).sort((a, b) => a.nombre.localeCompare(b.nombre)) : [];
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'no se pudieron leer los pipelines guardados');
      return [];
    }
  }

  /** Guarda un pipeline. Con el nombre de uno que ya existe lo reemplaza: es «guardar los cambios» del mismo. */
  async save(input: { nombre: string; descripcion?: string | undefined; pasos: unknown }): Promise<PipelinePreset> {
    const nombre = input.nombre.trim();
    if (nombre === '') throw new ValidationError('Ponele un nombre al pipeline.');
    if (nombre.length > PIPELINE_LIMITS.nombre) throw new ValidationError(`El nombre admite hasta ${PIPELINE_LIMITS.nombre} caracteres.`);
    const descripcion = (input.descripcion ?? '').trim();
    if (descripcion.length > PIPELINE_LIMITS.descripcion) throw new ValidationError(`La descripción admite hasta ${PIPELINE_LIMITS.descripcion} caracteres.`);
    let pasos: PipelinePreset['pasos'];
    try {
      pasos = cleanPipelineSteps(input.pasos);
    } catch (error) {
      throw new ValidationError(error instanceof Error ? error.message : String(error));
    }

    const all = await this.list();
    const existing = all.find((p) => p.nombre.toLowerCase() === nombre.toLowerCase());
    if (existing === undefined && all.length >= PIPELINE_LIMITS.guardados) throw new ConflictError(`Ya hay ${PIPELINE_LIMITS.guardados} pipelines guardados: borrá alguno.`);
    const preset: PipelinePreset = { id: existing?.id ?? this.deps.newId(), nombre, descripcion, pasos, updatedAt: this.now() };
    await this.store([...all.filter((p) => p.id !== preset.id), preset]);
    return preset;
  }

  async remove(id: string): Promise<void> {
    const all = await this.list();
    if (!all.some((p) => p.id === id)) throw new NotFoundError('pipeline', id);
    await this.store(all.filter((p) => p.id !== id));
  }

  private store(presets: PipelinePreset[]): Promise<void> {
    return this.deps.uow.repos.settings.set(STORE_KEY, JSON.stringify(presets));
  }

  /** Con qué puede armar un pipeline el planificador para esta tarea: agentes configurados, plantillas y si hay algo que verificar. */
  async catalog(projectId: string, componentIds: readonly string[]): Promise<PlannerCatalog> {
    const { repos } = this.deps.uow;
    if ((await repos.projects.get(projectId)) === null) throw new NotFoundError('proyecto', projectId);
    const [templates, components] = await Promise.all([repos.roleTemplates.list(), repos.components.listByProject(projectId)]);
    return {
      agentes: [...this.deps.adapters.values()].map(({ config, adapter }) => ({
        id: config.id,
        nombre: config.nombre,
        modelos: resolveConnection(config).modelos,
        modeloDefault: ('modeloDefault' in config ? (config.modeloDefault ?? null) : null) as string | null,
        esfuerzos: [...adapter.capabilities.esfuerzos],
        modosPermiso: [...(adapter.capabilities.modosPermiso ?? [])],
      })),
      plantillas: templates.map((t) => ({ rol: t.rol, titulo: t.titulo === '' ? t.rol : t.titulo, descripcion: t.descripcion })),
      verificacion: verificationCommands(componentIds, components).length > 0,
    };
  }

  /**
   * Le pide al motor de «Mejora de prompts» que proponga el pipeline de una tarea. Es una consulta de solo texto: el
   * modelo no toca el repo ni ejecuta nada, y su respuesta se ajusta a lo que existe (`parsePipelinePlan`).
   */
  async plan(input: { projectId: string; titulo: string; descripcion: string; criterios?: string | undefined; componentIds?: readonly string[] | undefined }): Promise<PipelinePlan> {
    const titulo = input.titulo.trim();
    const descripcion = input.descripcion.trim();
    if (titulo === '' && descripcion === '') throw new ValidationError('Escribí el título o la descripción de la tarea antes de pedir una propuesta.');
    const catalog = await this.catalog(input.projectId, input.componentIds ?? []);
    if (catalog.agentes.length === 0) throw new ValidationError('No hay agentes configurados con los que armar un pipeline.');

    const criterios = (input.criterios ?? '').trim();
    const tarea = [`Título: ${titulo === '' ? '(sin título)' : titulo}`, '', 'Descripción:', descripcion === '' ? '(sin descripción)' : descripcion.slice(0, MAX_TASK_CHARS), ...(criterios === '' ? [] : ['', 'Criterios de aceptación:', criterios.slice(0, MAX_TASK_CHARS)])].join('\n');
    const respuesta = await this.deps.complete(plannerInstructions(catalog), tarea, { tarea: 'proponer el pipeline', timeoutMs: PLAN_TIMEOUT_MS });
    try {
      return parsePipelinePlan(respuesta, catalog);
    } catch (error) {
      throw new ValidationError(`${error instanceof Error ? error.message : String(error)} Probá de nuevo o armalo a mano.`);
    }
  }
}
