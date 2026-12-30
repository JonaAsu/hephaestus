import { Fragment, useMemo, useState } from 'react';
import type { BoardCard } from '@aisd/core';
import { Menu } from '../../components/Menu';
import { Toggle } from '../../components/Toggle';
import { agentColor, legible, tint } from '../../lib/agent-style';
import { formatDuration, formatRelative, formatSchedule, runCost } from '../../lib/format';
import { t } from '../../i18n';
import { COLUMNS, DEFAULT_LIST_SORT, isSelectable, groupForList, nextListSort, pipelineProgress, sortForList, type CardAction, type ListSort, type ListSortKey, taskRef } from './board-model';
import { cardMenuItems, EditButton } from './TaskCard';
import { permisoCorto } from '../../lib/agent-defaults';

interface TaskListProps {
  cards: readonly BoardCard[];
  /** Nombres de los dominios, en el orden en que se definieron. */
  domainOrder: readonly string[];
  tipoByAgent: ReadonlyMap<string, string>;
  selected: ReadonlySet<string>;
  positions: ReadonlyMap<string, number>;
  /** Por qué espera cada encolada (etiqueta corta, por id de tarea). */
  waitReasons: ReadonlyMap<string, string>;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  onEdit: (card: BoardCard) => void;
  onAction: (card: BoardCard, action: CardAction) => void;
  onArchive: (card: BoardCard) => void;
  onOpenConsole: (runId: string) => void;
}

const COLUMN_BY_ESTADO = new Map(COLUMNS.map((column) => [column.estado, column]));
const th = 'sticky top-0 z-10 whitespace-nowrap border-b border-line-strong bg-panel px-2.5 py-2 text-left text-[0.6875rem] font-semibold uppercase tracking-wider text-ink-soft';
const td = 'border-b border-line px-2.5 py-2 align-middle';
/** Mobile-first: en el celular la lista muestra solo selección, título, estado y acciones; el resto aparece desde `md`. */
const wide = 'hidden md:table-cell';

const COLUMN_COUNT = 8;
const COLLAPSED_KEY = 'aisd.tablero.listaPlegados';

function readCollapsed(): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(keys: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]));
  } catch {
    // Sin almacenamiento, los grupos plegados duran hasta salir de la vista.
  }
}

/** Cabecera plegable de un dominio o de un proyecto dentro de la lista. */
function GroupRow({ nivel, nombre, total, color, plegado, onToggle }: { nivel: 'dominio' | 'proyecto'; nombre: string; total: number; color: string; plegado: boolean; onToggle: () => void }) {
  const esDominio = nivel === 'dominio';
  return (
    <tr>
      <th scope="rowgroup" colSpan={COLUMN_COUNT} className={`border-b border-line p-0 text-left ${esDominio ? 'bg-panel' : ''}`}>
        <button
          type="button"
          aria-expanded={!plegado}
          onClick={onToggle}
          className={`flex w-full items-center gap-2 py-1.5 text-left hover:bg-overlay ${esDominio ? 'px-2.5 text-xs font-bold uppercase tracking-wider' : 'pl-7 pr-2.5 text-[0.8125rem] font-semibold text-ink'}`}
          style={esDominio ? { color: legible(color) } : undefined}
        >
          <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={`shrink-0 transition-transform ${plegado ? '-rotate-90' : ''}`}>
            <path d="M2.5 4.5L6 8l3.5-3.5" />
          </svg>
          {!esDominio && <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />}
          <span className="truncate">{nombre}</span>
          <span className="font-mono text-[0.65625rem] font-normal normal-case text-ink-mute">{total}</span>
        </button>
      </th>
    </tr>
  );
}

/** Vista densa del tablero: las mismas tarjetas filtradas, una por fila. Sin arrastre (eso queda en el kanban). */
export function TaskList({ cards, domainOrder, tipoByAgent, selected, positions, waitReasons, onToggle, onOpen, onEdit, onAction, onArchive, onOpenConsole }: TaskListProps) {
  const [sort, setSort] = useState<ListSort>(DEFAULT_LIST_SORT);
  const grupos = useMemo(() => groupForList(sortForList(cards, sort), domainOrder), [cards, sort, domainOrder]);
  const [plegados, setPlegados] = useState<ReadonlySet<string>>(readCollapsed);
  const toggleGroup = (key: string): void => {
    const next = new Set(plegados);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setPlegados(next);
    writeCollapsed(next);
  };

  const header = (key: ListSortKey, label: string, extra = '') => (
    <th scope="col" className={`${th} ${extra}`} aria-sort={sort.key === key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => setSort(nextListSort(sort, key))} className="inline-flex items-center gap-1 uppercase hover:text-ink">
        {label}
        <span aria-hidden="true" className="font-mono text-ink-mute">
          {sort.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : ''}
        </span>
      </button>
    </th>
  );

  return (
    <section aria-label={t('Lista de tareas')} className="min-h-0 flex-1 overflow-auto p-3 sm:p-5">
      <table className="w-full border-separate border-spacing-0 text-sm md:min-w-[56rem]">
        <thead>
          <tr>
            <th scope="col" className={`${th} w-8`}>
              <span className="sr-only">{t('Selección')}</span>
            </th>
            {header('titulo', t('Título'), 'w-full')}
            {header('estado', t('Estado'))}
            <th scope="col" className={`${th} ${wide}`}>{t('Agente / paso')}</th>
            <th scope="col" className={`${th} ${wide}`}>{t('Cola')}</th>
            <th scope="col" className={`${th} ${wide}`}>{t('Último run')}</th>
            {header('actualizado', t('Actualizado'), wide)}
            <th scope="col" className={th}>
              <span className="sr-only">{t('Acciones')}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {grupos.length === 0 && (
            <tr>
              <td colSpan={COLUMN_COUNT} className={`${td} text-ink-mute`}>
                {t('Ninguna tarea coincide con los filtros.')}
              </td>
            </tr>
          )}
          {grupos.map((grupo) => {
            const dominioKey = `d:${grupo.dominio?.id ?? ''}`;
            const dominioPlegado = plegados.has(dominioKey);
            return (
              <Fragment key={dominioKey}>
                <GroupRow nivel="dominio" nombre={grupo.dominio?.nombre ?? t('General')} total={grupo.total} color={grupo.dominio?.color ?? 'var(--color-ink-mute)'} plegado={dominioPlegado} onToggle={() => toggleGroup(dominioKey)} />
                {!dominioPlegado &&
                  grupo.proyectos.map((proyecto) => {
                    const proyectoKey = `p:${proyecto.id}`;
                    const proyectoPlegado = plegados.has(proyectoKey);
                    return (
                      <Fragment key={proyectoKey}>
                        <GroupRow nivel="proyecto" nombre={proyecto.nombre} total={proyecto.cards.length} color={grupo.dominio?.color ?? 'var(--color-ink-mute)'} plegado={proyectoPlegado} onToggle={() => toggleGroup(proyectoKey)} />
                        {!proyectoPlegado &&
                          proyecto.cards.map((card) => (
                            <Row
                              key={card.id}
                              card={card}
                              agentTipo={card.paso ? tipoByAgent.get(card.paso.agentId) : undefined}
                              selected={selected.has(card.id)}
                              queuePosition={positions.get(card.id)}
                              waitReason={waitReasons.get(card.id)}
                              onToggle={onToggle}
                              onOpen={onOpen}
                              onEdit={onEdit}
                              onAction={onAction}
                              onArchive={onArchive}
                              onOpenConsole={onOpenConsole}
                            />
                          ))}
                      </Fragment>
                    );
                  })}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

interface RowProps extends Pick<TaskListProps, 'onToggle' | 'onOpen' | 'onEdit' | 'onAction' | 'onArchive' | 'onOpenConsole'> {
  card: BoardCard;
  agentTipo: string | undefined;
  selected: boolean;
  queuePosition: number | undefined;
  waitReason: string | undefined;
}

function Row({ card, agentTipo, selected, queuePosition, waitReason, onToggle, onOpen, onEdit, onAction, onArchive, onOpenConsole }: RowProps) {
  const column = COLUMN_BY_ESTADO.get(card.estado);
  const progress = pipelineProgress(card);
  const run = card.ultimoRun;

  const cola: string[] = [];
  if (card.estado === 'encolada') {
    cola.push(t('#{posicion} en cola', { posicion: queuePosition ?? '?' }));
    if (waitReason) cola.push(waitReason);
  }
  if (card.programadaAt !== null && ['backlog', 'lista', 'encolada'].includes(card.estado)) cola.push(`🕒 ${formatSchedule(card.programadaAt)}`);
  if (card.relacion) cola.push(`⛓ ${card.relacion.orden}/${card.relacion.total}`);

  const runInfo = run && [run.endedAt !== null ? formatDuration(run.endedAt - run.startedAt) : t('en curso'), ...(run.costoUsd != null ? [runCost(run.costoUsd, run.facturacion)!.texto] : [])].join(' · ');

  return (
    <tr aria-label={card.titulo} className={`hover:bg-overlay ${selected ? 'bg-amber/5' : ''}`}>
      <td className={td}>
        {isSelectable(card) && <Toggle size="sm" checked={selected} onChange={() => onToggle(card.id)} label={t('Seleccionar: {titulo}', { titulo: card.titulo })} />}
      </td>
      <td className={`${td} w-full max-w-0`}>
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 font-mono text-[0.65625rem] text-ink-mute" title={t('Id de la tarea: {id}', { id: card.id })}>#{taskRef(card.id)}</span>
          <button type="button" onClick={() => onOpen(card.id)} className="min-w-0 max-w-full truncate text-left font-semibold hover:underline" title={card.titulo}>
            {card.titulo}
          </button>
          {card.descripcion.trim() !== '' && <span className="hidden min-w-0 flex-1 truncate text-xs text-ink-mute md:block" title={card.descripcion}>{card.descripcion}</span>}
        </div>
      </td>
      <td className={td}>
        <span className="whitespace-nowrap rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold" style={tint(column?.color ?? 'var(--color-ink-mute)')}>
          {column ? t(column.titulo) : card.estado}
        </span>
      </td>
      <td className={`${td} ${wide} whitespace-nowrap font-mono text-[0.6875rem]`}>
        {card.paso ? (
          <>
            {card.paso.tipo === 'verificacion' ? (
              <span className="rounded-md border border-ok/50 px-1.5 py-0.5 font-semibold text-ok">{t('verificación')}</span>
            ) : (
              <>
                <span className="rounded-md border px-1.5 py-0.5 font-semibold" style={tint(agentColor(card.paso.agentId, agentTipo))}>
                  {card.paso.agentId}
                </span>
                <span className="ml-1.5 text-ink-soft">{card.paso.modelo}</span>
                <span className="ml-1.5 text-ink-mute" title={t('Permisos del paso')}>{permisoCorto(card.paso.permisos)}</span>
              </>
            )}
            {progress && (
              <span className="ml-1.5 text-ink-mute">
                {['encolada', 'ejecutando', 'revision', 'fallida'].includes(card.estado)
                  ? t('paso {actual}/{total}', { actual: progress.actual, total: progress.total })
                  : t('{total} pasos', { total: progress.total })}
              </span>
            )}
          </>
        ) : (
          <span className="font-sans text-amber-soft">{t('sin agente')}</span>
        )}
      </td>
      <td className={`${td} ${wide} whitespace-nowrap font-mono text-[0.6875rem] text-ink-mute`}>{cola.join(' · ')}</td>
      <td className={`${td} ${wide} whitespace-nowrap font-mono text-[0.6875rem] text-ink-mute`}>
        {run && (
          <>
            {runInfo}
            <button type="button" onClick={() => onOpenConsole(run.id)} className="ml-2 font-sans text-xs font-semibold text-run hover:underline">
              {t('Ver consola →')}
            </button>
          </>
        )}
      </td>
      <td className={`${td} ${wide} whitespace-nowrap font-mono text-[0.6875rem] text-ink-mute`}>{formatRelative(card.updatedAt)}</td>
      <td className={`${td} whitespace-nowrap text-right`}>
        <span className="inline-flex items-center gap-0.5">
          <EditButton card={card} onEdit={onEdit} />
          <Menu label={t('Acciones de {titulo}', { titulo: card.titulo })} items={cardMenuItems(card, { onEdit, onAction, onArchive })} />
        </span>
      </td>
    </tr>
  );
}
