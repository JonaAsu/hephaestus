import type { SessionView } from '@aisd/core';
import type { ProjectSummary } from '../../api/client';
import { domainsOf } from '../../lib/domains';
import { matches } from '../../lib/text';

export interface DomainRef {
  nombre: string;
  color: string;
}

export interface SessionGroup {
  /** null = sesiones que no se pudieron asociar a ningún dominio. */
  dominio: DomainRef | null;
  sessions: SessionView[];
}

/**
 * Normaliza una ruta para compararla: macOS es insensible a mayúsculas, y las sesiones históricas
 * quedaron registradas con `projects/interno` mientras las nuevas usan `projects/Interno`.
 */
export function normalizePath(path: string): string {
  return path.replace(/\/+$/, '').toLowerCase();
}

/** ¿`inner` es la misma carpeta que `outer` o está dentro de ella? (comparación por segmentos, no por prefijo de texto) */
export function isWithin(inner: string, outer: string): boolean {
  const a = normalizePath(inner);
  const b = normalizePath(outer);
  return a === b || a.startsWith(`${b}/`);
}

/**
 * Decide a qué dominio pertenece una sesión:
 *  1. por los proyectos a los que está vinculada (decisión explícita de la persona); si son de varios
 *     dominios, gana el más frecuente;
 *  2. si no está vinculada, por contención: una sesión de grupo (`projects/Interno`) contiene los
 *     directorios de los componentes de los proyectos de ese dominio. Pero si abarca componentes de
 *     VARIOS dominios (p. ej. una sesión en la raíz `Desarrollo`), no pertenece a ninguno en particular.
 * Devuelve null si no hay forma de saberlo.
 */
export function classifySession(session: SessionView, projects: readonly ProjectSummary[]): DomainRef | null {
  const votes = new Map<string, { ref: DomainRef; count: number }>();
  for (const vinculo of session.vinculos) {
    if (!vinculo.dominio) continue;
    const entry = votes.get(vinculo.dominio.nombre);
    if (entry) entry.count += 1;
    else votes.set(vinculo.dominio.nombre, { ref: vinculo.dominio, count: 1 });
  }
  if (votes.size > 0) {
    // Más votos primero; el empate se desempata por nombre para que el resultado sea estable.
    return [...votes.values()].sort((a, b) => b.count - a.count || a.ref.nombre.localeCompare(b.ref.nombre))[0]!.ref;
  }

  const contained = new Map<string, DomainRef>();
  for (const project of projects) {
    if (!project.dominio) continue;
    const matches = project.componentes.some((c) => isWithin(c.cwd, session.cwd) || isWithin(session.cwd, c.cwd));
    if (matches) contained.set(project.dominio.nombre, { nombre: project.dominio.nombre, color: project.dominio.color });
  }
  return contained.size === 1 ? [...contained.values()][0]! : null;
}

/** Agrupa por dominio respetando el orden en que los dominios aparecen en los proyectos; "sin clasificar" al final. */
export function groupSessions(sessions: readonly SessionView[], projects: readonly ProjectSummary[]): SessionGroup[] {
  const order = domainsOf(projects).map((d) => d.nombre);

  const byDomain = new Map<string, SessionGroup>();
  const unclassified: SessionView[] = [];
  for (const session of sessions) {
    const dominio = classifySession(session, projects);
    if (dominio === null) {
      unclassified.push(session);
      continue;
    }
    const group = byDomain.get(dominio.nombre);
    if (group) group.sessions.push(session);
    else byDomain.set(dominio.nombre, { dominio, sessions: [session] });
  }

  const known = order.flatMap((name) => byDomain.get(name) ?? []);
  const extra = [...byDomain.values()].filter((g) => g.dominio && !order.includes(g.dominio.nombre));
  return [...known, ...extra, ...(unclassified.length > 0 ? [{ dominio: null, sessions: unclassified }] : [])];
}

/** Proyectos a los que todavía se puede vincular la sesión (excluye los que ya lo están). */
export function linkableProjects(session: SessionView, projects: readonly ProjectSummary[]): ProjectSummary[] {
  const linked = new Set(session.vinculos.map((v) => v.projectId));
  return projects.filter((p) => !linked.has(p.id));
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Qué sesiones mostrar según su situación. */
export type SessionEstado = 'todas' | 'libres' | 'ocupadas' | 'vinculadas' | 'sin-vincular';

export interface SessionFilter {
  texto: string;
  /** null = cualquier dominio. */
  dominio: string | null;
  estado: SessionEstado;
  /** Incluir las archivadas (que, además, nunca aparecen salvo que se pidan). */
  archivadas: boolean;
  /** Solo las vinculadas a este proyecto (enlace desde Proyectos); null = todas. */
  proyecto: string | null;
}

export const NO_SESSION_FILTER: SessionFilter = { texto: '', dominio: null, estado: 'todas', archivadas: false, proyecto: null };

/** La búsqueda mira el título, el id, la ruta, la rama y los proyectos vinculados (sin acentos ni mayúsculas). */
export function matchesSession(session: SessionView, texto: string): boolean {
  const campos = [session.titulo ?? '', session.sessionRef, session.cwd, session.rama ?? '', ...session.vinculos.map((v) => v.proyecto)].join(' ');
  return matches(campos, texto);
}

/** Aplica todos los filtros de la lista (texto, dominio, estado, archivadas, proyecto). */
export function filterSessions(sessions: readonly SessionView[], filter: SessionFilter, projects: readonly ProjectSummary[]): SessionView[] {
  return sessions.filter((s) => {
    if (!filter.archivadas && s.archivada) return false;
    if (filter.proyecto !== null && !s.vinculos.some((v) => v.projectId === filter.proyecto)) return false;
    if (filter.texto.trim() !== '' && !matchesSession(s, filter.texto)) return false;
    if (filter.estado === 'libres' && s.ocupada !== undefined) return false;
    if (filter.estado === 'ocupadas' && s.ocupada === undefined) return false;
    if (filter.estado === 'vinculadas' && s.vinculos.length === 0) return false;
    if (filter.estado === 'sin-vincular' && s.vinculos.length > 0) return false;
    if (filter.dominio !== null && classifySession(s, projects)?.nombre !== filter.dominio) return false;
    return true;
  });
}

/** Las sesiones en el orden en que se ven en la lista (para ↑/↓ y para elegir la primera). */
export function visibleOrderSessions(groups: readonly SessionGroup[], collapsed: ReadonlySet<string>): SessionView[] {
  return groups.flatMap((g) => (collapsed.has(g.dominio?.nombre ?? '∅') ? [] : g.sessions));
}

/** La sesión por su `sessionRef`, si está. */
export function findSession(sessions: readonly SessionView[], ref: string | null): SessionView | null {
  return ref === null ? null : (sessions.find((s) => s.sessionRef === ref) ?? null);
}

/** Desde cuántos tokens de contexto una sesión se considera pesada: cada turno vuelve a leerlo todo. */
export const CONTEXTO_PESADO = 100_000;

export const isHeavySession = (session: Pick<SessionView, 'contextoTokens'>): boolean => (session.contextoTokens ?? 0) > CONTEXTO_PESADO;
