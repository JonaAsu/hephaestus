import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NotFoundError, type TaskAttachment, type UnitOfWork } from '@aisd/core';
import { ConflictError, ValidationError } from './errors';

export const ATTACHMENT_LIMITS = { porTarea: 10, bytes: 10 * 1024 * 1024, nombre: 120 } as const;

/** Nombre de archivo seguro: sin carpetas, sin puntos al inicio, solo caracteres comunes. Lanza si no queda nada usable. */
export function cleanAttachmentName(raw: string): string {
  const base = raw.split(/[\\/]/).pop()!.normalize('NFC').replace(/[^\p{L}\p{N}._ ()-]+/gu, '_').replace(/^[.\s]+/, '').trim();
  if (base === '' || base.length > ATTACHMENT_LIMITS.nombre) throw new ValidationError(`El nombre del archivo no es válido (hasta ${ATTACHMENT_LIMITS.nombre} caracteres, sin barras).`);
  return base;
}

/**
 * Archivos que la persona adjunta a una tarea (capturas, un PDF con el pedido, un log): viven en
 * `<raíz>/<taskId>/` y cada paso de agente recibe sus rutas en el prompt para leerlos con sus propias herramientas
 * (no se incrustan). El contenido es de la persona: no se interpreta, y se devuelve siempre como descarga.
 */
export class AttachmentService {
  constructor(
    private readonly deps: {
      uow: UnitOfWork;
      root?: string;
      /** De quién son los adjuntos (por defecto, de las tareas). Los planes usan otra raíz y su propio dueño. */
      owner?: { nombre: string; exists: (id: string) => Promise<boolean> };
    },
  ) {}

  private exists(id: string): Promise<boolean> {
    return this.deps.owner?.exists(id) ?? this.deps.uow.repos.tasks.get(id).then((task) => task !== null);
  }

  private dirFor(taskId: string): string {
    if (this.deps.root === undefined) throw new ConflictError('Los adjuntos no están disponibles con la base en memoria.');
    if (!/^[\w-]+$/.test(taskId)) throw new NotFoundError(this.deps.owner?.nombre ?? 'tarea', taskId);
    return join(this.deps.root, taskId);
  }

  private async requireTask(taskId: string): Promise<void> {
    if (!(await this.exists(taskId))) throw new NotFoundError(this.deps.owner?.nombre ?? 'tarea', taskId);
  }

  async list(taskId: string): Promise<TaskAttachment[]> {
    await this.requireTask(taskId);
    if (this.deps.root === undefined) return [];
    const dir = this.dirFor(taskId);
    const names = await readdir(dir).catch(() => [] as string[]);
    const out: TaskAttachment[] = [];
    for (const nombre of names.sort((a, b) => a.localeCompare(b))) {
      const info = await stat(join(dir, nombre)).catch(() => null);
      if (info?.isFile() === true) out.push({ nombre, bytes: info.size, ruta: join(dir, nombre), createdAt: Math.round(info.mtimeMs) });
    }
    return out;
  }

  /** Guarda un adjunto (un nombre que ya existe se reemplaza). `contenido` llega en base64. */
  async add(taskId: string, input: { nombre: string; contenido: string }): Promise<TaskAttachment[]> {
    await this.requireTask(taskId);
    const nombre = cleanAttachmentName(input.nombre);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input.contenido)) throw new ValidationError('El contenido del archivo no llegó bien codificado.');
    const data = Buffer.from(input.contenido, 'base64');
    if (data.length === 0) throw new ValidationError('El archivo está vacío.');
    if (data.length > ATTACHMENT_LIMITS.bytes) throw new ValidationError(`El archivo supera los ${ATTACHMENT_LIMITS.bytes / 1024 / 1024} MB.`);
    const current = await this.list(taskId);
    if (current.length >= ATTACHMENT_LIMITS.porTarea && !current.some((a) => a.nombre === nombre)) throw new ConflictError(`${this.deps.owner === undefined ? 'La tarea' : `El ${this.deps.owner.nombre}`} ya tiene ${ATTACHMENT_LIMITS.porTarea} adjuntos: quitá alguno.`);
    const dir = this.dirFor(taskId);
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, nombre), data);
    return this.list(taskId);
  }

  async read(taskId: string, raw: string): Promise<{ nombre: string; data: Buffer }> {
    await this.requireTask(taskId);
    const nombre = cleanAttachmentName(raw);
    try {
      return { nombre, data: await readFile(join(this.dirFor(taskId), nombre)) };
    } catch {
      throw new NotFoundError('adjunto', nombre);
    }
  }

  async remove(taskId: string, raw: string): Promise<TaskAttachment[]> {
    await this.requireTask(taskId);
    const nombre = cleanAttachmentName(raw);
    const path = join(this.dirFor(taskId), nombre);
    if ((await stat(path).catch(() => null)) === null) throw new NotFoundError('adjunto', nombre);
    await rm(path, { force: true });
    return this.list(taskId);
  }

  /** Rutas de los adjuntos de la tarea y su carpeta, para el prompt; vacío si no tiene o no hay dónde guardarlos. */
  async forPrompt(taskId: string): Promise<{ dir: string; rutas: string[] } | null> {
    if (this.deps.root === undefined || !/^[\w-]+$/.test(taskId)) return null;
    const dir = join(this.deps.root, taskId);
    const names = (await readdir(dir).catch(() => [] as string[])).sort((a, b) => a.localeCompare(b));
    return names.length === 0 ? null : { dir, rutas: names.map((nombre) => join(dir, nombre)) };
  }

  /** Borra todos los adjuntos de un dueño sin comprobar que exista (se usa al eliminarlo). Nunca lanza. */
  async drop(id: string): Promise<void> {
    if (this.deps.root === undefined || !/^[\w-]+$/.test(id)) return;
    await rm(join(this.deps.root, id), { recursive: true, force: true }).catch(() => undefined);
  }

  /** Borra los adjuntos de tareas que ya no existen. */
  async prune(): Promise<number> {
    if (this.deps.root === undefined) return 0;
    let removed = 0;
    for (const name of await readdir(this.deps.root).catch(() => [] as string[])) {
      if (await this.exists(name).catch(() => true)) continue;
      await rm(join(this.deps.root, name), { recursive: true, force: true });
      removed++;
    }
    return removed;
  }
}
