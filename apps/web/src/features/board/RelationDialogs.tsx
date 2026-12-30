import { useState } from 'react';
import type { BoardCard } from '@aisd/core';
import type { RelatedTask } from '../../api/client';
import { Modal } from '../../components/Modal';
import { plural, t, tn } from '../../i18n';
import { estadoLabel } from './board-model';

const primary = 'rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50';
const secondary = 'rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay';

/**
 * Ordenar y confirmar una relación: las tareas elegidas se ejecutarán una por una en este orden
 * (cuando estén encoladas juntas). El orden inicial es el de selección y se ajusta con ↑/↓.
 */
export function RelateDialog({ cards, saving, onSave, onClose }: { cards: BoardCard[]; saving: boolean; onSave: (ids: string[]) => void; onClose: () => void }) {
  const [orden, setOrden] = useState(cards);

  function move(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= orden.length) return;
    const next = [...orden];
    [next[index], next[target]] = [next[target]!, next[index]!];
    setOrden(next);
  }

  const yaRelacionadas = cards.filter((c) => c.relacion !== null).length;

  return (
    <Modal
      title={t('Relacionar tareas')}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondary}>
            {t('Cancelar')}
          </button>
          <button type="button" disabled={saving} onClick={() => onSave(orden.map((c) => c.id))} className={primary}>
            {saving ? t('Guardando…') : t('Relacionar en este orden')}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-ink-soft">
        {tn('Las tareas relacionadas que estén encoladas a la vez se ejecutan {orden}. Una sola encolada corre sin esperar a las demás.', {
          orden: <strong>{t('una por una, en este orden')}</strong>,
        })}
      </p>
      {yaRelacionadas > 0 && (
        <p className="mt-2 text-xs text-amber-soft">
          {plural(yaRelacionadas, '1 de estas tareas ya estaba relacionada: pasa a este grupo nuevo.', '{n} de estas tareas ya estaban relacionadas: pasan a este grupo nuevo.')}
        </p>
      )}
      <ol className="mt-4 space-y-1.5">
        {orden.map((card, index) => (
          <li key={card.id} aria-label={t('{n}º: {titulo}', { n: index + 1, titulo: card.titulo })} className="flex items-center gap-2 rounded-lg border border-line-strong bg-panel px-3 py-2">
            <span className="w-5 font-mono text-xs font-bold text-amber-soft">{t('{n}º', { n: index + 1 })}</span>
            <span className="min-w-0 flex-1 truncate text-sm">{card.titulo}</span>
            <span className="font-mono text-[0.6875rem] text-ink-mute">{card.proyecto.nombre}</span>
            <button type="button" aria-label={t('Subir {titulo}', { titulo: card.titulo })} disabled={index === 0} onClick={() => move(index, -1)} className="rounded border border-line-strong px-1.5 py-0.5 text-xs text-ink-soft hover:bg-overlay disabled:opacity-30">
              ↑
            </button>
            <button type="button" aria-label={t('Bajar {titulo}', { titulo: card.titulo })} disabled={index === orden.length - 1} onClick={() => move(index, 1)} className="rounded border border-line-strong px-1.5 py-0.5 text-xs text-ink-soft hover:bg-overlay disabled:opacity-30">
              ↓
            </button>
          </li>
        ))}
      </ol>
    </Modal>
  );
}

/** Al encolar UNA tarea relacionada: ¿van también las demás del grupo (en su orden) o solo esta? */
export function GroupEnqueueDialog({ card, others, onAll, onOne, onClose }: { card: BoardCard; others: RelatedTask[]; onAll: () => void; onOne: () => void; onClose: () => void }) {
  return (
    <Modal
      title={t('Tarea relacionada')}
      onClose={onClose}
      widthClass="max-w-md"
      footer={
        <>
          <button type="button" data-autofocus onClick={onClose} className={secondary}>
            {t('Cancelar')}
          </button>
          <button type="button" onClick={onOne} className={secondary}>
            {t('Solo esta')}
          </button>
          <button type="button" onClick={onAll} className={primary}>
            {t('Encolar el grupo')}
          </button>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-ink-soft">
        {others.length === 1
          ? t('«{titulo}» está relacionada con otra tarea sin encolar. ¿Encolar también esa? El grupo se ejecuta una por una, en su orden.', { titulo: card.titulo })
          : t('«{titulo}» está relacionada con otras {n} tareas sin encolar. ¿Encolar también esas? El grupo se ejecuta una por una, en su orden.', { titulo: card.titulo, n: others.length })}
      </p>
      <ul className="mt-3 space-y-1">
        {others.map((other) => (
          <li key={other.id} className="flex items-center gap-2 text-sm text-ink-soft">
            <span className="font-mono text-xs text-amber-soft">{t('{n}º', { n: other.relacionOrden ?? 0 })}</span>
            <span className="truncate">{other.titulo}</span>
            <span className="font-mono text-[0.6875rem] text-ink-mute">({estadoLabel(other.estado)})</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-ink-mute">{t('«Solo esta» la encola sin esperar a las demás, sin importar su orden en el grupo.')}</p>
    </Modal>
  );
}
