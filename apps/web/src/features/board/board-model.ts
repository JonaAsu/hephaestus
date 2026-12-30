import type { BoardCard, TaskEstado } from '@aisd/core';
import type { ProjectSummary } from '../../api/client';
import { sinAcentos as normalize } from '../../lib/text';
import { USER_TASK_TRANSITIONS, canUserTransition } from '@aisd/core/states';
import { msg, t } from '../../i18n';

export interface ColumnDef {
  estado: TaskEstado;
  titulo: string;
  /** Color del punto de la cabecera (tokens del diseño). */
  color: string;
}

export const COLUMNS: readonly ColumnDef[] = [
  { estado: 'backlog', titulo: msg('Backlog'), color: 'var(--color-ink-mute)' },
  { estado: 'lista', titulo: msg('Lista'), color: 'var(--color-lista)' },
  { estado: 'encolada', titulo: msg('Encolada'), color: 'var(--color-warn)' },
  { estado: 'ejecutando', titulo: msg('Ejecutando'), color: 'var(--color-run)' },
  { estado: 'revision', titulo: msg('Revisión'), color: 'var(--color-revision)' },
  { estado: 'hecha', titulo: msg('Hecha'), color: 'var(--color-ok)' },
  { estado: 'fallida', titulo: msg('Fallida'), color: 'var(--color-bad)' },
];

/** En qué busca el texto libre. */
export type SearchField = 'todo' | 'titulo' | 'descripcion' | 'id';

export interface BoardFilter {
  /** Nombre del dominio; null/'' = todos. */
  dominio: string | null;
  /** Id del proyecto; null = todos (dentro del dominio elegido, si hay uno). */
  proyecto: string | null;
  /** Texto libre; dónde busca lo decide `campo`. */
  texto: string;
  /** null = todos los estados. */
  estado: TaskEstado | null;
  /** Id del agente de alguno de sus pasos; null = cualquiera. */
  agente: string | null;
  /** Id del plan del que salió; null = cualquiera (también las sueltas). */
  plan: string | null;
  /** `todo` = título, descripción, proyecto, dominio, agente, modelo e id. */
  campo: SearchField;
}

export const NO_FILTER: BoardFilter = { dominio: null, proyecto: null, texto: '', estado: null, agente: null, plan: null, campo: 'todo' };

/**
 * Id corto de una tarea para mostrar y buscar: los últimos 6 caracteres de su UUID. Los primeros no sirven: en un UUID v7
 * son la hora de creación y las tareas creadas en el mismo minuto los comparten.
 */
export const taskRef = (id: string): string => id.replace(/-/g, '').slice(-6).toLowerCase();

/** Cuántos de los filtros extra (los que están detrás del botón «Filtros») están puestos. */
export const extraFilterCount = (filter: BoardFilter): number => Number(filter.estado !== null) + Number(filter.agente !== null) + Number(filter.plan !== null) + Number(filter.campo !== 'todo');

/** Proyectos que ofrece el filtro: los del dominio elegido, o todos si no hay dominio. */
export function projectsOfDomain(projects: readonly ProjectSummary[], dominio: string | null): ProjectSummary[] {
  return dominio ? projects.filter((p) => p.dominio?.nombre === dominio) : [...projects];
}

/**
 * Cambia el dominio del filtro. Si el proyecto elegido no es del dominio nuevo, se suelta: dominio y
 * proyecto nunca quedan en contradicción (el tablero se vería vacío sin motivo aparente).
 */
export function withDomain(filter: BoardFilter, dominio: string | null, projects: readonly ProjectSummary[]): BoardFilter {
  const keep = filter.proyecto !== null && (dominio === null || projects.find((p) => p.id === filter.proyecto)?.dominio?.nombre === dominio);
  return { ...filter, dominio, proyecto: keep ? filter.proyecto : null };
}

export function filterCards(cards: readonly BoardCard[], filter: BoardFilter): BoardCard[] {
  // «#a1b2c3» es como se muestra el id: el numeral no forma parte de lo que se busca.
  const needle = normalize(filter.texto.trim().replace(/^#/, ''));
  return cards.filter((card) => {
    if (filter.dominio && card.dominio?.nombre !== filter.dominio) return false;
    if (filter.proyecto && card.proyecto.id !== filter.proyecto) return false;
    if (filter.estado !== null && card.estado !== filter.estado) return false;
    if (filter.agente !== null && card.paso?.agentId !== filter.agente && !card.pasos.some((p) => p.agentId === filter.agente)) return false;
    if (filter.plan !== null && card.plan?.id !== filter.plan) return false;
    if (needle === '') return true;
    const ids = [card.id, taskRef(card.id)];
    const campos: Record<SearchField, readonly string[]> = {
      titulo: [card.titulo],
      descripcion: [card.descripcion],
      id: ids,
      todo: [card.titulo, card.descripcion, card.plan?.nombre ?? '', card.proyecto.nombre, card.dominio?.nombre ?? '', ...card.pasos.map((p) => p.agentId), card.paso?.agentId ?? '', card.paso?.modelo ?? '', ...ids],
    };
    return campos[filter.campo].some((value) => normalize(value).includes(needle));
  });
}

/**
 * Agrupa por estado y ordena cada columna según su semántica:
 *  - Encolada: FIFO real (por enqueuedAt): es el orden en que el worker las va a tomar.
 *  - Ejecutando: la que arrancó primero, arriba.
 *  - Hecha/Fallida/Revisión: lo más reciente primero (es lo que se quiere mirar).
 *  - Backlog/Lista: el orden manual del tablero.
 */
export function groupByEstado(cards: readonly BoardCard[]): Record<TaskEstado, BoardCard[]> {
  const groups = Object.fromEntries(COLUMNS.map((c) => [c.estado, [] as BoardCard[]])) as Record<TaskEstado, BoardCard[]>;
  for (const card of cards) groups[card.estado].push(card);

  groups.encolada.sort((a, b) => (a.enqueuedAt ?? a.createdAt) - (b.enqueuedAt ?? b.createdAt));
  groups.ejecutando.sort((a, b) => (a.ultimoRun?.startedAt ?? a.updatedAt) - (b.ultimoRun?.startedAt ?? b.updatedAt));
  for (const estado of ['revision', 'hecha', 'fallida'] as const) groups[estado].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const estado of ['backlog', 'lista'] as const) groups[estado].sort((a, b) => a.orden - b.orden || a.createdAt - b.createdAt);
  return groups;
}

// --- Vista de lista -----------------------------------------------------------------------------

export type ListSortKey = 'estado' | 'titulo' | 'actualizado';

export interface ListSort {
  key: ListSortKey;
  dir: 'asc' | 'desc';
}

/** Por defecto la lista sigue el orden del kanban: columna por columna y, dentro, el orden de cada columna. */
export const DEFAULT_LIST_SORT: ListSort = { key: 'estado', dir: 'asc' };

/** Al ordenar por primera vez una columna: lo reciente arriba en «Actualizado», alfabético en el resto. */
export function nextListSort(current: ListSort, key: ListSortKey): ListSort {
  if (current.key === key) return { key, dir: current.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: key === 'actualizado' ? 'desc' : 'asc' };
}

export interface ListProjectGroup {
  id: string;
  nombre: string;
  cards: BoardCard[];
}

export interface ListDomainGroup {
  /** null = proyectos sin dominio. */
  dominio: { id: string; nombre: string; color: string } | null;
  total: number;
  proyectos: ListProjectGroup[];
}

/**
 * Separa la lista por dominio y proyecto, respetando el orden que ya traen las tarjetas dentro de cada proyecto. Los
 * dominios siguen el orden en que se definieron, los proyectos van por nombre y lo que no tiene dominio va al final.
 */
export function groupForList(cards: readonly BoardCard[], domainOrder: readonly string[]): ListDomainGroup[] {
  const byDomain = new Map<string, ListDomainGroup>();
  for (const card of cards) {
    const key = card.dominio?.id ?? '';
    const grupo = byDomain.get(key) ?? { dominio: card.dominio, total: 0, proyectos: [] };
    byDomain.set(key, grupo);
    grupo.total += 1;
    const proyecto = grupo.proyectos.find((p) => p.id === card.proyecto.id);
    if (proyecto === undefined) grupo.proyectos.push({ id: card.proyecto.id, nombre: card.proyecto.nombre, cards: [card] });
    else proyecto.cards.push(card);
  }
  const rank = (grupo: ListDomainGroup): number => {
    if (grupo.dominio === null) return Number.MAX_SAFE_INTEGER;
    const index = domainOrder.indexOf(grupo.dominio.nombre);
    return index === -1 ? domainOrder.length : index;
  };
  for (const grupo of byDomain.values()) grupo.proyectos.sort((a, b) => a.nombre.localeCompare(b.nombre));
  return [...byDomain.values()].sort((a, b) => rank(a) - rank(b) || (a.dominio?.nombre ?? '').localeCompare(b.dominio?.nombre ?? ''));
}

/** Las tarjetas de la lista, ordenadas. El desempate siempre es el orden del kanban (estable y predecible). */
export function sortForList(cards: readonly BoardCard[], sort: ListSort): BoardCard[] {
  const groups = groupByEstado(cards);
  const kanban = COLUMNS.flatMap((column) => groups[column.estado]);
  const rank = new Map(kanban.map((card, index) => [card.id, index]));
  const columnIndex = new Map(COLUMNS.map((column, index) => [column.estado, index]));
  const sign = sort.dir === 'asc' ? 1 : -1;
  const compare = (a: BoardCard, b: BoardCard): number => {
    switch (sort.key) {
      case 'estado':
        return columnIndex.get(a.estado)! - columnIndex.get(b.estado)!;
      case 'titulo':
        return a.titulo.localeCompare(b.titulo);
      case 'actualizado':
        return a.updatedAt - b.updatedAt;
    }
  };
  return kanban.sort((a, b) => sign * compare(a, b) || rank.get(a.id)! - rank.get(b.id)!);
}

/** Posición (1..n) de cada tarea encolada en el FIFO global. */
export function queuePositions(cards: readonly BoardCard[]): Map<string, number> {
  const queued = groupByEstado(cards).encolada;
  return new Map(queued.map((card, index) => [card.id, index + 1]));
}

/** Se puede seleccionar todo lo que una persona puede mover de estado: lo único que no es lo que se está ejecutando. */
export const isSelectable = (card: Pick<BoardCard, 'estado'>): boolean => USER_TASK_TRANSITIONS[card.estado].length > 0;

/** Relacionar solo tiene sentido con trabajo por encolar: ni lo ya hecho ni lo que ya está en la cola. */
const RELATABLE_ESTADOS = new Set<TaskEstado>(['backlog', 'lista', 'revision', 'fallida']);
export const isRelatable = (card: Pick<BoardCard, 'estado'>): boolean => RELATABLE_ESTADOS.has(card.estado);

/** Quita de la selección lo que ya no existe o dejó de ser seleccionable. */
export function pruneSelection(cards: readonly BoardCard[], selected: ReadonlySet<string>): Set<string> {
  const valid = new Set(cards.filter(isSelectable).map((c) => c.id));
  return new Set([...selected].filter((id) => valid.has(id)));
}

// --- Acciones de una tarjeta ------------------------------------------------------------------

export interface CardAction {
  to: TaskEstado;
  etiqueta: string;
  /** Acción destructiva o que descarta trabajo: se pide confirmación. */
  confirmar?: string;
}

const DESCARTA_AVANCE = msg('Se descarta el avance de los pasos: la tarea volverá a ejecutarse desde el principio. ¿Continuar?');

const LABELS: Record<TaskEstado, Partial<Record<TaskEstado, CardAction>>> = {
  backlog: {
    lista: { to: 'lista', etiqueta: msg('Marcar como lista') },
    encolada: { to: 'encolada', etiqueta: msg('Encolar') },
  },
  lista: {
    backlog: { to: 'backlog', etiqueta: msg('Volver al backlog') },
    encolada: { to: 'encolada', etiqueta: msg('Encolar') },
  },
  encolada: {
    lista: { to: 'lista', etiqueta: msg('Desencolar') },
    backlog: { to: 'backlog', etiqueta: msg('Volver al backlog') },
  },
  ejecutando: {},
  revision: {
    encolada: { to: 'encolada', etiqueta: msg('Reanudar (conserva lo hecho)') },
    hecha: { to: 'hecha', etiqueta: msg('Marcar como hecha') },
    fallida: { to: 'fallida', etiqueta: msg('Marcar como fallida') },
    lista: { to: 'lista', etiqueta: msg('Empezar de nuevo'), confirmar: DESCARTA_AVANCE },
    backlog: { to: 'backlog', etiqueta: msg('Volver al backlog'), confirmar: DESCARTA_AVANCE },
  },
  fallida: {
    encolada: { to: 'encolada', etiqueta: msg('Reintentar') },
    lista: { to: 'lista', etiqueta: msg('Empezar de nuevo'), confirmar: DESCARTA_AVANCE },
    backlog: { to: 'backlog', etiqueta: msg('Volver al backlog'), confirmar: DESCARTA_AVANCE },
  },
  hecha: {
    lista: { to: 'lista', etiqueta: msg('Reabrir') },
    backlog: { to: 'backlog', etiqueta: msg('Volver al backlog') },
  },
};

/** Acciones de estado que una persona puede pedir sobre la tarjeta, en el orden en que conviene mostrarlas. */
export function cardActions(estado: TaskEstado): CardAction[] {
  return USER_TASK_TRANSITIONS[estado].flatMap((to) => {
    const action = LABELS[estado][to];
    return action === undefined ? [] : [action];
  });
}

/** Un destino posible para las tareas seleccionadas. */
export interface BulkTarget {
  to: TaskEstado;
  /** Las seleccionadas que pueden pasar a ese estado, en el orden del tablero. */
  ids: string[];
  /** Cuántas de ellas pierden el avance de sus pasos al hacerlo. */
  descartan: number;
}

/**
 * A qué estados se puede mover la selección, en el orden de las columnas. Sale de la MISMA tabla que el menú y el
 * arrastre: con una selección mixta, cada destino cuenta solo las tareas que pueden ir, y las demás quedan como están.
 */
export function bulkTargets(cards: readonly BoardCard[], selected: ReadonlySet<string>): BulkTarget[] {
  const chosen = cards.filter((card) => selected.has(card.id));
  return COLUMNS.flatMap(({ estado: to }) => {
    const movable = chosen.filter((card) => canUserTransition(card.estado, to));
    if (movable.length === 0) return [];
    return [{ to, ids: movable.map((card) => card.id), descartan: movable.filter((card) => dropAction(card.estado, to)?.confirmar !== undefined).length }];
  });
}

/** Editar solo tiene sentido mientras el worker no tiene la tarea en sus manos. */
export const isEditable = (estado: TaskEstado): boolean => estado !== 'encolada' && estado !== 'ejecutando';

// --- Arrastrar entre columnas -------------------------------------------------------------------

/**
 * La acción que significa soltar una tarjeta de `from` en la columna `to`; null si esa transición
 * no se puede pedir desde la UI. Es la MISMA tabla que el menú: arrastrar no permite nada extra.
 */
export function dropAction(from: TaskEstado, to: TaskEstado): CardAction | null {
  if (from === to) return null;
  return LABELS[from][to] ?? null;
}

/** A qué columnas se puede arrastrar una tarjeta en estado `from`. */
export const dropTargets = (from: TaskEstado): TaskEstado[] => USER_TASK_TRANSITIONS[from].filter((to) => LABELS[from][to] !== undefined);

/** "Paso k de n" de un pipeline: el actual es el siguiente al último que terminó bien. null si la tarea tiene un solo paso. */
export function pipelineProgress(card: Pick<BoardCard, 'totalPasos' | 'pasos'>): { actual: number; total: number } | null {
  if (card.totalPasos <= 1) return null;
  const hechos = card.pasos.filter((p) => p.estado === 'ok').length;
  return { actual: Math.min(hechos + 1, card.totalPasos), total: card.totalPasos };
}

const ESTADO_LABELS: Readonly<Record<string, string>> = {
  backlog: msg('backlog'),
  lista: msg('lista'),
  encolada: msg('encolada'),
  ejecutando: msg('ejecutando'),
  revision: msg('revision'),
  hecha: msg('hecha'),
  fallida: msg('fallida'),
  pendiente: msg('pendiente'),
  corriendo: msg('corriendo'),
  ok: msg('ok'),
  fallo: msg('fallo'),
  cancelado: msg('cancelado'),
  interrumpido: msg('interrumpido'),
  saltado: msg('saltado'),
};

/** Etiqueta visible de un estado de tarea, paso o run (los valores internos no se muestran tal cual en otro idioma). */
export const estadoLabel = (estado: string): string => {
  const key = ESTADO_LABELS[estado];
  return key === undefined ? estado : t(key);
};

/** Los planes con tareas en el tablero, por nombre, para el filtro. */
export function plansOf(cards: readonly BoardCard[]): Array<{ id: string; nombre: string; proyecto: string }> {
  const byId = new Map(cards.flatMap((card) => (card.plan === null ? [] : [[card.plan.id, { id: card.plan.id, nombre: card.plan.nombre, proyecto: card.proyecto.nombre }] as const])));
  return [...byId.values()].sort((a, b) => a.nombre.localeCompare(b.nombre));
}
