import { existsSync, statSync } from 'node:fs';
import { mkdir, open, readdir, readFile, realpath, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import type { Logger, Run, Task, TaskEstado, UnitOfWork } from '@aisd/core';
import type { ChangeEvent } from './change-feed';
import type { SettingsService } from './settings-service';

/**
 * Espejo del tablero en tus notas: una nota por tarea y un índice (MOC), con las convenciones del vault (prefijo por
 * tipo, frontmatter con fecha/estado/tags, enlaces [[proyecto-…]]). Sirve para Obsidian, Logseq o una carpeta de
 * Markdown con enlaces [[…]] (Foam, Zettlr, Dendron): todas leen frontmatter YAML, [[nota]] y #tag; cambia dónde
 * se escribe, qué marca exige la carpeta y cómo se enlaza desde el índice (ver NOTE_APPS).
 *
 * Reglas de convivencia con lo que escribe la persona:
 *   - el tablero solo reescribe SU bloque (entre los marcadores) y el frontmatter; lo de afuera se conserva tal cual;
 *   - solo toca archivos que llevan su `aisd_id` (uno ajeno con el mismo nombre se respeta y se usa otro nombre);
 *   - nunca borra notas (una tarea eliminada deja su nota);
 *   - escribe de forma atómica (temporal + rename) y una cosa a la vez.
 * El texto que viene de agentes o de clientes MCP se vuelve inerte: sin bloques de código ni HTML, así un plugin que
 * ejecuta código (Dataview JS, por ejemplo) no corre nada que haya escrito un agente.
 */

export const BLOCK_START = '<!-- aisd:inicio · este bloque lo reescribe el tablero; escribí tus notas debajo -->';
export const BLOCK_END = '<!-- aisd:fin -->';
const INDEX_FILE = 'moc-tablero.md';
const SCAN_HEAD_BYTES = 2_048;
const MAX_CONTEXT_CHARS = 8_000;
const MAX_RUNS_IN_NOTE = 10;

const ESTADO_LABEL: Record<TaskEstado, string> = {
  backlog: 'Backlog',
  lista: 'Lista',
  encolada: 'Encolada',
  ejecutando: 'Ejecutando',
  revision: 'Revisión',
  hecha: 'Hecha',
  fallida: 'Fallida',
};

/** Estado según la convención del vault (activo | pausado | completado | archivado). */
function vaultEstado(task: Task): string {
  if (task.archivadaAt !== null) return 'archivado';
  if (task.estado === 'hecha') return 'completado';
  if (task.estado === 'fallida') return 'pausado';
  return 'activo';
}

/** `Mi Proyecto Ñandú` → `mi-proyecto-nandu` (el formato de nombres del vault). */
export function kebab(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  return slug === '' ? 'sin-nombre' : slug;
}

/** Texto ajeno (descripción, resumen de un agente) sin nada que Obsidian o un plugin pueda interpretar como código. */
export function inert(text: string): string {
  return text.replace(/[\\`<]/g, '\\$&').replace(/<!-- aisd:/g, '<!-- aisd :');
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const minute = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');

export type NoteApp = 'obsidian' | 'logseq' | 'markdown';

interface NoteAppLayout {
  nombre: string;
  /** Carpeta que prueba que la ruta es de esa app (así no se escribe en cualquier lado por un typo); null = no exige. */
  marca: string | null;
  /** Dónde viven las páginas, relativo a la raíz ('' = la raíz). */
  paginas: string;
  /** Dónde se busca la nota proyecto-<nombre>.md, en orden ('' = la raíz). */
  contexto: readonly string[];
  /** Enlace del índice a una nota: Obsidian por ruta (sin ambigüedad), Logseq por nombre de página, el resto por nombre con alias. */
  enlace: 'ruta' | 'pagina' | 'nombre';
}

export const NOTE_APPS: Readonly<Record<NoteApp, NoteAppLayout>> = {
  obsidian: { nombre: 'Obsidian', marca: '.obsidian', paginas: '', contexto: ['proyectos'], enlace: 'ruta' },
  logseq: { nombre: 'Logseq', marca: 'logseq', paginas: 'pages', contexto: ['pages'], enlace: 'pagina' },
  markdown: { nombre: 'Carpeta Markdown', marca: null, paginas: '', contexto: ['proyectos', ''], enlace: 'nombre' },
};

export const noteApp = (value: string): NoteApp => (value in NOTE_APPS ? (value as NoteApp) : 'obsidian');

export interface VaultTarget {
  root: string;
  folder: string;
  app: NoteApp;
}

/**
 * Valida la carpeta de notas configurada: ruta existente (con la marca de su app, si la exige) y carpeta de notas
 * DENTRO de ella aunque haya enlaces simbólicos. null = apagado o inválido (con el motivo en el log).
 */
export async function resolveVault(vault: string, carpeta: string, logger?: Logger, app: NoteApp = 'obsidian'): Promise<VaultTarget | null> {
  if (vault === '') return null;
  const layout = NOTE_APPS[app];
  if (!existsSync(vault) || !statSync(vault).isDirectory()) {
    logger?.warn({ vault }, 'Notas: la ruta configurada no existe o no es una carpeta; no se escribe nada');
    return null;
  }
  if (layout.marca !== null && !existsSync(join(vault, layout.marca))) {
    logger?.warn({ vault, marca: layout.marca }, `Notas: la ruta no es de ${layout.nombre} (no tiene ${layout.marca}); no se escribe nada`);
    return null;
  }
  const root = await realpath(vault);
  // Sin marca que lo pruebe, al menos no se escribe directo en la raíz del disco ni del usuario.
  if (layout.marca === null && (root === sep || root === (await realpath(homedir()).catch(() => homedir())))) {
    logger?.warn({ vault }, 'Notas: una carpeta Markdown no puede ser la raíz del disco ni tu carpeta personal; elegí la carpeta de las notas');
    return null;
  }
  const folder = join(root, layout.paginas, carpeta === '' ? 'tablero' : carpeta);
  await mkdir(folder, { recursive: true });
  const real = await realpath(folder);
  if (real !== root && !real.startsWith(root + sep)) {
    logger?.warn({ vault, carpeta }, 'Notas: la carpeta de notas sale del vault (enlace simbólico); no se escribe nada');
    return null;
  }
  return { root, folder: real, app };
}

async function readHead(path: string): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(SCAN_HEAD_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, SCAN_HEAD_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

const idInFrontmatter = (text: string): string | null => /^---\n[\s\S]*?^aisd_id: "?([0-9a-zA-Z-]+)"?$/m.exec(text)?.[1] ?? null;

export async function writeAtomic(path: string, content: string): Promise<void> {
  const tmp = `${path}.aisd-tmp`;
  await writeFile(tmp, content, 'utf8');
  await rename(tmp, path);
}

/** Lo que la persona escribió fuera del bloque del tablero (debajo), para conservarlo. */
export function userPart(existing: string): string {
  const end = existing.indexOf(BLOCK_END);
  return end === -1 ? '' : existing.slice(end + BLOCK_END.length).replace(/^\n+/, '');
}

export function renderTaskNote(input: { task: Task; proyecto: string | null; runs: readonly Run[]; userText: string }): string {
  const { task, proyecto, runs } = input;
  const proyectoNota = proyecto === null ? null : `proyecto-${kebab(proyecto)}`;
  const tags = ['tablero', `estado/${task.estado}`, ...(proyecto === null ? [] : [`proyecto/${kebab(proyecto)}`])];
  const frontmatter = [
    '---',
    `fecha: ${day(task.createdAt)}`,
    'tipo: tarea',
    `estado: ${vaultEstado(task)}`,
    `estado_tablero: ${task.estado}`,
    `titulo: ${JSON.stringify(task.titulo)}`,
    ...(proyectoNota === null ? [] : [`proyecto: ${JSON.stringify(`[[${proyectoNota}]]`)}`]),
    `aisd_id: ${task.id}`,
    `actualizada: ${JSON.stringify(minute(task.updatedAt))}`,
    `tags: [${tags.join(', ')}]`,
    '---',
  ].join('\n');

  const recent = [...runs].reverse().slice(0, MAX_RUNS_IN_NOTE);
  const body = [
    BLOCK_START,
    `# ${inert(task.titulo)}`,
    '',
    `**Estado:** ${ESTADO_LABEL[task.estado]}${task.archivadaAt === null ? '' : ' (archivada)'}${proyectoNota === null ? '' : ` · **Proyecto:** [[${proyectoNota}]]`} · ${tags.map((t) => `#${t}`).join(' ')}`,
    '',
    '## Descripción',
    '',
    task.descripcion.trim() === '' ? '_(sin descripción)_' : inert(task.descripcion.trim()),
    '',
    '## Ejecuciones',
    '',
    ...(recent.length === 0
      ? ['_(todavía ninguna)_']
      : recent.map((r) => {
          const costo = r.costoUsd === null ? '' : ` · US$ ${r.costoUsd.toFixed(2)}`;
          const texto = r.resumen ?? r.error;
          return `- ${minute(r.startedAt)} · ${inert(r.agentId)} (${inert(r.modelo)}) · ${r.estado}${costo}${texto === null ? '' : ` — ${inert(texto.replace(/\s+/g, ' ').slice(0, 500))}`}`;
        })),
    BLOCK_END,
  ].join('\n');
  return `${frontmatter}\n${body}\n${input.userText === '' ? '' : `\n${input.userText}`}`;
}

export class ObsidianSync {
  /** taskId → archivo, armado escaneando la carpeta (así un archivo renombrado a mano se sigue encontrando). */
  private index = new Map<string, string>();
  private indexedFor: string | null = null;
  private chain: Promise<unknown> = Promise.resolve();
  private mocTimer: NodeJS.Timeout | undefined;

  constructor(private readonly deps: { uow: UnitOfWork; settings: SettingsService; logger: Logger; mocDelayMs?: number; now?: () => number }) {}

  /** Se engancha al feed de cambios. Encadena: nunca dos escrituras a la vez. */
  handle(event: ChangeEvent): Promise<void> {
    return this.enqueue(async (target) => {
      await this.writeTask(target, event.task);
      this.scheduleIndex();
    });
  }

  /** Reescribe todas las notas (al arrancar y al configurar el vault). */
  fullSync(): Promise<void> {
    return this.enqueue(async (target) => {
      // Todas, incluidas las archivadas (su nota pasa a «archivado»).
      for (const task of await this.deps.uow.repos.tasks.listChangedSince(-1, Number.MAX_SAFE_INTEGER)) await this.writeTask(target, task);
      await this.writeIndex(target);
    });
  }

  /** Espera a que terminen las escrituras pendientes (tests y apagado). */
  async idle(): Promise<void> {
    await this.chain;
  }

  stop(): void {
    if (this.mocTimer !== undefined) clearTimeout(this.mocTimer);
  }

  /** Cambió la app, el vault o la carpeta: se olvida el índice de archivos y se reescribe todo en el destino nuevo. */
  reconfigure(): Promise<void> {
    this.indexedFor = null;
    return this.fullSync();
  }

  private enqueue(work: (target: VaultTarget) => Promise<void>): Promise<void> {
    const next = this.chain.then(async () => {
      const settings = await this.deps.settings.get();
      const target = await resolveVault(settings.obsidianVault, settings.obsidianCarpeta, this.deps.logger, noteApp(settings.notasApp));
      if (target === null) return;
      await this.ensureIndex(target);
      await work(target);
    });
    this.chain = next.catch((error: unknown) => this.deps.logger.warn({ err: error }, 'Notas: no se pudo escribir en el vault'));
    return this.chain as Promise<void>;
  }

  private async ensureIndex(target: VaultTarget): Promise<void> {
    if (this.indexedFor === target.folder) return;
    this.index = new Map();
    for (const name of await readdir(target.folder)) {
      if (!name.endsWith('.md') || name === INDEX_FILE) continue;
      const id = idInFrontmatter(await readHead(join(target.folder, name)).catch(() => ''));
      if (id !== null) this.index.set(id, join(target.folder, name));
    }
    this.indexedFor = target.folder;
  }

  private async pathFor(target: VaultTarget, task: Task): Promise<string> {
    const known = this.index.get(task.id);
    if (known !== undefined && existsSync(known)) return known;
    // Nombre legible y estable: se fija al crear la nota (renombrar la tarea no la mueve, así no se rompen enlaces).
    const base = `tarea-${kebab(task.titulo)}`;
    for (let n = 0; ; n++) {
      const candidate = join(target.folder, `${base}${n === 0 ? '' : `-${task.id.slice(-6)}${n === 1 ? '' : `-${n}`}`}.md`);
      if (!existsSync(candidate)) return candidate;
      // Ocupado por una nota ajena (sin nuestro id, o de otra tarea): se respeta y se prueba otro nombre.
      if (idInFrontmatter(await readHead(candidate).catch(() => '')) === task.id) return candidate;
    }
  }

  private async writeTask(target: VaultTarget, task: Task): Promise<void> {
    const path = await this.pathFor(target, task);
    const existing = existsSync(path) ? await readFile(path, 'utf8') : '';
    if (existing !== '' && idInFrontmatter(existing) !== task.id) return; // jamás se pisa una nota ajena
    const [project, runs] = await Promise.all([this.deps.uow.repos.projects.get(task.projectId), this.deps.uow.repos.runs.listByTask(task.id)]);
    const content = renderTaskNote({ task, proyecto: project?.nombre ?? null, runs, userText: userPart(existing) });
    if (content !== existing) await writeAtomic(path, content);
    this.index.set(task.id, path);
  }

  private scheduleIndex(): void {
    if (this.mocTimer !== undefined) return;
    this.mocTimer = setTimeout(() => {
      this.mocTimer = undefined;
      void this.enqueue((target) => this.writeIndex(target));
    }, this.deps.mocDelayMs ?? 2_000);
    this.mocTimer.unref();
  }

  /** Índice del tablero: tareas activas por estado, con enlaces a sus notas. Solo se reescribe si es nuestro. */
  private async writeIndex(target: VaultTarget): Promise<void> {
    const path = join(target.folder, INDEX_FILE);
    if (existsSync(path) && !(await readHead(path)).includes('aisd_indice: true')) {
      this.deps.logger.warn({ path }, 'Notas: ya hay un moc-tablero.md propio; no se toca');
      return;
    }
    const tasks = await this.deps.uow.repos.tasks.list();
    const link = (t: Task) => {
      const file = this.index.get(t.id);
      if (file === undefined) return inert(t.titulo);
      const label = t.titulo.replace(/[|\]`<]/g, ' ');
      const page = basename(file, '.md');
      const enlace = NOTE_APPS[target.app].enlace;
      if (enlace === 'pagina') return `[[${page}]] — ${inert(t.titulo)}`; // Logseq no tiene alias en [[…|…]]
      if (enlace === 'nombre') return `[[${page}|${label}]]`;
      return `[[${relative(target.root, file).replace(/\.md$/, '').split(sep).join('/')}|${label}]]`;
    };
    const sections = (Object.keys(ESTADO_LABEL) as TaskEstado[]).flatMap((estado) => {
      const group = tasks.filter((t) => t.estado === estado);
      return group.length === 0 ? [] : [`## ${ESTADO_LABEL[estado]} (${group.length})`, '', ...group.map((t) => `- ${link(t)}`), ''];
    });
    const now = this.deps.now?.() ?? Date.now();
    const content = [
      '---',
      `fecha: ${day(now)}`,
      'tipo: moc',
      'estado: activo',
      'aisd_indice: true',
      'tags: [tablero, moc]',
      '---',
      '# Tablero',
      '',
      `Reflejo de Hephaestus (actualizado ${minute(now)}). Lo reescribe el tablero: no edites acá. #tablero #moc`,
      '',
      ...(sections.length === 0 ? ['_(sin tareas)_'] : sections),
    ].join('\n');
    await writeAtomic(path, content);
  }
}

/** Contexto del proyecto: la nota `proyecto-<nombre>.md`, en las carpetas de contexto de la app (hasta 4 niveles). */
export async function projectContext(vault: string, proyecto: string, app: NoteApp = 'obsidian'): Promise<string | null> {
  const layout = NOTE_APPS[app];
  if (vault === '' || !existsSync(vault) || (layout.marca !== null && !existsSync(join(vault, layout.marca)))) return null;
  const wanted = `proyecto-${kebab(proyecto)}.md`;
  const search = async (dir: string, depth: number): Promise<string | null> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const hit = entries.find((e) => e.isFile() && e.name === wanted);
    if (hit !== undefined) return join(dir, hit.name);
    if (depth === 0) return null;
    for (const e of entries) {
      if (e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules' && e.name !== 'logseq') {
        const found = await search(join(dir, e.name), depth - 1);
        if (found !== null) return found;
      }
    }
    return null;
  };
  let path: string | null = null;
  for (const dir of layout.contexto) {
    path = await search(join(vault, dir), 4);
    if (path !== null) break;
  }
  if (path === null) return null;
  const text = await readFile(path, 'utf8');
  return text.length > MAX_CONTEXT_CHARS ? `${text.slice(0, MAX_CONTEXT_CHARS)}\n…[nota recortada]` : text;
}
