/**
 * Plantillas de rol iniciales. Se siembran en la tabla `role_templates` si no existen y quedan
 * editables desde la UI: el contenido es del usuario, no configuración de proveedor.
 *
 * Variables disponibles en una plantilla:
 *   {{titulo}}       título de la tarea
 *   {{descripcion}}  descripción de la tarea
 *   {{componentes}}  rutas de los componentes afectados
 *   {{handoff}}      resultado del paso anterior (resumen + archivos tocados + diff acotado); vacío en el primer paso
 */
export const DEFAULT_ROLE_TEMPLATES: Readonly<Record<string, string>> = {
  implementar: [
    'Tarea: {{titulo}}',
    '',
    '{{descripcion}}',
    '',
    'Componentes afectados:',
    '{{componentes}}',
    '',
    'Implementá lo pedido siguiendo las convenciones del proyecto. Corré los tests relacionados antes de dar la tarea por terminada.',
  ].join('\n'),
  revisar: [
    'Revisá el trabajo del paso anterior para la tarea: {{titulo}}',
    '',
    '{{handoff}}',
    '',
    'Buscá bugs, regresiones, falta de tests y violaciones de convenciones. Reportá los hallazgos ordenados por severidad; no modifiques archivos salvo que se pida explícitamente.',
  ].join('\n'),
  tests: [
    'Tarea: {{titulo}}',
    '',
    '{{handoff}}',
    '',
    'Corré la suite afectada por los cambios previos. Si algo falla por esos cambios, arreglalo; si falla por otra causa, reportalo sin tocarlo.',
  ].join('\n'),
  documentar: [
    'Tarea: {{titulo}}',
    '',
    '{{handoff}}',
    '',
    'Actualizá la documentación (README, notas del proyecto) para reflejar lo realizado en los pasos anteriores. No cambies código.',
  ].join('\n'),
};

/**
 * Rol «sin plantilla»: el agente recibe el pedido tal cual (un prompt genérico), sin el marco de ningún rol. Es el
 * mismo valor que usa el despacho directo; no se puede crear una plantilla con ese nombre.
 */
export const DIRECT_ROLE = 'directo';

/** Cómo se muestra un rol a una persona. */
export const rolLabel = (rol: string): string => (rol === DIRECT_ROLE ? 'sin plantilla' : rol);

export function renderTemplate(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => vars[key] ?? '');
}
