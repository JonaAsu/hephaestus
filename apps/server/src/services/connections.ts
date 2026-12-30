import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  NotFoundError,
  type ComponentConnection,
  type ConnectionsSyncResult,
  type ConnectionsView,
  type DbEntorno,
  type DbEnvReading,
  type DbHost,
  type DbPermiso,
  type ExtraBase,
  type Logger,
  type McpServerSpec,
  type Project,
  type ProjectComponent,
  type ProjectMcpHost,
  type ProjectMcpServer,
  type UnitOfWork,
  type WholeServer,
} from '@aisd/core';
import { ValidationError } from './errors';

const STORE_KEY = 'interno.conexiones';
const MCP_FILE = '.mcp.json';
/** Reconoce en un `.mcp.json` lo que escribió este módulo: lo demás que tenga el archivo no se toca. */
const MANAGED_SERVER_FILE = '/app/server.js';
/** El MCP es de SQL Server: otro motor se muestra, pero no recibe MCP. */
const MSSQL_DRIVERS = new Set(['sqlsrv', 'mssql', 'sqlserver']);
/** Lo que va a parar a un argumento de `docker exec`: sin comas (la lista de bases se separa por coma) ni guiones al principio. */
const SAFE_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$/u;
const SAFE_CONTAINER = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
/** Sin los separadores de MSSQL_SCOPE (`;`, `=`, `|`); admite `host\\instancia`. */
const ALL_BASES = '*';
/** Leer y usar funciones no cambia datos. Lo demás se pide a propósito. */
const PERMISOS_INICIALES: readonly DbPermiso[] = ['funciones'];
/**
 * Producción no admite escritura directa ni linked servers, sea lo que sea que se haya marcado antes de clasificar el
 * host: el contenedor de producción tiene su modo fijo y los ignora igual. Los procedimientos sí: son procesos ya probados.
 */
const PROHIBIDOS_EN_PRODUCCION: ReadonlySet<DbPermiso> = new Set(['escritura', 'linked']);

/**
 * El MCP de escritura de producción: lo abre una persona a mano, por una ventana de tiempo, fuera de Hephaestus.
 * Hephaestus nunca lo levanta ni lo asigna a un proyecto; si una sesión lo recibe por la configuración de Claude Code,
 * cada llamada pide aprobación en la UI y, sin quien apruebe, queda bloqueado.
 */
export const MCP_ESCRITURA_PRODUCCION = 'mssql-produccion-escritura';
const SAFE_HOST = /^[a-zA-Z0-9][a-zA-Z0-9_.\\-]*$/;

interface StoredConnection {
  host: string;
  base: string;
  appEnv: string | null;
  manual: boolean;
  actualizadaAt: number;
}

interface Store {
  hosts: DbHost[];
  componentes: Record<string, StoredConnection>;
  /** Bases de consulta que un proyecto suma a mano, por proyecto. */
  adicionales: Record<string, ExtraBase[]>;
  /** Hosts enteros que un proyecto suma para consultar, por proyecto. */
  servidoresCompletos: Record<string, WholeServer[]>;
  /** Lo que cada proyecto puede hacer en cada host. Sin entrada = los permisos iniciales. */
  permisos: Record<string, Record<string, DbPermiso[]>>;
}

/** Solo estas variables se leen del `.env`: usuario y clave no salen nunca del archivo. */
export function parseDbEnv(text: string): DbEnvReading | null {
  const values = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?(APP_ENV|DB_CONNECTION|DB_HOST|DB_DATABASE)\s*=\s*(.*?)\s*$/);
    if (match === null) continue;
    const quoted = match[2]!.match(/^(["'])(.*)\1$/);
    const value = quoted === null ? match[2]!.replace(/\s+#.*$/, '').trim() : quoted[2]!;
    if (value !== '') values.set(match[1]!, value);
  }
  if (!values.has('DB_HOST') && !values.has('DB_DATABASE')) return null;
  return { host: values.get('DB_HOST') ?? null, base: values.get('DB_DATABASE') ?? null, appEnv: values.get('APP_ENV') ?? null, driver: values.get('DB_CONNECTION') ?? null };
}

/** Qué entorno sugiere APP_ENV. Es solo una pista: `local` apuntando a la base de testing es lo normal. */
export function entornoFromAppEnv(appEnv: string | null): DbEntorno | null {
  const value = appEnv?.trim().toLowerCase() ?? '';
  if (['production', 'produccion', 'producción', 'prod'].includes(value)) return 'produccion';
  if (['testing', 'test', 'staging', 'qa', 'pruebas'].includes(value)) return 'testing';
  if (['local', 'dev', 'develop', 'development', 'desarrollo'].includes(value)) return 'desarrollo';
  return null;
}

export interface ConnectionsDeps {
  uow: UnitOfWork;
  logger: Logger;
  now?: () => number;
  /** Lee el `.env` de una carpeta; null si no existe. Inyectable en tests. */
  readEnv?: (cwd: string) => string | null;
}

const readEnvFile = (cwd: string): string | null => {
  try {
    return readFileSync(join(cwd, '.env'), 'utf8');
  } catch {
    return null;
  }
};

/**
 * Las conexiones de base de cada proyecto. La tabla de hosts es la que decide: un host que no está, o que está sin
 * contenedor, no le da MCP a nadie, así un `.env` cambiado a mano hacia otro ambiente nunca abre un acceso solo. Lo
 * guardado cambia únicamente al sincronizar (sesión o componente nuevos, o el botón) o a mano; en el medio el `.env`
 * se puede tocar para una prueba y la vista lo marca como diferencia.
 */
export class ConnectionsService {
  private readonly now: () => number;
  private readonly readEnv: (cwd: string) => string | null;

  constructor(private readonly deps: ConnectionsDeps) {
    this.now = deps.now ?? Date.now;
    this.readEnv = deps.readEnv ?? readEnvFile;
  }

  private async load(): Promise<Store> {
    const raw = await this.deps.uow.repos.settings.get(STORE_KEY);
    if (raw === null) return { hosts: [], componentes: {}, adicionales: {}, servidoresCompletos: {}, permisos: {} };
    try {
      const parsed = JSON.parse(raw) as Partial<Store>;
      return { hosts: parsed.hosts ?? [], componentes: parsed.componentes ?? {}, adicionales: parsed.adicionales ?? {}, servidoresCompletos: parsed.servidoresCompletos ?? {}, permisos: parsed.permisos ?? {} };
    } catch (error) {
      this.deps.logger.warn({ err: error }, 'no se pudo leer la tabla de conexiones');
      return { hosts: [], componentes: {}, adicionales: {}, servidoresCompletos: {}, permisos: {} };
    }
  }

  private save(store: Store): Promise<void> {
    return this.deps.uow.repos.settings.set(STORE_KEY, JSON.stringify(store));
  }

  private detect(cwd: string): DbEnvReading | null {
    const text = this.readEnv(cwd);
    return text === null ? null : parseDbEnv(text);
  }

  private describe(component: ProjectComponent, project: Project, store: Store): ComponentConnection {
    const guardada = store.componentes[component.id] ?? null;
    const detectada = this.detect(component.cwd);
    const host = guardada?.host ?? detectada?.host ?? null;
    const appEnv = guardada?.appEnv ?? detectada?.appEnv ?? null;
    const fila = host === null ? undefined : store.hosts.find((h) => h.host === host);
    const sugerido = entornoFromAppEnv(appEnv);
    const entorno = fila?.entorno ?? sugerido;
    const mcp = fila?.mcp ?? null;
    const difiere = guardada !== null && detectada !== null && (guardada.host !== detectada.host || guardada.base !== detectada.base);

    const avisos: string[] = [];
    if (host !== null && fila === undefined) avisos.push(`El host ${host} no está en la tabla: no recibe MCP hasta clasificarlo.`);
    if (fila !== undefined && fila.mcp === null) avisos.push(`El host ${host} no tiene un contenedor MCP asignado.`);
    if (fila !== undefined && sugerido !== null && sugerido !== fila.entorno && (sugerido === 'produccion' || fila.entorno === 'produccion')) {
      avisos.push(`APP_ENV dice ${appEnv} pero el host ${host} figura como ${fila.entorno}: revisá cuál es el correcto.`);
    }
    if (detectada?.driver != null && !MSSQL_DRIVERS.has(detectada.driver.toLowerCase())) avisos.push(`Usa ${detectada.driver}: el MCP es solo para SQL Server.`);

    return {
      componentId: component.id,
      componente: component.nombre,
      cwd: component.cwd,
      projectId: project.id,
      proyecto: project.nombre,
      guardada,
      detectada,
      difiere,
      entorno,
      entornoOrigen: fila !== undefined ? 'tabla' : sugerido !== null ? 'app_env' : null,
      mcp,
      avisos,
    };
  }

  async view(): Promise<ConnectionsView> {
    const { repos } = this.deps.uow;
    const [store, projects] = await Promise.all([this.load(), repos.projects.list()]);
    const conexiones: ComponentConnection[] = [];
    for (const project of projects) {
      for (const component of await repos.components.listByProject(project.id)) conexiones.push(this.describe(component, project, store));
    }
    const pendientes = new Map<string, { host: string; sugerido: DbEntorno | null; componentes: string[] }>();
    for (const conexion of conexiones) {
      const host = conexion.guardada?.host ?? conexion.detectada?.host ?? null;
      if (host === null || store.hosts.some((h) => h.host === host)) continue;
      const fila = pendientes.get(host) ?? { host, sugerido: entornoFromAppEnv(conexion.guardada?.appEnv ?? conexion.detectada?.appEnv ?? null), componentes: [] };
      fila.componentes.push(conexion.componente);
      pendientes.set(host, fila);
    }
    const adicionales = Object.entries(store.adicionales).flatMap(([projectId, items]) => items.map((item) => ({ projectId, ...item, mcp: store.hosts.find((h) => h.host === item.host)?.mcp ?? null })));
    const servidoresCompletos = Object.entries(store.servidoresCompletos).flatMap(([projectId, items]) => items.map((item) => ({ projectId, ...item, mcp: store.hosts.find((h) => h.host === item.host)?.mcp ?? null })));
    return { hosts: store.hosts, conexiones, sinClasificar: [...pendientes.values()], adicionales, servidoresCompletos };
  }

  private validateHost(input: { host: string; mcp: string | null }): void {
    if (!SAFE_HOST.test(input.host.trim())) throw new ValidationError(`Host inválido: ${input.host}`);
    if (input.mcp !== null && !SAFE_CONTAINER.test(input.mcp)) throw new ValidationError(`Nombre de contenedor inválido: ${input.mcp}`);
  }

  async addHost(input: Omit<DbHost, 'id'>): Promise<DbHost> {
    this.validateHost(input);
    const store = await this.load();
    if (store.hosts.some((h) => h.host === input.host)) throw new ValidationError(`El host ${input.host} ya está en la tabla`);
    const host: DbHost = { id: randomUUID(), ...input };
    await this.save({ ...store, hosts: [...store.hosts, host] });
    return host;
  }

  async updateHost(id: string, patch: Partial<Omit<DbHost, 'id'>>): Promise<DbHost> {
    const store = await this.load();
    const current = store.hosts.find((h) => h.id === id);
    if (current === undefined) throw new NotFoundError('host', id);
    const next: DbHost = { ...current, ...patch };
    this.validateHost(next);
    if (store.hosts.some((h) => h.id !== id && h.host === next.host)) throw new ValidationError(`El host ${next.host} ya está en la tabla`);
    await this.save({ ...store, hosts: store.hosts.map((h) => (h.id === id ? next : h)) });
    return next;
  }

  async removeHost(id: string): Promise<void> {
    const store = await this.load();
    if (!store.hosts.some((h) => h.id === id)) throw new NotFoundError('host', id);
    await this.save({ ...store, hosts: store.hosts.filter((h) => h.id !== id) });
  }

  private async component(componentId: string): Promise<ProjectComponent> {
    const component = await this.deps.uow.repos.components.get(componentId);
    if (component === null) throw new NotFoundError('componente', componentId);
    return component;
  }

  /** Fija a mano la conexión de un componente: sincronizar ya no la pisa hasta volver al `.env`. */
  async setManual(componentId: string, input: { host: string; base: string }): Promise<void> {
    const component = await this.component(componentId);
    if (input.host.trim() === '' || input.base.trim() === '') throw new ValidationError('El host y la base son obligatorios');
    if (!SAFE_HOST.test(input.host.trim())) throw new ValidationError(`Host inválido: ${input.host}`);
    if (!SAFE_NAME.test(input.base)) throw new ValidationError(`Nombre de base inválido: ${input.base}`);
    const store = await this.load();
    const appEnv = this.detect(component.cwd)?.appEnv ?? null;
    store.componentes[componentId] = { host: input.host.trim(), base: input.base.trim(), appEnv, manual: true, actualizadaAt: this.now() };
    await this.save(store);
  }

  /** Vuelve a lo que dice el `.env` (o a nada, si no declara una base). */
  async resetToEnv(componentId: string): Promise<void> {
    const component = await this.component(componentId);
    const store = await this.load();
    const stored = this.storedFromEnv(component.cwd);
    if (stored === null) delete store.componentes[componentId];
    else store.componentes[componentId] = stored;
    await this.save(store);
  }

  /**
   * Las bases de consulta de un proyecto, además de las de sus componentes. Sumar una no toca la imagen ni el contenedor:
   * cada proceso del MCP recibe su alcance al abrirse. No relee ningún `.env`, solo deja al día los `.mcp.json`.
   */
  async setAdditional(projectId: string, items: readonly ExtraBase[]): Promise<ConnectionsSyncResult> {
    const { repos } = this.deps.uow;
    const [project, components] = await Promise.all([repos.projects.get(projectId), repos.components.listByProject(projectId)]);
    if (project === null) throw new NotFoundError('proyecto', projectId);
    const store = await this.load();
    const adicionales: ExtraBase[] = [];
    for (const item of items) {
      const host = item.host.trim();
      const base = item.base.trim();
      if (!SAFE_NAME.test(base)) throw new ValidationError(`Nombre de base inválido: ${item.base}`);
      if (store.hosts.find((h) => h.host === host)?.mcp == null) throw new ValidationError(`El host ${host} no tiene un contenedor MCP asignado`);
      if (!adicionales.some((a) => a.host === host && a.base.toLowerCase() === base.toLowerCase())) adicionales.push({ host, base });
    }
    const next = { ...store, adicionales: { ...store.adicionales, [projectId]: adicionales } };
    await this.save(next);
    return writeMcpFiles(components, this.serversOf(project, components, next));
  }

  /** Hosts enteros para consultar, para requerimientos que cruzan bases. Tampoco toca el contenedor ni relee ningún `.env`. */
  async setWholeServers(projectId: string, items: readonly WholeServer[]): Promise<ConnectionsSyncResult> {
    const { repos } = this.deps.uow;
    const [project, components] = await Promise.all([repos.projects.get(projectId), repos.components.listByProject(projectId)]);
    if (project === null) throw new NotFoundError('proyecto', projectId);
    const store = await this.load();
    const servidores: WholeServer[] = [];
    for (const item of items) {
      const host = item.host.trim();
      if (store.hosts.find((h) => h.host === host)?.mcp == null) throw new ValidationError(`El host ${host} no tiene un contenedor MCP asignado`);
      if (!servidores.some((s) => s.host === host)) servidores.push({ host });
    }
    const next = { ...store, servidoresCompletos: { ...store.servidoresCompletos, [projectId]: servidores } };
    await this.save(next);
    return writeMcpFiles(components, this.serversOf(project, components, next));
  }

  /** Qué puede hacer el agente del proyecto en un host. Tampoco toca el contenedor: el MCP lo recibe al abrirse. */
  async setPermissions(projectId: string, host: string, permisos: readonly DbPermiso[]): Promise<ConnectionsSyncResult> {
    const { repos } = this.deps.uow;
    const [project, components] = await Promise.all([repos.projects.get(projectId), repos.components.listByProject(projectId)]);
    if (project === null) throw new NotFoundError('proyecto', projectId);
    const store = await this.load();
    const fila = store.hosts.find((h) => h.host === host);
    if (fila?.mcp == null) throw new ValidationError(`El host ${host} no tiene un contenedor MCP asignado`);
    if (fila.entorno === 'produccion' && permisos.some((p) => PROHIBIDOS_EN_PRODUCCION.has(p))) throw new ValidationError('Producción no admite escritura directa ni linked servers');
    const next = { ...store, permisos: { ...store.permisos, [projectId]: { ...store.permisos[projectId], [host]: [...new Set(permisos)] } } };
    await this.save(next);
    return writeMcpFiles(components, this.serversOf(project, components, next));
  }

  private storedFromEnv(cwd: string): StoredConnection | null {
    const detected = this.detect(cwd);
    if (detected?.host == null || detected.base === null) return null;
    return { host: detected.host, base: detected.base, appEnv: detected.appEnv, manual: false, actualizadaAt: this.now() };
  }

  /** Los servidores MCP que le tocan a un proyecto según lo guardado: uno por contenedor, con solo sus bases. */
  async projectServers(projectId: string): Promise<Record<string, McpServerSpec>> {
    const { repos } = this.deps.uow;
    const [store, project, components] = await Promise.all([this.load(), repos.projects.get(projectId), repos.components.listByProject(projectId)]);
    if (project === null) return {};
    return this.serversOf(project, components, store);
  }

  /** Lo que recibe un proyecto: se muestra en Proyectos y Conexiones, y de acá salen los argumentos del MCP. */
  async projectMcp(projectId: string): Promise<ProjectMcpServer[]> {
    const { repos } = this.deps.uow;
    const [store, project, components] = await Promise.all([this.load(), repos.projects.get(projectId), repos.components.listByProject(projectId)]);
    if (project === null) throw new NotFoundError('proyecto', projectId);
    return this.modelOf(project, components, store);
  }

  private modelOf(project: Project, components: readonly ProjectComponent[], store: Store): ProjectMcpServer[] {
    const byContainer = new Map<string, { entorno: DbEntorno; hosts: Map<string, ProjectMcpHost> }>();
    const hostOf = (host: string): ProjectMcpHost | null => {
      if (!SAFE_HOST.test(host)) return null;
      const fila = store.hosts.find((h) => h.host === host);
      if (fila?.mcp == null) return null;
      const entry = byContainer.get(fila.mcp) ?? { entorno: fila.entorno, hosts: new Map<string, ProjectMcpHost>() };
      byContainer.set(fila.mcp, entry);
      const guardados = store.permisos[project.id]?.[host] ?? PERMISOS_INICIALES;
      const item = entry.hosts.get(host) ?? { host, bases: [], consulta: [], completo: false, permisos: fila.entorno === 'produccion' ? guardados.filter((p) => !PROHIBIDOS_EN_PRODUCCION.has(p)) : [...guardados] };
      entry.hosts.set(host, item);
      return item;
    };
    const includes = (list: readonly string[], base: string) => list.some((b) => b.toLowerCase() === base.toLowerCase());
    for (const component of components) {
      const guardada = store.componentes[component.id];
      if (guardada === undefined || !SAFE_NAME.test(guardada.base)) continue;
      const item = hostOf(guardada.host);
      if (item !== null && !includes(item.bases, guardada.base)) item.bases.push(guardada.base);
    }
    for (const { host, base } of store.adicionales[project.id] ?? []) {
      if (!SAFE_NAME.test(base)) continue;
      const item = hostOf(host);
      // Si la base ya es de un componente del proyecto, sigue siendo suya: la lista de consulta no le quita permisos.
      if (item !== null && !includes(item.bases, base) && !includes(item.consulta, base)) item.consulta.push(base);
    }
    for (const { host } of store.servidoresCompletos[project.id] ?? []) {
      const item = hostOf(host);
      if (item !== null) item.completo = true;
    }
    const usados = new Set<string>();
    return [...byContainer].map(([contenedor, { entorno, hosts }]) => {
      const nombre = usados.has(`mssql-${entorno}`) ? `mssql-${entorno}-${contenedor}` : `mssql-${entorno}`;
      usados.add(nombre);
      return { nombre, contenedor, entorno, hosts: [...hosts.values()] };
    });
  }

  private serversOf(project: Project, components: readonly ProjectComponent[], store: Store): Record<string, McpServerSpec> {
    const servers: Record<string, McpServerSpec> = {};
    for (const { nombre, contenedor, hosts } of this.modelOf(project, components, store)) {
      const soloLectura = hosts.filter((h) => h.consulta.length > 0 || h.completo);
      servers[nombre] = {
        command: 'docker',
        args: [
          'exec',
          '-i',
          '-e',
          `MSSQL_SCOPE=${hosts.map((h) => `${h.host}=${[...h.bases, ...h.consulta, ...(h.completo ? [ALL_BASES] : [])].join('|')}`).join(';')}`,
          ...(soloLectura.length === 0 ? [] : ['-e', `MSSQL_SCOPE_READONLY=${soloLectura.map((h) => `${h.host}=${[...h.consulta, ...(h.completo ? [ALL_BASES] : [])].join('|')}`).join(';')}`]),
          '-e',
          `MSSQL_SCOPE_RULES=${hosts.map((h) => `${h.host}=${h.permisos.join(',')}`).join(';')}`,
          '-e',
          `MCP_PROJECT=${project.nombre}`,
          contenedor,
          'node',
          MANAGED_SERVER_FILE,
        ],
      };
    }
    return servers;
  }

  /**
   * Toma lo que dice el `.env` de cada componente (salvo los fijados a mano) y deja al día el `.mcp.json` de sus
   * carpetas. Corre al iniciar una sesión o un componente nuevos, y con el botón: nunca en segundo plano.
   */
  async syncProject(projectId: string): Promise<ConnectionsSyncResult> {
    const { repos } = this.deps.uow;
    const [project, components] = await Promise.all([repos.projects.get(projectId), repos.components.listByProject(projectId)]);
    if (project === null) throw new NotFoundError('proyecto', projectId);
    const store = await this.load();
    let changed = false;
    for (const component of components) {
      const current = store.componentes[component.id];
      if (current?.manual === true) continue;
      const stored = this.storedFromEnv(component.cwd);
      if (stored === null || (stored.host === current?.host && stored.base === current.base && stored.appEnv === current.appEnv)) continue;
      store.componentes[component.id] = stored;
      changed = true;
    }
    if (changed) await this.save(store);

    return writeMcpFiles(components, this.serversOf(project, components, store));
  }
}

function writeMcpFiles(components: readonly ProjectComponent[], servers: Readonly<Record<string, McpServerSpec>>): ConnectionsSyncResult {
  const result: ConnectionsSyncResult = { escritos: [], avisos: [] };
  for (const component of components) {
    if (!existsSync(component.cwd)) continue;
    try {
      if (writeMcpFile(component.cwd, servers)) result.escritos.push(join(component.cwd, MCP_FILE));
    } catch (error) {
      result.avisos.push(`${component.nombre}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return result;
}

const PERMISO_EN_NOTA: Record<DbPermiso, string> = { funciones: 'funciones', escritura: 'escritura con run_query', sp: 'procedimientos con execute_procedure', linked: 'lectura por linked servers con read_data' };

const scopeArg = (spec: McpServerSpec, name: string): Array<[string, string[]]> => {
  const value = spec.args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1) ?? '';
  return value === '' ? [] : value.split(';').map((part) => {
    const [host, bases] = part.split('=');
    return [host!, bases!.split('|')];
  });
};

/** Lo que se le agrega al prompt de una sesión nueva: qué base tiene y por dónde consultarla. Vacío si no hay ninguna. */
export function mcpPromptNote(servers: Readonly<Record<string, McpServerSpec>>): string {
  const lines = Object.entries(servers).flatMap(([name, spec]) => {
    const consulta = new Map(scopeArg(spec, 'MSSQL_SCOPE_READONLY'));
    const reglas = new Map((spec.args.find((arg) => arg.startsWith('MSSQL_SCOPE_RULES='))?.slice('MSSQL_SCOPE_RULES='.length) ?? '').split(';').map((part) => part.split('=') as [string, string]));
    return scopeArg(spec, 'MSSQL_SCOPE').map(([host, bases]) => {
      const soloConsulta = consulta.get(host) ?? [];
      const describir = (b: string) => (b === ALL_BASES ? 'todas las demás bases (solo consulta)' : soloConsulta.includes(b) ? `${b} (solo consulta)` : b);
      const permisos = (reglas.get(host) ?? '').split(',').filter(Boolean);
      return `- ${name}, host ${host}: ${bases.map(describir).join(', ')}. Permitido: lectura${permisos.map((p) => `, ${PERMISO_EN_NOTA[p as DbPermiso]}`).join('')}.`;
    });
  });
  if (lines.length === 0) return '';
  return `\n\n## Base de datos\n\nPara consultar la base usá estos servidores MCP, en vez de conectarte por tu cuenta. Migraciones, seeders, tests y scripts largos siguen por el framework del proyecto. Una misma base puede existir en varios hosts sin los mismos datos: si un servidor MCP atiende más de un host, indicá siempre \`server\`.\n${lines.join('\n')}`;
}

/** Actualiza los servidores de este módulo en un `.mcp.json` sin tocar los demás. Devuelve si escribió. */
export function writeMcpFile(cwd: string, servers: Readonly<Record<string, McpServerSpec>>): boolean {
  const path = join(cwd, MCP_FILE);
  let current: Record<string, unknown> | null = null;
  if (existsSync(path)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      throw new Error(`${MCP_FILE} no es JSON válido: no se toca`);
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error(`${MCP_FILE} tiene un formato inesperado: no se toca`);
    current = parsed as Record<string, unknown>;
  }
  if (current === null && Object.keys(servers).length === 0) return false;

  const previous = current?.['mcpServers'];
  const others = Object.fromEntries(Object.entries(typeof previous === 'object' && previous !== null ? previous : {}).filter(([, spec]) => !isManaged(spec)));
  const next = `${JSON.stringify({ ...current, mcpServers: { ...others, ...servers } }, null, 2)}\n`;
  if (existsSync(path) && readFileSync(path, 'utf8') === next) return false;
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, next);
  renameSync(temp, path);
  return true;
}

const isManaged = (spec: unknown): boolean => {
  const args = (spec as { args?: unknown } | null)?.args;
  return Array.isArray(args) && args.includes(MANAGED_SERVER_FILE);
};
