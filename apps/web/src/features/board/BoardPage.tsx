import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BoardCard } from '@aisd/core';
import { api, type ProjectSummary, type RelatedTask } from '../../api/client';
import { useAgents, useProjects } from '../../api/hooks';
import { navigate } from '../../app/router';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Menu } from '../../components/Menu';
import { Select } from '../../components/Select';
import { msg, plural, t } from '../../i18n';
import { waitLabel } from '../queue/queue-model';
import { domainsOf } from '../../lib/domains';
import { useIsMobile } from '../../lib/media';
import {
  COLUMNS,
  NO_FILTER,
  bulkTargets,
  dropAction,
  dropTargets,
  extraFilterCount,
  filterCards,
  groupByEstado,
  isRelatable,
  projectsOfDomain,
  pruneSelection,
  queuePositions,
  withDomain,
  type BoardFilter,
  type BulkTarget,
  type SearchField,
  type CardAction,
} from './board-model';
import { NewTaskModal, type SavedInfo } from './NewTaskModal';
import { GroupEnqueueDialog, RelateDialog } from './RelationDialogs';
import { useBoardView, type BoardView } from './board-view';
import { TaskCard } from './TaskCard';
import { TaskDrawer } from './TaskDrawer';
import { TaskList } from './TaskList';

/** Quién cambia de estado en un lote: el destino y las seleccionadas que se quedan como están porque no pueden ir. */
interface BulkMove {
  target: BulkTarget;
  ignoradas: number;
}

const BULK_BUTTON = 'order-6 rounded-lg border border-amber px-3 py-1.5 text-sm font-semibold text-amber-soft hover:bg-amber/10 disabled:cursor-not-allowed disabled:opacity-40 sm:order-none';

const SEARCH_FIELDS: ReadonlyArray<{ value: SearchField; label: string; placeholder: string }> = [
  { value: 'todo', label: msg('Buscar en todo'), placeholder: msg('Buscar…') },
  { value: 'titulo', label: msg('Buscar en el título'), placeholder: msg('Buscar en el título…') },
  { value: 'descripcion', label: msg('Buscar en la descripción'), placeholder: msg('Buscar en la descripción…') },
  { value: 'id', label: msg('Buscar por id'), placeholder: msg('Id, como #a1b2c3…') },
];

const FILTER_SELECT = 'w-full rounded-lg border border-line-strong bg-card px-3 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber';

const columnTitle = (estado: BoardCard['estado']): string => {
  const titulo = COLUMNS.find((column) => column.estado === estado)?.titulo;
  return titulo === undefined ? estado : t(titulo);
};

interface Notice {
  tipo: 'ok' | 'error';
  texto: string;
  detalles?: string[];
}

/** Referencia estable: `data ?? []` crearía un array nuevo en cada render y rompería los useMemo. */
const NO_CARDS: BoardCard[] = [];
const NO_PROJECTS: ProjectSummary[] = [];

const VIEWS: ReadonlyArray<{ id: BoardView; label: string }> = [
  { id: 'tablero', label: msg('Tablero') },
  // «Lista» ya es la columna (en inglés «Ready»): la vista usa otra clave para traducirse bien.
  { id: 'lista', label: msg('Listado') },
];

type ModalState = { kind: 'closed' } | { kind: 'new' } | { kind: 'edit'; card: BoardCard };

/** `proyecto`: filtro inicial (enlace `#/tablero?proyecto=<id>`, p. ej. desde el detalle de un proyecto). */
export function BoardPage({ proyecto = null, tarea = null, plan = null }: { proyecto?: string | null; /** Tarea cuyo detalle se abre al entrar (enlace de la búsqueda). */ tarea?: string | null; /** Filtro inicial por plan (`#/tablero?plan=<id>`). */ plan?: string | null } = {}) {
  const queryClient = useQueryClient();
  const agents = useAgents();
  const projects = useProjects();
  const board = useQuery({
    queryKey: ['board'],
    queryFn: api.board,
    refetchOnWindowFocus: true,
    // Mientras haya trabajo en marcha o en cola, el tablero se mantiene al día solo.
    refetchInterval: (query) => (query.state.data?.some((c) => c.estado === 'ejecutando' || c.estado === 'encolada') ? 3000 : false),
  });

  const hasQueued = (board.data ?? NO_CARDS).some((c) => c.estado === 'encolada');
  const queue = useQuery({ queryKey: ['queue'], queryFn: api.queue, enabled: hasQueued, refetchInterval: hasQueued ? 3000 : false });
  const waiting = useMemo(() => new Map((queue.data?.esperando ?? []).map((e) => [e.taskId, e])), [queue.data]);

  const [filter, setFilter] = useState<BoardFilter>(() => ({ ...NO_FILTER, proyecto, plan }));
  const [view, setView] = useBoardView();
  const [showFilters, setShowFilters] = useState(false);
  // Celular: el buscador es un ícono que se despliega a todo el ancho al usarlo (y se queda así mientras tenga texto).
  const isMobile = useIsMobile();
  const [searchOpen, setSearchOpen] = useState(false);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [modal, setModal] = useState<ModalState>({ kind: 'closed' });
  const [openId, setOpenId] = useState<string | null>(tarea);
  const [pendingAction, setPendingAction] = useState<{ card: BoardCard; action: CardAction } | null>(null);
  /** Lote que descarta avance: se confirma antes de moverlo. */
  const [pendingBulk, setPendingBulk] = useState<BulkMove | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Tarjeta que se está arrastrando hacia otra columna. */
  const [dragging, setDragging] = useState<BoardCard | null>(null);
  const [relating, setRelating] = useState(false);
  /** Encolar una relacionada: se pregunta si el resto del grupo también va. */
  const [groupAsk, setGroupAsk] = useState<{ card: BoardCard; others: RelatedTask[] } | null>(null);

  const cards = board.data ?? NO_CARDS;
  const visible = useMemo(() => filterCards(cards, filter), [cards, filter]);
  const groups = useMemo(() => groupByEstado(visible), [visible]);
  const positions = useMemo(() => queuePositions(cards), [cards]);
  const domainOrder = useMemo(() => domainsOf(projects.data ?? []).map((d) => d.nombre), [projects.data]);
  const tipoByAgent = useMemo(() => new Map((agents.data ?? []).map((a) => [a.id, a.tipo])), [agents.data]);
  const dominios = useMemo(() => domainsOf(projects.data ?? NO_PROJECTS), [projects.data]);
  const domainOptions = useMemo(
    () => [{ value: '', label: t('Todos los dominios') }, ...dominios.map((d) => ({ value: d.nombre, label: d.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: d.color }} aria-hidden="true" /> }))],
    [dominios],
  );
  const projectOptions = useMemo(
    () => [
      { value: '', label: t('Todos los proyectos') },
      ...projectsOfDomain(projects.data ?? NO_PROJECTS, filter.dominio).map((p) => ({
        value: p.id,
        label: p.nombre,
        ...(p.dominio ? { hint: p.dominio.nombre, color: p.dominio.color } : {}),
      })),
    ],
    [projects.data, filter.dominio],
  );
  // En el celular dominio y proyecto viven detrás del botón «Filtros»: cuentan también ahí.
  const extraFilters = extraFilterCount(filter) + (isMobile ? Number(filter.dominio !== null) + Number(filter.proyecto !== null) : 0);
  const searchExpanded = !isMobile || searchOpen || filter.texto !== '';
  const agentOptions = useMemo(
    () => [{ value: '', label: t('Todos los agentes') }, ...(agents.data ?? []).map((a) => ({ value: a.id, label: a.id }))],
    [agents.data],
  );
  const estadoOptions = useMemo(() => [{ value: '', label: t('Todos los estados') }, ...COLUMNS.map((c) => ({ value: c.estado, label: t(c.titulo) }))], []);
  const searchField = SEARCH_FIELDS.find((f) => f.value === filter.campo) ?? SEARCH_FIELDS[0]!;
  const waitReasons = useMemo(() => new Map([...waiting].map(([id, entry]) => [id, waitLabel(entry.razon)])), [waiting]);

  // La selección puede quedar vieja si el estado cambió en otro lado: solo cuenta lo que se sigue pudiendo mover.
  const liveSelection = useMemo(() => pruneSelection(cards, selected), [cards, selected]);
  const targets = useMemo(() => bulkTargets(cards, liveSelection), [cards, liveSelection]);
  const relatable = useMemo(() => cards.filter((card) => liveSelection.has(card.id) && isRelatable(card)), [cards, liveSelection]);
  const openCard = openId === null ? undefined : cards.find((c) => c.id === openId);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['board'] });
    void queryClient.invalidateQueries({ queryKey: ['task'] });
  };

  const enqueue = useMutation({
    mutationFn: (ids: string[]) => api.enqueue(ids),
    onSuccess: ({ resultados }) => {
      const ok = resultados.filter((r) => r.ok).length;
      const failed = resultados.filter((r) => !r.ok);
      setSelected(new Set());
      setNotice(
        failed.length === 0
          ? { tipo: 'ok', texto: plural(ok, '{n} tarea encolada.', '{n} tareas encoladas.') }
          : {
              tipo: 'error',
              texto: plural(ok, '{n} encolada, {fallidas} con error:', '{n} encoladas, {fallidas} con error:', { fallidas: failed.length }),
              detalles: failed.map((f) => `${cards.find((c) => c.id === f.id)?.titulo ?? f.id}: ${f.error ?? t('error')}`),
            },
      );
      refresh();
    },
    onError: (error) => setNotice({ tipo: 'error', texto: error.message }),
  });

  const bulk = useMutation({
    mutationFn: async ({ target }: BulkMove): Promise<Array<{ id: string; ok: boolean; error?: string | undefined }>> => {
      // Encolar va en un solo pedido: el servidor respeta el orden de las relacionadas.
      if (target.to === 'encolada') return (await api.enqueue(target.ids)).resultados;
      const resultados = [];
      for (const id of target.ids) {
        try {
          await api.transition(id, target.to);
          resultados.push({ id, ok: true });
        } catch (error) {
          resultados.push({ id, ok: false, error: error instanceof Error ? error.message : String(error) });
        }
      }
      return resultados;
    },
    onSuccess: (resultados, { target, ignoradas }) => {
      const ok = resultados.filter((r) => r.ok).length;
      const failed = resultados.filter((r) => !r.ok);
      const estado = columnTitle(target.to);
      const sinCambio = ignoradas === 0 ? '' : ` ${plural(ignoradas, '{n} no puede pasar a ese estado y quedó igual.', '{n} no pueden pasar a ese estado y quedaron igual.')}`;
      setSelected(new Set());
      setNotice(
        failed.length === 0
          ? { tipo: 'ok', texto: `${plural(ok, '{n} tarea pasó a {estado}.', '{n} tareas pasaron a {estado}.', { estado })}${sinCambio}` }
          : {
              tipo: 'error',
              texto: `${plural(ok, '{n} pasó a {estado}, {fallidas} con error:', '{n} pasaron a {estado}, {fallidas} con error:', { estado, fallidas: failed.length })}${sinCambio}`,
              detalles: failed.map((f) => `${cards.find((c) => c.id === f.id)?.titulo ?? f.id}: ${f.error ?? t('error')}`),
            },
      );
      refresh();
    },
    onError: (error) => {
      setNotice({ tipo: 'error', texto: error.message });
      refresh();
    },
  });

  function requestBulk(target: BulkTarget): void {
    const move = { target, ignoradas: liveSelection.size - target.ids.length };
    if (target.descartan > 0) setPendingBulk(move);
    else bulk.mutate(move);
  }

  const relate = useMutation({
    mutationFn: (ids: string[]) => api.relate(ids),
    onSuccess: () => {
      setRelating(false);
      setSelected(new Set());
      setNotice({ tipo: 'ok', texto: t('Tareas relacionadas: encoladas juntas, se ejecutan una por una en ese orden.') });
      refresh();
    },
    onError: (error) => {
      setRelating(false);
      setNotice({ tipo: 'error', texto: error.message });
    },
  });
  const archive = useMutation({
    mutationFn: async (variables: { id: string } | 'todas'): Promise<number> => {
      if (variables === 'todas') return (await api.archiveAllDone()).archivadas;
      await api.archiveTask(variables.id);
      return 1;
    },
    onSuccess: (n) => {
      setNotice({ tipo: 'ok', texto: plural(n, '{n} tarea archivada. Quedan en el módulo Archivo.', '{n} tareas archivadas. Quedan en el módulo Archivo.') });
      refresh();
      void queryClient.invalidateQueries({ queryKey: ['archive'] });
    },
    onError: (error) => setNotice({ tipo: 'error', texto: error.message }),
  });

  const unrelate = useMutation({
    mutationFn: (id: string) => api.unrelate(id),
    onSuccess: refresh,
    onError: (error) => setNotice({ tipo: 'error', texto: error.message }),
  });

  /**
   * Encolar UNA tarjeta. Si está relacionada y las demás del grupo no están encoladas, primero se
   * pregunta si van todas (en su orden) o solo esta. Si la consulta falla, se encola sola: mejor
   * encolar de menos que bloquear el gesto.
   */
  async function enqueueOne(card: BoardCard): Promise<void> {
    if (card.relacion !== null && card.relacion.total > 1) {
      const others = await api.related(card.id).catch(() => [] as RelatedTask[]);
      const pendientes = others.filter((other) => ['backlog', 'lista', 'revision', 'fallida'].includes(other.estado));
      if (pendientes.length > 0) return setGroupAsk({ card, others: pendientes });
    }
    enqueue.mutate([card.id]);
  }

  const transition = useMutation({
    mutationFn: ({ card, action }: { card: BoardCard; action: CardAction }) => api.transition(card.id, action.to),
    onSuccess: refresh,
    onError: (error, { card }) => {
      setNotice({ tipo: 'error', texto: `${card.titulo}: ${error.message}` });
      refresh();
    },
  });

  function requestAction(card: BoardCard, action: CardAction): void {
    if (action.confirmar) setPendingAction({ card, action });
    else if (action.to === 'encolada') void enqueueOne(card);
    else transition.mutate({ card, action });
  }

  /** Soltar la tarjeta arrastrada en la columna `to`: equivale a pedir esa acción desde el menú. */
  function dropOn(to: BoardCard['estado']): void {
    const card = dragging;
    setDragging(null);
    if (card === null) return;
    const action = dropAction(card.estado, to);
    if (action !== null) requestAction(card, action);
  }

  function toggle(id: string): void {
    const next = new Set(liveSelection);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelected(next);
  }

  function saved(info: SavedInfo): void {
    setModal({ kind: 'closed' });
    setNotice(info.aviso ? { tipo: 'error', texto: info.aviso } : null);
    refresh();
  }

  function openConsole(runId: string): void {
    setOpenId(null);
    navigate('ejecuciones', { run: runId });
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Mobile-first: en el celular, título y «Nueva tarea» arriba, el buscador a todo el ancho y después filtros y acciones.
          Desde `sm`, todo en una sola franja como siempre (sm:order-none). */}
      <header className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5 sm:gap-3 sm:px-5 sm:py-3">
        <h1 className="order-1 text-lg font-bold max-md:sr-only sm:order-none">{t('Tablero')}</h1>

        {dominios.length > 0 && (
          <div className={`order-6 w-full sm:order-none sm:w-44 ${showFilters ? '' : 'max-sm:hidden'}`}>
            <Select
              label={t('Filtrar por dominio')}
              placeholder={t('Todos los dominios')}
              value={filter.dominio ?? ''}
              options={domainOptions}
              onChange={(value) => setFilter(withDomain(filter, value === '' ? null : value, projects.data ?? NO_PROJECTS))}
              className="w-full rounded-lg border border-line-strong bg-card px-3 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
            />
          </div>
        )}

        <div className={`order-6 w-full sm:order-none sm:w-52 ${showFilters ? '' : 'max-sm:hidden'}`}>
          <Select
            label={t('Filtrar por proyecto')}
            placeholder={t('Todos los proyectos')}
            value={filter.proyecto ?? ''}
            options={projectOptions}
            onChange={(value) => setFilter({ ...filter, proyecto: value === '' ? null : value })}
            className="w-full rounded-lg border border-line-strong bg-card px-3 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
          />
        </div>

        {/* Celular: «Filtros» y el selector Tablero/Listado juntos, a la izquierda; ícono de buscar y «+» a la derecha. */}
        <div role="group" aria-label={t('Vista del tablero')} className={`order-3 flex rounded-lg border border-line-strong p-0.5 sm:order-none ${searchExpanded && isMobile ? 'max-sm:hidden' : ''}`}>
          {VIEWS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className={`rounded-md px-2.5 py-1.5 text-xs font-semibold sm:py-1 ${view === id ? 'bg-amber/15 text-amber-soft' : 'text-ink-soft hover:text-ink'}`}
            >
              {t(label)}
            </button>
          ))}
        </div>

        <span className="hidden flex-grow sm:block" />

        {isMobile && !searchExpanded ? (
          <button type="button" onClick={() => setSearchOpen(true)} aria-label={t('Buscar tareas')} className="order-4 ml-auto grid size-10 shrink-0 place-items-center rounded-lg border border-line-strong text-ink-soft hover:bg-overlay">
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
              <circle cx="7" cy="7" r="4.2" />
              <path d="M10.2 10.2L14 14" />
            </svg>
          </button>
        ) : (
          <>
            <label className="order-1 flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line-strong bg-card px-3 py-2 sm:order-none sm:w-auto sm:flex-none sm:py-1.5">
              <span className="sr-only">{t('Buscar tareas')}</span>
              <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--color-ink-mute)" strokeWidth="1.5" aria-hidden="true">
                <circle cx="7" cy="7" r="4.2" />
                <path d="M10.2 10.2L14 14" />
              </svg>
              <input
                type="search"
                autoFocus={isMobile}
                placeholder={t(searchField.placeholder)}
                value={filter.texto}
                onChange={(e) => setFilter({ ...filter, texto: e.target.value })}
                className="w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-ink-mute sm:w-36"
              />
            </label>
            {isMobile && (
              <button
                type="button"
                onClick={() => {
                  setFilter({ ...filter, texto: '' });
                  setSearchOpen(false);
                }}
                aria-label={t('Cerrar búsqueda')}
                className="order-2 grid size-10 shrink-0 place-items-center rounded-lg border border-line-strong text-ink-soft hover:bg-overlay"
              >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                  <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
                </svg>
              </button>
            )}
          </>
        )}

        <button
          type="button"
          aria-expanded={showFilters}
          aria-controls="filtros-tablero"
          onClick={() => setShowFilters((v) => !v)}
          className={`order-2 rounded-lg border px-3 py-2 text-sm font-semibold sm:order-none sm:py-1.5 ${searchExpanded && isMobile ? 'max-sm:hidden' : ''} ${extraFilters > 0 ? 'border-amber text-amber-soft' : 'border-line-strong text-ink-soft hover:bg-overlay'}`}
        >
          {extraFilters > 0 ? t('Filtros ({n})', { n: extraFilters }) : t('Filtros')}
        </button>

        {liveSelection.size > 0 && (
          <span className="order-6 text-xs font-semibold text-amber-soft sm:order-none" role="status">
            {plural(liveSelection.size, '{n} seleccionada', '{n} seleccionadas')}
          </span>
        )}
        <button
          type="button"
          disabled={relatable.length < 2}
          onClick={() => setRelating(true)}
          className={`order-6 rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:cursor-not-allowed disabled:opacity-40 sm:order-none ${liveSelection.size === 0 ? 'max-sm:hidden' : ''}`}
          title={t('Las relacionadas encoladas juntas se ejecutan una por una, en el orden que definas')}
        >
          {t('Relacionar')}
        </button>
        {targets.length === 0 || bulk.isPending ? (
          <button type="button" disabled className={`${BULK_BUTTON} ${liveSelection.size === 0 ? 'max-sm:hidden' : ''}`}>
            {t('Cambiar estado')}
          </button>
        ) : (
          <div className="order-6 sm:order-none">
            <Menu
              label={t('Cambiar estado')}
              trigger={{ content: `${t('Cambiar estado')} ▾`, className: BULK_BUTTON }}
              items={targets.map((target) => ({
                label: target.ids.length === liveSelection.size ? columnTitle(target.to) : t('{estado} ({n} de {total})', { estado: columnTitle(target.to), n: target.ids.length, total: liveSelection.size }),
                onSelect: () => requestBulk(target),
              }))}
            />
          </div>
        )}
        <button
          type="button"
          onClick={() => setModal({ kind: 'new' })}
          className={`order-5 grid size-10 shrink-0 place-items-center rounded-lg bg-amber font-bold text-on-amber hover:bg-amber-soft sm:order-none sm:inline-grid sm:size-auto sm:px-3.5 sm:py-1.5 sm:text-sm ${searchExpanded && isMobile ? 'max-sm:hidden' : ''}`}
        >
          <svg className="sm:hidden" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M8 3v10M3 8h10" />
          </svg>
          <span className="sr-only sm:not-sr-only">{t('+ Nueva tarea')}</span>
        </button>
      </header>

      {showFilters && (
        <div id="filtros-tablero" role="group" aria-label={t('Filtros del tablero')} className="flex flex-wrap items-center gap-2.5 border-b border-line px-3 py-2.5 sm:px-5">
          <div className="w-full sm:w-44">
            <Select label={t('Filtrar por estado')} placeholder={t('Todos los estados')} value={filter.estado ?? ''} options={estadoOptions} onChange={(value) => setFilter({ ...filter, estado: value === '' ? null : (value as BoardCard['estado']) })} className={FILTER_SELECT} />
          </div>
          <div className="w-full sm:w-44">
            <Select label={t('Filtrar por agente')} placeholder={t('Todos los agentes')} value={filter.agente ?? ''} options={agentOptions} onChange={(value) => setFilter({ ...filter, agente: value === '' ? null : value })} className={FILTER_SELECT} />
          </div>
          <div className="w-full sm:w-52">
            <Select label={t('Buscar en')} value={filter.campo} options={SEARCH_FIELDS.map((f) => ({ value: f.value, label: t(f.label) }))} onChange={(value) => setFilter({ ...filter, campo: value as SearchField })} className={FILTER_SELECT} />
          </div>
          {(extraFilters > 0 || filter.texto !== '' || filter.dominio !== null || filter.proyecto !== null) && (
            <button type="button" onClick={() => setFilter(NO_FILTER)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm text-ink-soft hover:bg-overlay">
              {t('Limpiar filtros')}
            </button>
          )}
          <span className="text-xs text-ink-mute" role="status">{plural(visible.length, '{n} tarea visible', '{n} tareas visibles')}</span>
        </div>
      )}

      {notice && (
        <div role={notice.tipo === 'error' ? 'alert' : 'status'} className={`mx-3 mt-3 flex items-start gap-3 rounded-lg border px-3 py-2 text-sm sm:mx-5 ${notice.tipo === 'error' ? 'border-bad/40 bg-bad/10 text-bad' : 'border-ok/40 bg-ok/10 text-ok'}`}>
          <div className="min-w-0 flex-1">
            <p>{notice.texto}</p>
            {notice.detalles?.map((d) => <p key={d} className="text-xs">• {d}</p>)}
          </div>
          <button type="button" aria-label={t('Cerrar aviso')} onClick={() => setNotice(null)} className="text-xs underline">
            {t('Cerrar')}
          </button>
        </div>
      )}

      {board.isError && <p role="alert" className="mx-3 mt-3 text-sm text-bad sm:mx-5">{t('No se pudo cargar el tablero: {motivo}', { motivo: board.error.message })}</p>}
      {board.isSuccess && cards.length === 0 && (
        <p className="mx-3 mt-3 text-sm text-ink-mute sm:mx-5">{t('Todavía no hay tareas. Creá la primera con «Nueva tarea».')}</p>
      )}

      {view === 'lista' ? (
        <TaskList
          cards={visible}
          domainOrder={domainOrder}
          tipoByAgent={tipoByAgent}
          selected={liveSelection}
          positions={positions}
          waitReasons={waitReasons}
          onToggle={toggle}
          onOpen={setOpenId}
          onEdit={(c) => setModal({ kind: 'edit', card: c })}
          onAction={requestAction}
          onArchive={(c) => archive.mutate({ id: c.id })}
          onOpenConsole={openConsole}
        />
      ) : (
      // En el celular cada columna ocupa casi todo el ancho y el desplazamiento encastra de a una (snap).
      <section aria-label={t('Tablero kanban')} className="flex min-h-0 flex-1 snap-x snap-mandatory items-start gap-3 overflow-x-auto scroll-px-3 p-3 sm:snap-none sm:p-5">
        {COLUMNS.filter((column) => column.estado !== 'fallida' || groups.fallida.length > 0 || (dragging !== null && dropTargets(dragging.estado).includes('fallida'))).map((column) => {
          const droppable = dragging !== null && dropTargets(dragging.estado).includes(column.estado);
          return (
          <section
            key={column.estado}
            aria-label={t(column.titulo)}
            data-droppable={droppable || undefined}
            onDragOver={(e) => {
              if (droppable) e.preventDefault(); // sin esto el navegador no permite soltar
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (droppable) dropOn(column.estado);
            }}
            className={`flex min-h-fit w-[85vw] max-w-xs shrink-0 snap-start snap-always flex-col gap-2.5 self-stretch rounded-xl border bg-panel p-2.5 sm:w-auto sm:max-w-none sm:flex-1 sm:shrink ${groups[column.estado].length > 0 ? 'sm:min-w-60' : 'sm:min-w-36'} ${
              droppable ? 'border-amber/70 bg-amber/5' : column.estado === 'ejecutando' ? 'border-run/40' : 'border-line'
            } ${dragging !== null && !droppable ? 'opacity-50' : ''}`}
          >
            <h2 className="flex items-center gap-2 px-1 py-0.5 text-[0.71875rem] font-semibold uppercase tracking-wider text-ink-soft">
              <span className="size-2 rounded-full" style={{ backgroundColor: column.color }} aria-hidden="true" />
              {t(column.titulo)}
              <span className="font-mono normal-case text-ink-mute">{groups[column.estado].length}</span>
              {column.estado === 'hecha' && groups.hecha.length > 0 && (
                <button
                  type="button"
                  disabled={archive.isPending}
                  onClick={() => archive.mutate('todas')}
                  className="ml-auto rounded border border-line-strong px-1.5 py-0.5 font-sans text-[0.625rem] font-semibold normal-case tracking-normal text-ink-mute hover:bg-overlay hover:text-ink disabled:opacity-40"
                  title={t('Las tareas hechas salen del tablero y quedan en el módulo Archivo')}
                >
                  {t('Archivar todo')}
                </button>
              )}
            </h2>
            {groups[column.estado].map((card) => (
              <TaskCard
                key={card.id}
                card={card}
                {...(card.paso ? { agentTipo: tipoByAgent.get(card.paso.agentId) } : {})}
                selected={liveSelection.has(card.id)}
                {...(positions.has(card.id) ? { queuePosition: positions.get(card.id)! } : {})}
                {...(waiting.has(card.id) ? { waitReason: waitLabel(waiting.get(card.id)!.razon) } : {})}
                onToggle={toggle}
                onOpen={setOpenId}
                onDragStart={setDragging}
                onDragEnd={() => setDragging(null)}
                onEdit={(c) => setModal({ kind: 'edit', card: c })}
                onAction={requestAction}
                onArchive={(c) => archive.mutate({ id: c.id })}
                onOpenConsole={openConsole}
              />
            ))}
          </section>
          );
        })}
      </section>
      )}

      {relating && (
        <RelateDialog
          cards={relatable}
          saving={relate.isPending}
          onSave={(ids) => relate.mutate(ids)}
          onClose={() => setRelating(false)}
        />
      )}
      {groupAsk && (
        <GroupEnqueueDialog
          card={groupAsk.card}
          others={groupAsk.others}
          onAll={() => {
            // El grupo entero, en el orden de la relación (la tarjeta elegida incluida).
            const ids = [...groupAsk.others.map((other) => ({ id: other.id, orden: other.relacionOrden ?? 0 })), { id: groupAsk.card.id, orden: groupAsk.card.relacion?.orden ?? 0 }]
              .sort((a, b) => a.orden - b.orden)
              .map((entry) => entry.id);
            setGroupAsk(null);
            enqueue.mutate(ids);
          }}
          onOne={() => {
            setGroupAsk(null);
            enqueue.mutate([groupAsk.card.id]);
          }}
          onClose={() => setGroupAsk(null)}
        />
      )}
      {modal.kind === 'new' && <NewTaskModal {...(filter.proyecto === null ? {} : { defaultProjectId: filter.proyecto })} onClose={() => setModal({ kind: 'closed' })} onSaved={saved} />}
      {modal.kind === 'edit' && <NewTaskModal card={modal.card} onClose={() => setModal({ kind: 'closed' })} onSaved={saved} />}

      {openCard && modal.kind === 'closed' && (
        <TaskDrawer
          card={openCard}
          {...(openCard.paso ? { agentTipo: tipoByAgent.get(openCard.paso.agentId) } : {})}
          onUnrelate={(c) => unrelate.mutate(c.id)}
          onClose={() => setOpenId(null)}
          onEdit={(c) => setModal({ kind: 'edit', card: c })}
          onAction={(c, a) => {
            if (!a.confirmar) setOpenId(null);
            requestAction(c, a);
          }}
          onOpenConsole={openConsole}
        />
      )}

      {pendingBulk && (
        <ConfirmDialog
          title={t('Cambiar estado')}
          message={plural(pendingBulk.target.descartan, '{n} tarea pierde el avance de sus pasos y volverá a ejecutarse desde el principio. ¿Continuar?', '{n} tareas pierden el avance de sus pasos y volverán a ejecutarse desde el principio. ¿Continuar?')}
          confirmLabel={t('Sí, continuar')}
          onCancel={() => setPendingBulk(null)}
          onConfirm={() => {
            bulk.mutate(pendingBulk);
            setPendingBulk(null);
          }}
        />
      )}

      {pendingAction && (
        <ConfirmDialog
          title={t(pendingAction.action.etiqueta)}
          message={pendingAction.action.confirmar ? t(pendingAction.action.confirmar) : ''}
          confirmLabel={t('Sí, continuar')}
          onCancel={() => setPendingAction(null)}
          onConfirm={() => {
            transition.mutate(pendingAction);
            setPendingAction(null);
            setOpenId(null);
          }}
        />
      )}
    </div>
  );
}
