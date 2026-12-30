import type { ApprovalView } from '@aisd/core';

/** Segundos que faltan para que se deniegue sola (nunca negativo). */
export function secondsLeft(approval: Pick<ApprovalView, 'expiraAt'>, now: number): number {
  return Math.max(0, Math.ceil((approval.expiraAt - now) / 1000));
}

/** "1 min 05 s" / "42 s": la cuenta regresiva que ve la persona. */
export function formatCountdown(seconds: number): string {
  if (seconds < 60) return `${seconds} s`;
  return `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
}

/** La entrada guardada de una solicitud: { detalle, input }. Tolera formas inesperadas (datos viejos o de otro agente). */
export function describePayload(payload: unknown): { detalle: string; input: string | null } {
  if (typeof payload !== 'object' || payload === null) return { detalle: '', input: null };
  const record = payload as { detalle?: unknown; input?: unknown };
  const detalle = typeof record.detalle === 'string' ? record.detalle : '';
  if (record.input === undefined || record.input === null) return { detalle, input: null };
  try {
    return { detalle, input: JSON.stringify(record.input, null, 2) };
  } catch {
    return { detalle, input: null };
  }
}

/** La primera solicitud que la persona todavía no descartó (las descartadas siguen pendientes, solo se ocultan). */
export function nextToShow(pending: readonly ApprovalView[], dismissed: ReadonlySet<string>): ApprovalView | undefined {
  return pending.find((a) => !dismissed.has(a.id));
}

/** Olvida las descartadas que ya no están pendientes (venció o se resolvió) para no acumular ids para siempre. */
export function pruneDismissed(dismissed: ReadonlySet<string>, pending: readonly ApprovalView[]): Set<string> {
  const live = new Set(pending.map((a) => a.id));
  return new Set([...dismissed].filter((id) => live.has(id)));
}
