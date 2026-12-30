import { existsSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import {
  cleanVerificationCommand,
  NotFoundError,
  type CatalogView,
  type ComponentTipo,
  type Project,
  type ProjectComponent,
  type SeedsConfig,
  type UnitOfWork,
  type Domain,
} from '@aisd/core';
import type { SeedsEdit } from '../config/seeds-edit';
import { ConflictError, ValidationError } from './errors';

/** Cómo se sincroniza `seeds.json` con cada cambio. Ausente = el servidor corre sin archivo (solo base de datos). */
export interface CatalogFile {
  path: string;
  edit(edit: SeedsEdit, snapshot: () => Promise<SeedsConfig>): Promise<void>;
}

export interface CatalogServiceDeps {
  uow: UnitOfWork;
  file?: CatalogFile | undefined;
  /** ¿Existe esta carpeta? Inyectable en tests. */
  dirExists?: (path: string) => boolean;
  /** Se avisa al dar de alta un componente (el mapa se genera en segundo plano si viene marcado por defecto). */
  onComponentCreated?: (component: ProjectComponent) => void;
}

const COLOR = /^#[0-9a-fA-F]{6}$/;
const TIPOS: readonly ComponentTipo[] = ['api', 'front', 'otro'];
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

function cleanName(value: string, what: string): string {
  const nombre = value.trim();
  if (nombre === '') throw new ValidationError(`${what} no puede estar vacío.`);
  if (nombre.length > 100) throw new ValidationError(`${what} admite hasta 100 caracteres.`);
  if (CONTROL.test(nombre)) throw new ValidationError(`${what} no puede tener caracteres de control.`);
  return nombre;
}

function cleanColor(value: string): string {
  if (!COLOR.test(value)) throw new ValidationError('El color debe ser hexadecimal #RRGGBB.');
  return value.toLowerCase();
}

/** Rutas ABSOLUTAS y sin sorpresas: el agente corre ahí, así que una ruta relativa dependería de desde dónde arrancó el servidor. */
function cleanCwd(value: string): string {
  const raw = value.trim();
  if (raw === '') throw new ValidationError('La ruta no puede estar vacía.');
  if (raw.length > 500) throw new ValidationError('La ruta admite hasta 500 caracteres.');
  if (CONTROL.test(raw)) throw new ValidationError('La ruta no puede tener caracteres de control.');
  if (!isAbsolute(raw)) throw new ValidationError(`La ruta debe ser absoluta (empieza con /): "${raw}".`);
  // `..` haría que la ruta mostrada no sea la real; la raíz entera le daría al agente (y al sandbox de escritura de
  // Codex) todo el disco.
  if (raw.split('/').includes('..')) throw new ValidationError(`La ruta no puede tener «..»: escribila completa (${raw}).`);
  const clean = raw.replace(/\/+$/, '');
  if (clean === '') throw new ValidationError('La ruta no puede ser la raíz del disco (/): elegí la carpeta del proyecto.');
  return clean;
}

/** La URL de la app de un componente: vacío = null (sin configurar); si hay algo, tiene que ser una URL http(s) válida. */
/** El comando de verificación del componente, limpio; vacío = sin verificación. */
function cleanVerification(value: string | null | undefined): string | null {
  try {
    return cleanVerificationCommand(value);
  } catch (error) {
    throw new ValidationError(error instanceof Error ? error.message : String(error));
  }
}

function cleanUrl(value: string | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const raw = value.trim();
  if (raw === '') return null;
  if (raw.length > 300) throw new ValidationError('La URL admite hasta 300 caracteres.');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new ValidationError(`La URL no es válida: "${raw}" (ej. http://localhost:8313).`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new ValidationError('La URL debe empezar con http:// o https://.');
  return parsed.toString().replace(/\/$/, '');
}

const ACTIVE = new Set(['encolada', 'ejecutando']);

/**
 * Alta, edición y baja de dominios, proyectos y componentes, manteniendo `seeds.json` y la base en sincronía.
 *
 * Orden de las escrituras (para que un fallo a medias nunca "resucite" ni pierda nada):
 *  - altas y ediciones: primero la base, después el archivo (si el archivo falla, lo nuevo igual quedó en la base);
 *  - bajas: primero el archivo, después la base (si fallara la base, el archivo ya no lo tiene y el arranque
 *    no lo vuelve a sembrar; el huérfano en la base se ve y se puede borrar de nuevo).
 */
export class CatalogService {
  private readonly dirExists: (path: string) => boolean;

  constructor(private readonly deps: CatalogServiceDeps) {
    this.dirExists = deps.dirExists ?? existsSync;
  }

  private get repos() {
    return this.deps.uow.repos;
  }

  // --- lectura ------------------------------------------------------------------------------------

  async view(): Promise<CatalogView> {
    const { repos } = this;
    const [domains, projects, tasks, bindings] = await Promise.all([repos.domains.list(), repos.projects.list(), repos.tasks.list(), repos.bindings.listActive()]);

    const tasksByProject = new Map<string, { total: number; activas: number }>();
    for (const t of tasks) {
      const entry = tasksByProject.get(t.projectId) ?? { total: 0, activas: 0 };
      entry.total += 1;
      if (ACTIVE.has(t.estado)) entry.activas += 1;
      tasksByProject.set(t.projectId, entry);
    }
    const bindingsByProject = new Map<string, number>();
    for (const b of bindings) bindingsByProject.set(b.projectId, (bindingsByProject.get(b.projectId) ?? 0) + 1);

    const dominios = await Promise.all(
      domains.map(async (domain) => ({
        id: domain.id,
        nombre: domain.nombre,
        color: domain.color,
        orden: domain.orden,
        proyectos: await Promise.all(
          projects
            .filter((p) => p.domainId === domain.id)
            .map(async (project) => ({
              id: project.id,
              nombre: project.nombre,
              descripcion: project.descripcion,
              tareas: tasksByProject.get(project.id)?.total ?? 0,
              tareasActivas: tasksByProject.get(project.id)?.activas ?? 0,
              vinculos: bindingsByProject.get(project.id) ?? 0,
              componentes: (await repos.components.listByProject(project.id)).map((c) => ({
                id: c.id,
                nombre: c.nombre,
                tipo: c.tipo,
                cwd: c.cwd,
                cwdExiste: this.dirExists(c.cwd),
                url: c.url,
                verificacion: c.verificacion,
              })),
            })),
        ),
      })),
    );
    return { archivo: this.deps.file === undefined ? null : { ruta: this.deps.file.path, existe: existsSync(this.deps.file.path) }, dominios };
  }

  /** Lo que hay en la base, con la forma de `seeds.json` (para armarlo o regenerarlo). */
  private async snapshot(): Promise<SeedsConfig> {
    const { repos } = this;
    const domains = await repos.domains.list();
    return {
      dominios: await Promise.all(
        domains.map(async (d) => ({
          nombre: d.nombre,
          color: d.color,
          proyectos: await Promise.all(
            (await repos.projects.list(d.id)).map(async (p) => ({
              nombre: p.nombre,
              ...(p.descripcion === null ? {} : { descripcion: p.descripcion }),
              componentes: (await repos.components.listByProject(p.id)).map((c) => ({ nombre: c.nombre, tipo: c.tipo, cwd: c.cwd, ...(c.url === null ? {} : { url: c.url }), ...(c.verificacion === null ? {} : { verificacion: c.verificacion }) })),
            })),
          ),
        })),
      ),
    };
  }

  private async persist(edit: SeedsEdit): Promise<void> {
    await this.deps.file?.edit(edit, () => this.snapshot());
  }

  // --- dominios -----------------------------------------------------------------------------------

  async createDomain(input: { nombre: string; color: string }): Promise<Domain> {
    const nombre = cleanName(input.nombre, 'El nombre del dominio');
    const color = cleanColor(input.color);
    if ((await this.repos.domains.findByNombre(nombre)) !== null) throw new ConflictError(`Ya existe un dominio "${nombre}".`);
    const domain = await this.repos.domains.create({ nombre, color });
    await this.persist({ op: 'addDomain', nombre, color });
    return domain;
  }

  async updateDomain(id: string, patch: { nombre?: string; color?: string }): Promise<Domain> {
    const domain = await this.requireDomain(id);
    const nuevo: { nombre?: string; color?: string } = {};
    if (patch.nombre !== undefined) {
      nuevo.nombre = cleanName(patch.nombre, 'El nombre del dominio');
      const clash = await this.repos.domains.findByNombre(nuevo.nombre);
      if (clash !== null && clash.id !== id) throw new ConflictError(`Ya existe un dominio "${nuevo.nombre}".`);
    }
    if (patch.color !== undefined) nuevo.color = cleanColor(patch.color);

    const updated = await this.repos.domains.update(id, nuevo);
    await this.persist({ op: 'editDomain', nombre: domain.nombre, nuevo });
    return updated;
  }

  async deleteDomain(id: string): Promise<void> {
    const domain = await this.requireDomain(id);
    if ((await this.repos.projects.list(id)).length > 0) {
      throw new ConflictError(`El dominio "${domain.nombre}" tiene proyectos: borrá o mové los proyectos antes.`);
    }
    if ((await this.repos.domains.list()).length <= 1) {
      throw new ConflictError('No se puede borrar el único dominio: seeds.json necesita al menos uno.');
    }
    await this.persist({ op: 'removeDomain', nombre: domain.nombre });
    await this.repos.domains.delete(id);
  }

  // --- proyectos ----------------------------------------------------------------------------------

  async createProject(input: { domainId: string; nombre: string; descripcion?: string }): Promise<Project> {
    const domain = await this.requireDomain(input.domainId);
    const nombre = cleanName(input.nombre, 'El nombre del proyecto');
    const descripcion = input.descripcion?.trim() ? input.descripcion.trim() : undefined;
    if ((await this.repos.projects.findByNombre(domain.id, nombre)) !== null) throw new ConflictError(`"${domain.nombre}" ya tiene un proyecto "${nombre}".`);

    const project = await this.repos.projects.create({ domainId: domain.id, nombre, ...(descripcion === undefined ? {} : { descripcion }) });
    await this.persist({ op: 'addProject', dominio: domain.nombre, nombre, ...(descripcion === undefined ? {} : { descripcion }) });
    return project;
  }

  /**
   * Renombra, cambia la descripción y/o MUEVE el proyecto a otro dominio (`domainId`). Mover conserva el id, los
   * componentes, las tareas, los vínculos y el historial; se rechaza si el destino ya tiene un proyecto con ese nombre.
   */
  async updateProject(id: string, patch: { nombre?: string; descripcion?: string | null; domainId?: string }): Promise<Project> {
    const project = await this.requireProject(id);
    const domain = await this.requireDomain(project.domainId);
    const destino = patch.domainId === undefined || patch.domainId === domain.id ? domain : await this.requireDomain(patch.domainId);
    const mueve = destino.id !== domain.id;
    const nuevo: { nombre?: string; descripcion?: string | null } = {};
    if (patch.nombre !== undefined) nuevo.nombre = cleanName(patch.nombre, 'El nombre del proyecto');
    const nombre = nuevo.nombre ?? project.nombre;
    if (nuevo.nombre !== undefined || mueve) {
      const clash = await this.repos.projects.findByNombre(destino.id, nombre);
      if (clash !== null && clash.id !== id) throw new ConflictError(`"${destino.nombre}" ya tiene un proyecto "${nombre}".`);
    }
    if (patch.descripcion !== undefined) nuevo.descripcion = patch.descripcion === null || patch.descripcion.trim() === '' ? null : patch.descripcion.trim();

    const updated = await this.repos.projects.update(id, { ...nuevo, ...(mueve ? { domainId: destino.id } : {}) });
    // El archivo, en el mismo orden que la base: primero se edita en su dominio de origen y después se mueve con el nombre final.
    await this.persist({ op: 'editProject', dominio: domain.nombre, nombre: project.nombre, nuevo });
    if (mueve) await this.persist({ op: 'moveProject', dominio: domain.nombre, nombre, destino: destino.nombre });
    return updated;
  }

  /**
   * Borra el proyecto y, en cascada, TODO lo suyo: componentes, vínculos de sesión, tareas y ejecuciones.
   * Con una tarea en cola o ejecutándose se rechaza: borrarla por debajo del worker dejaría un run huérfano.
   */
  async deleteProject(id: string): Promise<{ tareas: number }> {
    const project = await this.requireProject(id);
    const domain = await this.requireDomain(project.domainId);
    const tasks = await this.repos.tasks.list({ projectId: id });
    const activas = tasks.filter((t) => ACTIVE.has(t.estado));
    if (activas.length > 0) {
      throw new ConflictError(`«${project.nombre}» tiene ${activas.length} ${activas.length === 1 ? 'tarea en cola o ejecutándose' : 'tareas en cola o ejecutándose'}: cancelalas o esperá a que terminen antes de borrarlo.`);
    }
    await this.persist({ op: 'removeProject', dominio: domain.nombre, nombre: project.nombre });
    await this.repos.projects.delete(id);
    return { tareas: tasks.length };
  }

  // --- componentes --------------------------------------------------------------------------------

  async createComponent(projectId: string, input: { nombre: string; tipo: string; cwd: string; url?: string | null; verificacion?: string | null }): Promise<ProjectComponent> {
    const project = await this.requireProject(projectId);
    const domain = await this.requireDomain(project.domainId);
    const nombre = cleanName(input.nombre, 'El nombre del componente');
    const tipo = this.cleanTipo(input.tipo);
    const cwd = cleanCwd(input.cwd);
    const url = cleanUrl(input.url);
    const verificacion = cleanVerification(input.verificacion);
    if ((await this.repos.components.findByNombre(projectId, nombre)) !== null) throw new ConflictError(`«${project.nombre}» ya tiene un componente "${nombre}".`);

    const component = await this.repos.components.create({ projectId, nombre, tipo, cwd, url, verificacion });
    await this.persist({ op: 'addComponent', dominio: domain.nombre, proyecto: project.nombre, componente: { nombre, tipo, cwd, ...(url === null ? {} : { url }), ...(verificacion === null ? {} : { verificacion }) } });
    this.deps.onComponentCreated?.(component);
    return component;
  }

  async updateComponent(id: string, patch: { nombre?: string; tipo?: string; cwd?: string; url?: string | null; verificacion?: string | null }): Promise<ProjectComponent> {
    const component = await this.requireComponent(id);
    const project = await this.requireProject(component.projectId);
    const domain = await this.requireDomain(project.domainId);
    const nuevo: { nombre?: string; tipo?: ComponentTipo; cwd?: string; url?: string | null; verificacion?: string | null } = {};
    if (patch.nombre !== undefined) {
      nuevo.nombre = cleanName(patch.nombre, 'El nombre del componente');
      const clash = await this.repos.components.findByNombre(project.id, nuevo.nombre);
      if (clash !== null && clash.id !== id) throw new ConflictError(`«${project.nombre}» ya tiene un componente "${nuevo.nombre}".`);
    }
    if (patch.tipo !== undefined) nuevo.tipo = this.cleanTipo(patch.tipo);
    if (patch.cwd !== undefined) nuevo.cwd = cleanCwd(patch.cwd);
    if (patch.url !== undefined) nuevo.url = cleanUrl(patch.url);
    if (patch.verificacion !== undefined) nuevo.verificacion = cleanVerification(patch.verificacion);

    const updated = await this.repos.components.update(id, nuevo);
    await this.persist({ op: 'editComponent', dominio: domain.nombre, proyecto: project.nombre, nombre: component.nombre, nuevo });
    return updated;
  }

  /** Borra el componente y lo saca de las tareas que lo mencionaban (si no, editarlas fallaría con un id que ya no existe). */
  async deleteComponent(id: string): Promise<{ tareasLimpiadas: number }> {
    const component = await this.requireComponent(id);
    const project = await this.requireProject(component.projectId);
    const domain = await this.requireDomain(project.domainId);
    await this.persist({ op: 'removeComponent', dominio: domain.nombre, proyecto: project.nombre, nombre: component.nombre });
    await this.repos.components.delete(id);
    return { tareasLimpiadas: await this.repos.tasks.removeComponentId(project.id, id) };
  }

  // --- helpers ------------------------------------------------------------------------------------

  private cleanTipo(value: string): ComponentTipo {
    if (!(TIPOS as readonly string[]).includes(value)) throw new ValidationError(`El tipo debe ser ${TIPOS.join(', ')}.`);
    return value as ComponentTipo;
  }

  private async requireDomain(id: string): Promise<Domain> {
    const domain = await this.repos.domains.get(id);
    if (domain === null) throw new NotFoundError('dominio', id);
    return domain;
  }

  private async requireProject(id: string): Promise<Project> {
    const project = await this.repos.projects.get(id);
    if (project === null) throw new NotFoundError('proyecto', id);
    return project;
  }

  private async requireComponent(id: string): Promise<ProjectComponent> {
    const component = await this.repos.components.get(id);
    if (component === null) throw new NotFoundError('componente', id);
    return component;
  }
}
