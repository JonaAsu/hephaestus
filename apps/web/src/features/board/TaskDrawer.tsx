import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DIRECT_ROLE, type BoardCard } from '@aisd/core';
import { api } from '../../api/client';
import { useSettings } from '../../api/hooks';
import { Modal } from '../../components/Modal';
import { agentColor, tint } from '../../lib/agent-style';
import { formatCost, formatDuration, runCost, formatRelative, formatSchedule, shortId, shortPath } from '../../lib/format';
import { plural, t } from '../../i18n';
import { cardActions, estadoLabel, isEditable, type CardAction, taskRef } from './board-model';
import { permisoCorto } from '../../lib/agent-defaults';
import { TaskReview } from './TaskReview';
import { CommitDialog } from './CommitDialog';
import { IsolatedPanel } from './IsolatedPanel';
import { UndoChanges } from './UndoChanges';
import { AttachmentsPanel } from './AttachmentsPanel';
import { CompetitionPanel } from './CompetitionPanel';

interface TaskDrawerProps {
  card: BoardCard;
  agentTipo?: string;
  onClose: () => void;
  onEdit: (card: BoardCard) => void;
  onAction: (card: BoardCard, action: CardAction) => void;
  onOpenConsole: (runId: string) => void;
  /** Sacar la tarea de su grupo de relación. */
  onUnrelate: (card: BoardCard) => void;
}

const RUN_STYLE: Record<string, string> = {
  corriendo: 'text-run',
  ok: 'text-ok',
  fallo: 'text-bad',
  cancelado: 'text-amber-soft',
  interrumpido: 'text-amber-soft',
};

export function TaskDrawer({ card, agentTipo, onClose, onEdit, onAction, onOpenConsole, onUnrelate }: TaskDrawerProps) {
  const detail = useQuery({ queryKey: ['task', card.id], queryFn: () => api.task(card.id) });
  const enRevision = card.estado === 'revision';
  const settings = useSettings();
  const [committing, setCommitting] = useState(false);
  const commits = detail.data?.commits ?? [];
  const approve = cardActions(card.estado).find((a) => a.to === 'hecha');
  // En Revisión, aprobar está en la sección de revisión (junto al diff): el pie no lo repite.
  // Y reanudar sin pasos pendientes no tiene qué ejecutar (el servidor lo rechaza): se ofrece pedir cambios.
  const todoHecho = card.pasos.length > 0 && card.pasos.every((p) => p.estado === 'ok');
  const actions = cardActions(card.estado).filter((a) => !(enRevision && (a.to === 'hecha' || (a.to === 'encolada' && todoHecho))));

  return (
    <Modal title={card.titulo} onClose={onClose} variant="drawer" widthClass="max-w-xl">
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="rounded-full border border-line-strong px-2.5 py-0.5 text-xs font-semibold">{estadoLabel(card.estado)}</span>
          <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold" style={tint(card.dominio?.color ?? 'var(--color-ink-mute)')}>
            {card.dominio ? `${card.dominio.nombre} · ` : ''}
            {card.proyecto.nombre}
          </span>
          <span className="text-xs text-ink-mute">{t('creada {cuando}', { cuando: formatRelative(card.createdAt) })}</span>
          <span className="select-all font-mono text-xs text-ink-mute" title={t('Id de la tarea: {id}', { id: card.id })}>#{taskRef(card.id)}</span>
        </div>

        {(card.relacion !== null || card.programadaAt !== null) && (
          <section aria-label={t('Ejecución')} className="space-y-1 text-sm text-ink-soft">
            {card.relacion && (
              <p className="flex items-center gap-2">
                ⛓ {t('Relacionada: se ejecuta {orden}ª de {total} (encoladas juntas van una por una).', { orden: card.relacion.orden, total: card.relacion.total })}
                <button type="button" onClick={() => onUnrelate(card)} className="text-xs text-ink-mute underline hover:text-ink-soft">
                  {t('Quitar de la relación')}
                </button>
              </p>
            )}
            {card.programadaAt !== null && <p>🕒 {t('Programada: {cuando} (se encola sola si está en Lista).', { cuando: formatSchedule(card.programadaAt) })}</p>}
          </section>
        )}

        <section aria-label={t('Descripción')}>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">
            {card.promptMejorado === null ? t('Descripción') : t('Descripción (original)')}
          </h3>
          {card.descripcion.trim() === '' ? (
            <p className="text-sm text-ink-mute">{t('Sin descripción.')}</p>
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-ink">{card.descripcion}</p>
          )}
        </section>

        {card.criterios !== '' && (
          <section aria-label={t('Criterios de aceptación')}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Criterios de aceptación')}</h3>
            <p className="whitespace-pre-wrap break-words rounded-lg border border-line bg-card px-3 py-2 text-sm leading-relaxed text-ink">{card.criterios}</p>
          </section>
        )}

        {card.promptMejorado !== null && (
          <section aria-label={t('Prompt mejorado')}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-amber-soft">{t('Prompt mejorado · es lo que recibe el agente')}</h3>
            <p className="whitespace-pre-wrap break-words rounded-lg border border-amber/30 bg-amber/5 px-3 py-2 text-sm leading-relaxed text-ink">{card.promptMejorado}</p>
          </section>
        )}

        <AttachmentsPanel card={card} />

        {card.aislar && <IsolatedPanel card={card} />}

        <CompetitionPanel card={card} />

        {enRevision && approve !== undefined && <TaskReview card={card} onApprove={() => onAction(card, approve)} onRequested={onClose} />}

        <section aria-label={t('Pasos')}>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Pasos')}</h3>
          {detail.isLoading && <p className="text-sm text-ink-mute">{t('Cargando…')}</p>}
          {detail.data && detail.data.pasos.length === 0 && <p className="text-sm text-amber-soft">{t('Sin agente configurado: editá la tarea para poder encolarla.')}</p>}
          <ol className="space-y-2">
            {detail.data?.pasos.map((step) => (
              <li key={step.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-sm">
                <span className="font-mono text-xs text-ink-mute">{step.orden}</span>
                <span className="rounded-md border px-1.5 py-0.5 font-mono text-[0.6875rem] font-semibold" style={tint(agentColor(step.agentId, agentTipo))}>
                  {step.agentId}
                </span>
                {step.tipo === 'verificacion' ? (
                  <span className="text-ink-soft">{t('comando de verificación de los componentes')}</span>
                ) : (
                  <>
                    <span>{step.rol === DIRECT_ROLE ? t('sin plantilla') : step.rol}</span>
                    <span className="font-mono text-xs text-ink-soft">
                      {step.modelo}
                      {step.esfuerzo ? ` · ${step.esfuerzo}` : ''}
                    </span>
                    <span className="rounded-md border border-line-strong bg-panel px-1.5 py-0.5 font-mono text-[0.6875rem] text-ink-soft" title={t('Permisos del paso')}>{permisoCorto(step.permisos)}</span>
                  </>
                )}
                {step.budgetUsd != null && <span className="font-mono text-xs text-ink-mute">{t('tope {monto}', { monto: formatCost(step.budgetUsd) })}</span>}
                {step.fork && <span className="rounded border border-line-strong px-1.5 py-px font-mono text-[0.6875rem] text-ink-soft">{t('en copia')}</span>}
                <span className="flex-grow" />
                {step.correccion != null && <span className="rounded border border-amber/40 px-1.5 py-px text-[0.6875rem] text-amber-soft">{t('corrigiendo lo que le devolvieron')}</span>}
                {step.tipo === 'revision' && <span className="rounded border border-line-strong px-1.5 py-px text-[0.6875rem] text-ink-soft" title={t('Si pide cambios, vuelven al agente del paso anterior')}>{t('con veredicto')}</span>}
                {step.tipo !== 'agente' && step.vueltas > 0 && <span className="text-[0.6875rem] text-ink-mute">{plural(step.vueltas, '{n} vuelta al agente', '{n} vueltas al agente')}</span>}
                <span className="text-xs text-ink-mute">{estadoLabel(step.estado)}</span>
                {step.instrucciones != null && (
                  <p className="w-full whitespace-pre-wrap break-words border-l-2 border-amber/50 pl-2 text-xs text-ink-soft">
                    <span className="font-semibold text-amber-soft">{t('Cambios pedidos:')}</span> {step.instrucciones}
                  </p>
                )}
              </li>
            ))}
          </ol>
        </section>

        {commits.length > 0 && (
          <section aria-label={t('Commits')}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Commits')}</h3>
            <ul className="space-y-1">
              {commits.map((c) => (
                <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 rounded-lg border border-line bg-card px-3 py-2 font-mono text-xs">
                  <span className="text-run">{shortId(c.commit)}</span>
                  <span className="break-all text-ink">{c.rama}</span>
                  <span className="break-all text-ink-mute">{shortPath(c.raiz)}</span>
                  <span className="ml-auto text-ink-mute">{t('{n} archivos', { n: c.archivos.length })}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-label={t('Ejecuciones')}>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-mute">{t('Ejecuciones')}</h3>
          {detail.data && detail.data.runs.length === 0 && <p className="text-sm text-ink-mute">{t('Todavía no se ejecutó.')}</p>}
          <ul className="space-y-2">
            {[...(detail.data?.runs ?? [])].reverse().map((run) => (
              <li key={run.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-card px-3 py-2 text-sm">
                <span className={`font-semibold ${RUN_STYLE[run.estado] ?? ''}`}>{estadoLabel(run.estado)}</span>
                <span className="font-mono text-xs text-ink-soft">
                  {run.agentId} · {run.modelo}
                </span>
                <span className="font-mono text-xs text-ink-mute" title={runCost(run.costoUsd, run.facturacion)?.title}>
                  {runCost(run.costoUsd, run.facturacion)?.texto ?? formatCost(null)}
                  {run.endedAt != null ? ` · ${formatDuration(run.endedAt - run.startedAt)}` : ''}
                </span>
                <span className="flex-grow" />
                <button type="button" onClick={() => onOpenConsole(run.id)} className="text-xs font-semibold text-run hover:underline">
                  {t('Ver consola →')}
                </button>
                {run.error && <p className="w-full text-xs text-bad">{run.error}</p>}
              </li>
            ))}
          </ul>
        </section>

        {(actions.length > 0 || isEditable(card.estado)) && (
          <footer className="flex flex-wrap gap-2 border-t border-line pt-4">
            {isEditable(card.estado) && (
              <button type="button" onClick={() => onEdit(card)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold hover:bg-overlay">
                {t('Editar')}
              </button>
            )}
            {actions.map((action) => (
              <button
                key={`${action.to}:${action.etiqueta}`}
                type="button"
                onClick={() => onAction(card, action)}
                className="rounded-lg border border-amber/60 px-3 py-1.5 text-sm font-semibold text-amber-soft hover:bg-amber/10"
              >
                {t(action.etiqueta)}
              </button>
            ))}
            {card.estado === 'hecha' && (settings.data?.valores.gitCommit ?? '') !== '' && (
              <button type="button" onClick={() => setCommitting(true)} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold hover:bg-overlay">
                {t('Commit en rama…')}
              </button>
            )}
            {['revision', 'hecha', 'fallida'].includes(card.estado) && <UndoChanges card={card} />}
          </footer>
        )}
      </div>
      {committing && <CommitDialog card={card} aprobar={false} onClose={() => setCommitting(false)} onDone={() => setCommitting(false)} />}
    </Modal>
  );
}
