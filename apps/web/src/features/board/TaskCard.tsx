import type { BoardCard } from '@aisd/core';
import { Menu, type MenuItem } from '../../components/Menu';
import { Toggle } from '../../components/Toggle';
import { agentColor, tint } from '../../lib/agent-style';
import { formatRelative, formatSchedule, runCost } from '../../lib/format';
import { t } from '../../i18n';
import { permisoCorto } from '../../lib/agent-defaults';
import { useCoarsePointer } from '../../lib/media';
import { cardActions, isEditable, isSelectable, pipelineProgress, taskRef, type CardAction } from './board-model';

const chip = 'rounded-md border border-line-strong bg-panel px-1.5 py-0.5 font-mono text-[0.6875rem] text-ink-soft';

interface TaskCardProps {
  card: BoardCard;
  /** Tipo del agente del paso (para el color); si no se conoce, se deriva del id. */
  agentTipo?: string;
  selected: boolean;
  /** Posición en la cola global (solo para tarjetas encoladas). */
  queuePosition?: number;
  /** Por qué espera todavía (etiqueta corta); ausente = está por arrancar. */
  waitReason?: string;
  onToggle: (id: string) => void;
  onOpen: (id: string) => void;
  /** Empieza/termina el arrastre de la tarjeta hacia otra columna. */
  onDragStart?: (card: BoardCard) => void;
  onDragEnd?: () => void;
  onEdit: (card: BoardCard) => void;
  onAction: (card: BoardCard, action: CardAction) => void;
  /** Archivar una tarea hecha: sale del tablero y queda en el módulo Archivo. */
  onArchive: (card: BoardCard) => void;
  onOpenConsole: (runId: string) => void;
}

/** Las acciones del menú «⋯» de una tarea: las mismas en la tarjeta del kanban y en la fila de la lista. */
export function cardMenuItems(
  card: BoardCard,
  { onEdit, onAction, onArchive }: Pick<TaskCardProps, 'onEdit' | 'onAction' | 'onArchive'>,
): MenuItem[] {
  return [
    ...(isEditable(card.estado) ? [{ label: t('Editar'), onSelect: () => onEdit(card) }] : []),
    ...cardActions(card.estado).map((action) => ({ label: t(action.etiqueta), onSelect: () => onAction(card, action) })),
    ...(card.estado === 'hecha' ? [{ label: t('Archivar'), onSelect: () => onArchive(card) }] : []),
  ];
}

/** Editar a la vista (no solo dentro del «⋯»): lápiz con nombre accesible propio y área de toque cómoda. */
export function EditButton({ card, onEdit }: { card: BoardCard; onEdit: (card: BoardCard) => void }) {
  if (!isEditable(card.estado)) return null;
  const label = t('Editar {titulo}', { titulo: card.titulo });
  return (
    <button
      type="button"
      onClick={() => onEdit(card)}
      aria-label={label}
      title={label}
      className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-ink-mute hover:bg-overlay hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber"
    >
      <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11.2 2.3a1.6 1.6 0 0 1 2.3 2.3L5.4 12.7 2.5 13.5l.8-2.9z" />
        <path d="M10 3.5l2.5 2.5" />
      </svg>
    </button>
  );
}

export function TaskCard({ card, agentTipo, selected, queuePosition, waitReason, onToggle, onOpen, onDragStart, onDragEnd, onEdit, onAction, onArchive, onOpenConsole }: TaskCardProps) {
  const progress = pipelineProgress(card);
  const dominioColor = card.dominio?.color ?? 'var(--color-ink-mute)';
  const selectable = isSelectable(card);

  const menuItems = cardMenuItems(card, { onEdit, onAction, onArchive });

  // Arrastrable salvo mientras se ejecuta (ese estado lo maneja solo el worker).
  // Con el dedo no se ofrece: un arrastre de HTML5 empezado en la tarjeta le gana al scroll y la pantalla «no agarra» el gesto.
  // Desde el celular se mueve con «Cambiar estado» o el menú de la tarjeta.
  const coarse = useCoarsePointer();
  const draggable = onDragStart !== undefined && card.estado !== 'ejecutando' && !coarse;

  return (
    <article
      aria-label={card.titulo}
      draggable={draggable}
      onDragStart={(e) => {
        if (!draggable) return;
        e.dataTransfer.setData('text/plain', card.id);
        e.dataTransfer.effectAllowed = 'move';
        onDragStart(card);
      }}
      onDragEnd={() => onDragEnd?.()}
      className={`flex flex-col gap-2 rounded-xl border bg-raised p-3 ${selected ? 'border-amber' : 'border-line-strong'} ${
        card.estado === 'ejecutando' ? 'border-run' : ''
      } ${draggable ? 'cursor-grab active:cursor-grabbing' : ''}`}
    >
      <div className="flex items-center gap-2">
        {selectable && (
          <Toggle size="sm" checked={selected} onChange={() => onToggle(card.id)} label={t('Seleccionar: {titulo}', { titulo: card.titulo })} />
        )}
        {/* Con columnas angostas "Interno · tienda" no entra: se muestra el proyecto con el color del dominio
            y el nombre completo queda en el tooltip. */}
        <span
          className="flex min-w-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold"
          style={tint(dominioColor)}
          title={card.dominio ? `${card.dominio.nombre} · ${card.proyecto.nombre}` : card.proyecto.nombre}
        >
          <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: dominioColor }} aria-hidden="true" />
          <span className="truncate">{card.proyecto.nombre}</span>
        </span>
      </div>

      {/* Editar y «⋯» van con el título y no en la cabecera: en columnas angostas el nombre del proyecto quedaba en un punto. */}
      <div className="flex items-start gap-1">
        <h3 className="min-w-0 flex-1 break-words pt-1 text-[0.8125rem] font-semibold leading-snug">
          <button type="button" onClick={() => onOpen(card.id)} className="text-left hover:underline">
            {card.titulo}
          </button>
        </h3>
        <EditButton card={card} onEdit={onEdit} />
        <Menu label={t('Acciones de {titulo}', { titulo: card.titulo })} items={menuItems} />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {card.paso ? (
          <>
            {card.paso.tipo === 'verificacion' ? (
              <span className="rounded-md border border-ok/50 px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold text-ok" title={t('Sin modelo: ejecuta el comando de verificación de los componentes')}>{t('verificación')}</span>
            ) : (
              <>
                <span className="rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold" style={tint(agentColor(card.paso.agentId, agentTipo))}>
                  {card.paso.agentId}
                </span>
                <span className={chip}>{card.paso.modelo}</span>
                {card.paso.esfuerzo && <span className={chip}>{card.paso.esfuerzo}</span>}
                <span className={`${chip} whitespace-nowrap`} title={t('Permisos del paso')}>{permisoCorto(card.paso.permisos)}</span>
              </>
            )}
            {progress && <span className={chip}>{['encolada', 'ejecutando', 'revision', 'fallida'].includes(card.estado) ? t('paso {actual}/{total}', { actual: progress.actual, total: progress.total }) : t('{total} pasos', { total: progress.total })}</span>}
          </>
        ) : (
          <span className="rounded-md border border-amber/40 px-1.5 py-0.5 text-[0.6875rem] text-amber-soft">{t('sin agente')}</span>
        )}
        {card.aislar && (
          <span className={chip} title={t('Aislada: corre en una copia de trabajo propia, sin tocar la carpeta del proyecto hasta que apliques los cambios')}>
            {t('⧉ aislada')}
          </span>
        )}
        {card.repetirCadaDias !== null && (
          <span className={chip} title={t('Recurrente: al terminar deja programada la próxima para dentro de {n} días', { n: card.repetirCadaDias })}>
            {t('↻ cada {n} d', { n: card.repetirCadaDias })}
          </span>
        )}
        {card.relacion && (
          <span className={chip} title={t('Relacionada: se ejecuta {orden}ª de {total}', { orden: card.relacion.orden, total: card.relacion.total })}>
            ⛓ {card.relacion.orden}/{card.relacion.total}
          </span>
        )}
        {card.programadaAt !== null && ['backlog', 'lista', 'encolada'].includes(card.estado) && (
          <span className={chip} title={t('Programada: se ejecuta a partir de esa hora')}>
            🕒 {formatSchedule(card.programadaAt)}
          </span>
        )}
        {/* El id va con los chips y no en la cabecera: ahí le sacaba lugar al nombre del proyecto en columnas angostas. */}
        <span className="ml-auto shrink-0 font-mono text-[0.65625rem] text-ink-mute" title={t('Id de la tarea: {id}', { id: card.id })}>#{taskRef(card.id)}</span>
      </div>

      <Footer card={card} queuePosition={queuePosition} waitReason={waitReason} onOpenConsole={onOpenConsole} />
    </article>
  );
}

function Footer({ card, queuePosition, waitReason, onOpenConsole }: { card: BoardCard; queuePosition: number | undefined; waitReason: string | undefined; onOpenConsole: (runId: string) => void }) {
  const run = card.ultimoRun;
  const costo = runCost(run?.costoUsd, run?.facturacion);
  const consoleLink =
    run && (
      <button type="button" onClick={() => onOpenConsole(run.id)} className="text-xs font-semibold text-run hover:underline">
        {t('Ver consola →')}
      </button>
    );

  switch (card.estado) {
    case 'encolada':
      return (
        <p className="font-mono text-[0.6875rem] text-amber-soft">
          {t('#{posicion} en cola', { posicion: queuePosition ?? '?' })}
          {waitReason && <span className="ml-1.5 text-ink-mute">· {waitReason}</span>}
          {card.paso?.fork && <span className="ml-1.5 text-ink-mute">· {t('en copia')}</span>}
        </p>
      );
    case 'ejecutando':
      return <div className="flex items-center justify-between border-t border-line-strong pt-2">{consoleLink ?? <span className="text-xs text-run">{t('iniciando…')}</span>}</div>;
    case 'revision':
    case 'fallida':
      return (
        <div className="space-y-1">
          {run?.error && <p className="line-clamp-2 text-[0.71875rem] leading-snug text-bad">{run.error}</p>}
          <div className="flex items-center justify-between">
            <span className="font-mono text-[0.6875rem] text-ink-mute" title={costo?.title}>{costo?.texto ?? ''}</span>
            {consoleLink}
          </div>
        </div>
      );
    case 'hecha':
      return (
        <div className="flex items-center justify-between">
          <span className="font-mono text-[0.6875rem] text-ink-mute" title={costo?.title}>
            {costo ? `${costo.texto} · ` : ''}
            {formatRelative(card.updatedAt)}
          </span>
          {consoleLink}
        </div>
      );
    default:
      return null;
  }
}
