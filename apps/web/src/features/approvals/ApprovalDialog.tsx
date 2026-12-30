import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { ApprovalView } from '@aisd/core';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { msg, t, tn } from '../../i18n';
import { describePayload, formatCountdown, secondsLeft } from './approvals-model';

/** Segundero compartido: re-renderiza cada segundo para la cuenta regresiva. */
function useNow(intervalMs = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

/** La frase de «quién pide qué»: según haya tarea y proyecto cambia la clave (el orden de las palabras es de cada idioma). */
function requestKey(approval: ApprovalView): string {
  if (approval.tarea && approval.proyecto) return msg('{agente} quiere usar {herramienta} en la tarea {tarea} ({proyecto}). Ninguna política lo auto-aprueba.');
  if (approval.tarea) return msg('{agente} quiere usar {herramienta} en la tarea {tarea}. Ninguna política lo auto-aprueba.');
  if (approval.proyecto) return msg('{agente} quiere usar {herramienta} ({proyecto}). Ninguna política lo auto-aprueba.');
  return msg('{agente} quiere usar {herramienta}. Ninguna política lo auto-aprueba.');
}

interface ApprovalDialogProps {
  approval: ApprovalView;
  /** Posición entre las pendientes (para "1 de 3"). */
  position: number;
  total: number;
  /** Cerrar el diálogo NO decide nada: la solicitud sigue pendiente y vence sola. */
  onDismiss: () => void;
}

/**
 * Un agente pide permiso para usar una herramienta. La persona decide; si no responde, se deniega sola.
 *
 * Seguridad de uso: el diálogo puede aparecer mientras se escribe en otro lado, así que el foco inicial va a un
 * texto neutro (nunca a un botón) y "Denegar" es la primera acción: un Enter o un espacio al azar no permiten nada.
 */
export function ApprovalDialog({ approval, position, total, onDismiss }: ApprovalDialogProps) {
  const queryClient = useQueryClient();
  const now = useNow();
  const [motivo, setMotivo] = useState('');
  const { detalle, input } = describePayload(approval.payload);
  const left = secondsLeft(approval, now);

  const decide = useMutation({
    mutationFn: (decision: 'permitir' | 'denegar') => api.decideApproval(approval.id, decision, decision === 'denegar' && motivo.trim() !== '' ? motivo.trim() : undefined),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['approvals'] }),
  });

  return (
    <Modal
      title={t('Un agente pide permiso')}
      onClose={onDismiss}
      closeOnOutsideClick={false}
      widthClass="max-w-xl"
      footer={
        <>
          <button type="button" onClick={onDismiss} className="mr-auto rounded-lg px-3 py-2 text-sm text-ink-mute hover:text-ink">
            {t('Decidir después')}
          </button>
          <button type="button" disabled={decide.isPending} onClick={() => decide.mutate('denegar')} className="rounded-lg border border-bad/60 px-4 py-2 text-sm font-semibold text-bad hover:bg-bad/10 disabled:opacity-50">
            {t('Denegar')}
          </button>
          <button type="button" disabled={decide.isPending} onClick={() => decide.mutate('permitir')} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
            {t('Permitir')}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p data-autofocus tabIndex={-1} className="text-sm text-ink-soft outline-none">
          {tn(requestKey(approval), {
            agente: <strong className="text-ink">{approval.run.agentId}</strong>,
            herramienta: <code className="rounded border border-line-strong bg-panel px-1.5 py-0.5 font-mono text-xs text-ink">{approval.tool}</code>,
            tarea: <strong className="text-ink">{approval.tarea?.titulo}</strong>,
            proyecto: approval.proyecto?.nombre,
          })}
        </p>

        {detalle !== '' && (
          <div>
            <p className="mb-1 text-xs font-semibold text-ink-soft">{t('Qué quiere hacer')}</p>
            {/* Texto plano: lo que escribió el agente nunca se interpreta como HTML. */}
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-line bg-panel p-3 font-mono text-xs">{detalle}</pre>
          </div>
        )}
        {input !== null && (
          <details>
            <summary className="cursor-pointer text-xs font-semibold text-run">{t('Ver la entrada completa')}</summary>
            <pre className="mt-2 max-h-60 overflow-auto rounded-lg border border-line bg-panel p-3 font-mono text-[0.71875rem]">{input}</pre>
          </details>
        )}

        <div>
          <label htmlFor="ap-motivo" className="mb-1 block text-xs font-semibold text-ink-soft">{t('Motivo si lo denegás (se lo cuento al agente, opcional)')}</label>
          <input id="ap-motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={500} className="w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber" />
        </div>

        <p className="flex flex-wrap items-center gap-x-3 text-xs text-ink-mute" role="status">
          <span className={left <= 10 ? 'font-semibold text-bad' : ''}>{left > 0 ? t('Se deniega sola en {tiempo}', { tiempo: formatCountdown(left) }) : t('Venciendo…')}</span>
          {total > 1 && <span>{t('· solicitud {posicion} de {total}', { posicion: position, total })}</span>}
        </p>
        {decide.isError && <p role="alert" className="text-sm text-bad">{decide.error.message}</p>}
      </div>
    </Modal>
  );
}
