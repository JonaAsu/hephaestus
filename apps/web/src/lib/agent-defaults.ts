import { DIRECT_ROLE, type PermisoModo } from '@aisd/core';
import type { AgentSummary } from '../api/client';
import { msg, t } from '../i18n';

/** Modos de permiso elegibles; '' = manual, el comportamiento de siempre. */
export const PERMISO_OPTIONS = [
  { id: '', label: msg('Manual (preguntar)'), hint: msg('lo no pre-aprobado se pregunta') },
  { id: 'automatico', label: msg('Automático'), hint: msg('todo permitido, sin preguntar') },
  { id: 'planificar', label: msg('Planificar'), hint: msg('solo lee y entrega un plan') },
  { id: 'edicion', label: msg('Edición'), hint: msg('acepta ediciones; el resto pregunta') },
] as const;

/** Opciones de permiso traducidas, limitadas a los modos que el agente admite ('' = manual, siempre). */
export function permisoOptions(modos: readonly string[]): Array<{ id: string; label: string; hint: string }> {
  return PERMISO_OPTIONS.filter((o) => o.id === '' || modos.includes(o.id)).map((o) => ({ id: o.id, label: t(o.label), hint: t(o.hint) }));
}

/** Nombre legible de un modo de permisos ('' o 'manual' = preguntar). */
export function permisoLabel(modo: string): string {
  const option = PERMISO_OPTIONS.find((o) => o.id === (modo === 'manual' ? '' : modo));
  return option === undefined ? modo : t(option.label);
}

/** Etiqueta corta del modo de un paso para chips (null = manual). */
export function permisoCorto(modo: string | null): string {
  switch (modo) {
    case 'automatico': return t('permisos: automático');
    case 'planificar': return t('permisos: planificar');
    case 'edicion': return t('permisos: edición');
    default: return t('permisos: manual');
  }
}

/** Lo que trae un paso al elegir el agente: sus valores por defecto ('' = el comportamiento base de cada campo). */
export interface StepDefaults {
  modelo: string;
  esfuerzo: string;
  permisos: string;
  rol: string;
}

/**
 * Con qué arranca un paso nuevo con `agent`: su modelo por defecto (o el primero que declara), su esfuerzo y permisos
 * por defecto si el agente los admite, y su plantilla por defecto (o «Sin plantilla»). Sin agente, todo vacío.
 */
export function stepDefaults(agent: AgentSummary | undefined): StepDefaults {
  if (agent === undefined) return { modelo: '', esfuerzo: '', permisos: '', rol: '' };
  const permisos: PermisoModo | null = agent.permisosDefault !== null && (agent.capacidades.modosPermiso ?? []).includes(agent.permisosDefault) ? agent.permisosDefault : null;
  return {
    modelo: agent.modeloDefault ?? agent.modelos[0] ?? '',
    esfuerzo: agent.esfuerzoDefault !== null && agent.esfuerzos.includes(agent.esfuerzoDefault) ? agent.esfuerzoDefault : '',
    permisos: permisos === null || permisos === 'manual' ? '' : permisos,
    rol: agent.rolDefault ?? DIRECT_ROLE,
  };
}

/** Plantillas que solo leen y reportan: no hace falta que su paso pueda escribir. */
const SOLO_LECTURA = new Set(['revisar']);

/**
 * Permisos con los que arranca un paso SIGUIENTE de un pipeline (agente `agent`, plantilla `rol`): «Planificar»
 * (solo lectura) si la plantilla solo revisa y el agente lo admite; si no, los del agente. El paso 1 no lo usa:
 * sus permisos se pueden guardar como los del agente y una revisión no debe volverlos de solo lectura.
 */
export function permisosFor(agent: AgentSummary | undefined, rol: string): string {
  if (agent !== undefined && SOLO_LECTURA.has(rol) && (agent.capacidades.modosPermiso ?? []).includes('planificar')) return 'planificar';
  return stepDefaults(agent).permisos;
}
