import { DIRECT_ROLE, templateUse, usesVariables } from '@aisd/core';
import type { RoleSummary } from '../api/client';
import { t } from '../i18n';

type Template = Pick<RoleSummary, 'rol' | 'plantilla'> & { titulo?: string };

/**
 * Opciones del selector «Plantilla» de un paso: «Sin plantilla» primero (el pedido va tal cual) y después las
 * plantillas por su título; a la derecha, el nombre y qué hace con el pedido (también cuentan para la búsqueda).
 */
export function roleOptions(roles: readonly Template[]): Array<{ id: string; label: string; hint?: string }> {
  return [
    { id: DIRECT_ROLE, label: t('Sin plantilla'), hint: t('prompt tal cual') },
    ...roles.map((r) => {
      const uso = templateUse(r.plantilla);
      const kind = uso === 'fijo' ? t('texto fijo') : uso === 'continuar' ? t('para pasos siguientes') : null;
      const label = r.titulo || r.rol;
      const hint = [label === r.rol ? null : r.rol, kind].filter((part): part is string => part !== null).join(' · ');
      return { id: r.rol, label, ...(hint === '' ? {} : { hint }) };
    }),
  ];
}

/** Qué le pasa a la descripción con la plantilla elegida, dicho para una persona (null = nada que aclarar). */
export function roleNote(rol: string, roles: readonly Template[]): string | null {
  if (rol === DIRECT_ROLE) return t('El agente recibe la descripción (o el prompt mejorado) tal cual, sin plantilla.');
  const template = roles.find((r) => r.rol === rol)?.plantilla;
  if (template === undefined) return null;
  if (!usesVariables(template)) return t('Prompt fijo: el agente recibe este texto tal cual, sin descripción. Si agregás indicaciones, van debajo.');
  if (templateUse(template) === 'continuar') return t('Para pasos siguientes: trabaja sobre el resultado del paso anterior. Como paso 1 no hay paso anterior, así que tu descripción va al final como pedido.');
  if (!template.includes('{{descripcion}}')) return t('Tu descripción se agrega al final de la plantilla.');
  return null;
}
