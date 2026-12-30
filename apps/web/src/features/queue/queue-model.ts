import { msg, t } from '../../i18n';
import type { QueueEntry, QueueStatus, WaitReason } from '@aisd/core';

/** Razón corta, para la tarjeta del tablero. */
export function waitLabel(razon: QueueEntry['razon']): string {
  switch (razon) {
    case 'proyecto-ocupado':
      return t('proyecto ocupado');
    case 'sesion-ocupada':
      return t('sesión en uso');
    case 'sesion-terminal':
      return t('sesión abierta en terminal');
    case 'capacidad':
      return t('sin cupo');
    case 'pausada':
      return t('cola pausada');
    case 'presupuesto-diario':
      return t('presupuesto diario agotado');
    case 'presupuesto-proyecto':
      return t('presupuesto del proyecto agotado');
    case 'relacion':
      return t('espera a una relacionada');
    case 'programada':
      return t('programada');
    case 'sin-destino':
      return t('sin destino');
  }
}

/** Explicación completa de por qué una tarea todavía no arrancó, para el panel de la cola. */
export function reasonText(entry: QueueEntry, status: Pick<QueueStatus, 'paralelismo'>): string {
  switch (entry.razon) {
    case 'proyecto-ocupado':
      return t('Espera a que termine otra tarea de este proyecto (dentro de un proyecto el orden es estricto).');
    case 'sesion-ocupada':
      return t('Otro run del dashboard está usando la misma sesión.');
    case 'sesion-terminal':
      return entry.detalle
        ? t('La sesión está abierta fuera del dashboard: {detalle}. Despachar ahí intercalaría turnos.', { detalle: entry.detalle })
        : t('La sesión está abierta fuera del dashboard. Despachar ahí intercalaría turnos.');
    case 'capacidad':
      return t('Espera un cupo: ya corren {n} runs en paralelo (el máximo configurado).', { n: status.paralelismo });
    case 'pausada':
      return t('La cola está pausada.');
    case 'presupuesto-diario':
      return t('Se agotó el tiempo de ejecución diario; retoma mañana (o subí el presupuesto en Configuración).');
    case 'presupuesto-proyecto':
      return t('El proyecto ya gastó su presupuesto de este mes: retoma el mes que viene, o subilo en Proyectos → Resumen.');
    case 'relacion':
      return t('Espera a una tarea relacionada anterior: las relacionadas corren de a una y en su orden.');
    case 'programada':
      return t('Programada para más adelante: arranca sola al llegar su hora.');
    case 'sin-destino':
      return entry.detalle ?? t('No se pudo determinar dónde ejecutarla.');
  }
}

/** Solo una sesión abierta en una terminal se destraba ejecutando en una copia. */
export const canRunAsFork = (razon: QueueEntry['razon']): boolean => razon === 'sesion-terminal';

/** Porcentaje (0..100) consumido del presupuesto diario; null si no hay presupuesto configurado. */
export function budgetPercent(status: Pick<QueueStatus, 'usoDiarioMin' | 'presupuestoDiarioMin'>): number | null {
  if (status.presupuestoDiarioMin <= 0) return null;
  return Math.min(100, Math.round((status.usoDiarioMin / status.presupuestoDiarioMin) * 100));
}

export const PAUSE_LABEL: Record<NonNullable<QueueStatus['motivoPausa']>, string> = {
  manual: msg('Cola pausada a mano: los runs en curso terminan, pero no arranca ninguno nuevo.'),
  'presupuesto-diario': msg('Se agotó el presupuesto diario de tiempo de ejecución: la cola retoma mañana.'),
};

export type { WaitReason };
