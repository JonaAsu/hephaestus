import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NotFoundError, type Logger, type ProjectComponent, type ProjectMap, type ProjectMapState, type ProjectMapView, type Settings, type UnitOfWork } from '@aisd/core';
import { ValidationError } from './errors';
import { headCommit } from './git';
import { BLOCK_END, BLOCK_START, inert, kebab, noteApp, resolveVault, userPart, writeAtomic } from './obsidian';
import { describeFiles, type DescribeEngine } from './project-map-describe';
import { readExcerpt, scanComponent, type ScanResult } from './project-map-scan';
import type { SettingsService } from './settings-service';

/** Lo máximo que se espera un escaneo al lanzar un run: pasado esto el run sigue con el mapa viejo (o sin mapa). */
const LAUNCH_TIMEOUT_MS = 60_000;
/** Tope de lo que viaja en el prompt, sumados todos los componentes. */
const MAX_PROMPT_CHARS = 6_000;

/** Un mapa sin sus textos (el índice y el completo pueden pesar cientos de KB y la UI no los muestra). */
export type MapSummary = Omit<ProjectMap, 'indice' | 'mapa' | 'descripciones'> & { descritos: number };

export type MapStatus = ProjectMapState;

export type MapView = ProjectMapView;

export interface ProjectMapDeps {
  uow: UnitOfWork;
  settings: SettingsService;
  logger: Logger;
  /** Dónde se escribe el mapa completo para que el agente lo lea; omitido = solo el índice viaja en el prompt. */
  mapsDir?: string;
  /** Motor de texto que escribe las descripciones (el de «Mejora de prompts»); omitido = nunca se describe. */
  describer?: DescribeEngine;
  /** Secretos conocidos: se tachan de los fragmentos que viajan al modelo. */
  secrets?: () => readonly string[];
  /** Solo para los tests. */
  scan?: (input: Parameters<typeof scanComponent>[0]) => Promise<ScanResult>;
}

/**
 * Mapa de cada componente de un proyecto. Se escanea el repo (mecánico, sin modelo), se guarda en la base y se
 * escribe como archivo para que el agente lo lea; el prompt solo lleva un índice corto y la ruta de ese archivo.
 * El mapa se regenera cuando cambia el `HEAD` del repo (lo sin commitear no cuenta) o a mano.
 */
export class ProjectMapService {
  private readonly inFlight = new Map<string, Promise<{ map: ProjectMap; aviso?: string }>>();

  constructor(private readonly deps: ProjectMapDeps) {}

  /** Estado de cada componente del proyecto: su mapa (o null) y si sigue vigente. */
  async status(projectId: string): Promise<MapStatus[]> {
    const { uow } = this.deps;
    const [components, maps] = await Promise.all([uow.repos.components.listByProject(projectId), uow.repos.projectMaps.listByProject(projectId)]);
    return Promise.all(
      components.map(async (component) => {
        const full = maps.find((m) => m.componentId === component.id) ?? null;
        const commitActual = await headCommit(component.cwd).catch(() => null);
        const map = full === null ? null : { id: full.id, commit: full.commit, archivos: full.archivos, descritos: Object.keys(full.descripciones).length, generadaAt: full.generadaAt };
        return { componentId: component.id, map, commitActual, vigente: full !== null && full.commit === commitActual };
      }),
    );
  }

  /** Escanea el componente y reemplaza su mapa. Si ya hay un escaneo en curso, espera ese mismo. */
  async generate(componentId: string): Promise<ProjectMap> {
    return (await this.generateWithNotice(componentId)).map;
  }

  private generateWithNotice(componentId: string): Promise<{ map: ProjectMap; aviso?: string }> {
    const running = this.inFlight.get(componentId);
    if (running !== undefined) return running;
    const work = this.generateNow(componentId).finally(() => this.inFlight.delete(componentId));
    this.inFlight.set(componentId, work);
    return work;
  }

  /**
   * Regenera todos los componentes del proyecto (o solo uno). Un componente que falla no frena a los demás. `avisos`:
   * lo que salió a medias (p. ej. el mapa quedó pero el modelo no pudo describir todos los archivos).
   */
  async generateProject(projectId: string, componentId?: string): Promise<{ maps: MapSummary[]; errores: Array<{ componentId: string; mensaje: string }>; avisos: string[] }> {
    const components = await this.deps.uow.repos.components.listByProject(projectId);
    const wanted = componentId === undefined ? components : components.filter((c) => c.id === componentId);
    if (componentId !== undefined && wanted.length === 0) throw new NotFoundError('componente', componentId);
    const maps: MapSummary[] = [];
    const errores: Array<{ componentId: string; mensaje: string }> = [];
    const avisos: string[] = [];
    for (const component of wanted) {
      try {
        const { map, aviso } = await this.generateWithNotice(component.id);
        const { indice: _indice, mapa: _mapa, descripciones, ...summary } = map;
        maps.push({ ...summary, descritos: Object.keys(descripciones).length });
        if (aviso !== undefined) avisos.push(`${component.nombre}: ${aviso}`);
      } catch (error) {
        errores.push({ componentId: component.id, mensaje: error instanceof Error ? error.message : String(error) });
      }
    }
    return { maps, errores, avisos };
  }

  /**
   * El mapa completo y el índice de un componente, para verlos en la UI. null = todavía no se generó. No escribe nada:
   * solo lee lo guardado.
   */
  async view(projectId: string, componentId: string): Promise<MapView | null> {
    const { uow } = this.deps;
    const component = await uow.repos.components.get(componentId);
    if (component === null || component.projectId !== projectId) throw new NotFoundError('componente', componentId);
    const map = await uow.repos.projectMaps.get(componentId);
    if (map === null) return null;
    return { componentId, nombre: component.nombre, commit: map.commit, archivos: map.archivos, descritos: Object.keys(map.descripciones).length, generadaAt: map.generadaAt, indice: map.indice, mapa: map.mapa, archivo: this.filePath(componentId) };
  }

  /** Al dar de alta un componente: si el mapa viene marcado por defecto, se genera ya, sin esperar a la primera tarea. Nunca falla. */
  async autoGenerate(componentId: string): Promise<void> {
    try {
      if (!(await this.deps.settings.get()).mapaProyecto) return;
      await this.generate(componentId);
    } catch (error) {
      this.deps.logger.warn({ err: error, componentId }, 'Mapa: no se pudo generar al crear el componente');
    }
  }

  /** Ruta del archivo con el mapa completo, o null si no se escribe ninguno. */
  filePath(componentId: string): string | null {
    return this.deps.mapsDir === undefined ? null : join(this.deps.mapsDir, `${componentId}.md`);
  }

  /**
   * Lo que recibe el agente al lanzar un run: el índice de cada componente (con el mapa al día, regenerándolo si el
   * repo cambió) y la ruta del mapa completo. «Falla abierto»: si un componente no se puede escanear, el run sigue
   * con el mapa viejo o sin él. null = nada para decir (apagado, o ningún componente tiene mapa).
   */
  async contextFor(components: readonly ProjectComponent[]): Promise<string | null> {
    const blocks: string[] = [];
    for (const component of components) {
      const map = await this.fresh(component).catch((error: unknown) => {
        this.deps.logger.warn({ err: error, componente: component.nombre }, 'Mapa: no se pudo actualizar; el run sigue sin él');
        return null;
      });
      if (map === null) continue;
      const file = this.filePath(component.id);
      if (file !== null && !existsSync(file)) await this.writeFile(map).catch(() => undefined);
      blocks.push([map.indice, ...(file === null ? [] : [`Mapa completo de ${component.nombre}: ${file}`])].join('\n'));
    }
    if (blocks.length === 0) return null;
    const text = [
      'Este es un mapa del código, generado por un escaneo de patrones (no es un compilador): sirve para ubicarte, pero ante la duda manda el código.',
      'Si con el resumen alcanza para la tarea, no hace falta más. Si necesitás saber qué exporta o importa cada archivo, qué rutas y tablas hay, leé el mapa completo (la ruta está al final de cada componente).',
      '',
      ...blocks.flatMap((b) => [b, '']),
    ].join('\n');
    return text.length > MAX_PROMPT_CHARS ? `${text.slice(0, MAX_PROMPT_CHARS)}\n…[mapa recortado]` : text;
  }

  /** El mapa vigente del componente: el guardado si el repo no cambió; si no, uno nuevo (con tope de espera). */
  private async fresh(component: ProjectComponent): Promise<ProjectMap | null> {
    const saved = await this.deps.uow.repos.projectMaps.get(component.id);
    const head = await headCommit(component.cwd).catch(() => null);
    if (saved !== null && saved.commit === head) return saved;
    const regenerated = this.generate(component.id);
    regenerated.catch(() => undefined); // si vence la espera y falla después, no es un error sin atender
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), LAUNCH_TIMEOUT_MS);
    });
    try {
      return (await Promise.race([regenerated, timeout])) ?? saved;
    } catch (error) {
      if (saved !== null) return saved;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async generateNow(componentId: string): Promise<{ map: ProjectMap; aviso?: string }> {
    const { uow, logger } = this.deps;
    const component = await uow.repos.components.get(componentId);
    if (component === null) throw new NotFoundError('componente', componentId);
    const settings = await this.deps.settings.get();
    const previous = await uow.repos.projectMaps.get(componentId);
    const { describer } = this.deps;
    let result: ScanResult;
    try {
      result = await (this.deps.scan ?? scanComponent)({
        cwd: component.cwd,
        nombre: component.nombre,
        // Las descripciones ya hechas se reutilizan siempre; pedir nuevas solo si lo activó la persona.
        descripciones: previous?.descripciones ?? {},
        ...(settings.mapaDescripciones && describer !== undefined
          ? { describe: (files) => describeFiles({ files, excerpt: (path) => readExcerpt(component.cwd, path), engine: describer, ...(this.deps.secrets === undefined ? {} : { secrets: this.deps.secrets }) }) }
          : {}),
      });
    } catch {
      throw new ValidationError(`No se pudo escanear «${component.nombre}»: la carpeta ${component.cwd} no existe o no está dentro de un repositorio git.`);
    }
    const map = await uow.repos.projectMaps.save({
      projectId: component.projectId,
      componentId,
      commit: result.commit,
      archivos: result.archivos,
      indice: result.indice,
      mapa: result.mapa,
      descripciones: result.descripciones,
    });
    await this.writeFile(map).catch((error: unknown) => logger.warn({ err: error, componentId }, 'Mapa: no se pudo escribir el archivo'));
    if (settings.mapaVault) await this.writeNote(settings, component, map).catch((error: unknown) => logger.warn({ err: error, componentId }, 'Mapa: no se pudo escribir la nota en el vault'));
    if (result.aviso !== undefined) logger.warn({ componentId, aviso: result.aviso }, 'Mapa: descripciones incompletas');
    return { map, ...(result.aviso === undefined ? {} : { aviso: result.aviso }) };
  }

  private async writeFile(map: ProjectMap): Promise<void> {
    const path = this.filePath(map.componentId);
    if (path === null || this.deps.mapsDir === undefined) return;
    await mkdir(this.deps.mapsDir, { recursive: true });
    await writeAtomic(path, map.mapa);
  }

  /** Nota `mapa-<proyecto>-<componente>.md` en la subcarpeta mapas/ de las notas; solo se reescribe su bloque. */
  private async writeNote(settings: Settings, component: ProjectComponent, map: ProjectMap): Promise<void> {
    const carpeta = `${settings.obsidianCarpeta === '' ? 'tablero' : settings.obsidianCarpeta}/mapas`;
    const target = await resolveVault(settings.obsidianVault, carpeta, this.deps.logger, noteApp(settings.notasApp));
    if (target === null) return;
    const project = await this.deps.uow.repos.projects.get(component.projectId);
    const proyectoNota = project === null ? null : `proyecto-${kebab(project.nombre)}`;
    const path = join(target.folder, `mapa-${kebab(project?.nombre ?? 'proyecto')}-${kebab(component.nombre)}.md`);
    const existing = existsSync(path) ? await readFile(path, 'utf8') : '';
    if (existing !== '' && !existing.includes(`aisd_mapa: ${component.id}`)) return; // jamás se pisa una nota ajena
    const generada = new Date(map.generadaAt).toISOString().slice(0, 16).replace('T', ' ');
    const content = [
      '---',
      `fecha: ${generada.slice(0, 10)}`,
      'tipo: mapa',
      'estado: activo',
      `titulo: ${JSON.stringify(`Mapa de ${component.nombre}`)}`,
      ...(proyectoNota === null ? [] : [`proyecto: ${JSON.stringify(`[[${proyectoNota}]]`)}`]),
      `aisd_mapa: ${component.id}`,
      ...(map.commit === null ? [] : [`commit: ${map.commit}`]),
      `actualizada: ${JSON.stringify(generada)}`,
      `tags: [mapa${project === null ? '' : `, proyecto/${kebab(project.nombre)}`}]`,
      '---',
      BLOCK_START,
      inert(map.mapa),
      BLOCK_END,
    ].join('\n');
    const userText = userPart(existing);
    const full = `${content}\n${userText === '' ? '' : `\n${userText}`}`;
    if (full !== existing) await writeAtomic(path, full);
  }
}
