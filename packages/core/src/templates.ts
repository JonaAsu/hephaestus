import type { RoleTemplate } from './entities';
import type { TemplateInput } from './ports/repositories';
import { DEFAULT_ROLE_TEMPLATES } from './roles';

/**
 * Plantillas: el marco del prompt de un paso. Unifica lo que antes eran «plantillas de rol» (con variables, envuelven
 * el pedido) y «prompts guardados» (texto fijo): un prompt guardado es una plantilla sin variables, y el pedido de la
 * tarea se le agrega debajo (ver `buildPrompt`). Se eligen en el selector «Plantilla» de cada paso; `directo` = ninguna.
 */

/** Nombre de una plantilla: kebab-case corto (es como se la elige en la UI, la API y el MCP). */
export const TEMPLATE_NOMBRE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const TEMPLATE_LIMITS = { nombre: 60, titulo: 120, descripcion: 300, plantilla: 50_000 } as const;

/** Orden de una lista de plantillas: por título visible (o el nombre, si no tiene), como las ve la persona. */
export const compareTemplates = (a: Pick<RoleTemplate, 'rol' | 'titulo'>, b: Pick<RoleTemplate, 'rol' | 'titulo'>): number =>
  (a.titulo || a.rol).localeCompare(b.titulo || b.rol, 'es') || a.rol.localeCompare(b.rol);

/** Las variables que una plantilla puede usar (`{{titulo}}`…). */
export const TEMPLATE_VARIABLES = ['titulo', 'descripcion', 'componentes', 'handoff'] as const;

/** true si la plantilla usa alguna variable (si no, es un «prompt fijo»: va tal cual y el pedido se agrega debajo). */
export const usesVariables = (plantilla: string): boolean => TEMPLATE_VARIABLES.some((name) => plantilla.includes(`{{${name}}}`));

/**
 * Para qué sirve una plantilla, según sus variables:
 *  - `fijo`: sin variables; el agente recibe el texto tal cual (el pedido, si hay, va debajo).
 *  - `continuar`: usa el resultado del paso anterior (`{{handoff}}`) y no la descripción: está pensada para el paso 2 en
 *    adelante de un pipeline (revisar, tests, documentar). Como primer paso no hay paso anterior y el pedido va al final.
 *  - `empezar`: todas las demás; envuelven la descripción de la tarea.
 */
export function templateUse(plantilla: string): 'empezar' | 'continuar' | 'fijo' {
  if (!usesVariables(plantilla)) return 'fijo';
  return plantilla.includes('{{handoff}}') && !plantilla.includes('{{descripcion}}') ? 'continuar' : 'empezar';
}

const ROLE_INFO: Record<string, { titulo: string; descripcion: string }> = {
  implementar: { titulo: 'Implementar', descripcion: 'Implementa lo pedido en los componentes de la tarea y corre los tests relacionados.' },
  revisar: { titulo: 'Revisar', descripcion: 'Revisa el trabajo del paso anterior y reporta hallazgos por severidad.' },
  tests: { titulo: 'Tests', descripcion: 'Corre la suite afectada por los cambios del paso anterior.' },
  documentar: { titulo: 'Documentar', descripcion: 'Actualiza la documentación con lo hecho en los pasos anteriores.' },
};

const FIXED_PROMPTS: ReadonlyArray<{ nombre: string; titulo: string; descripcion: string; contenido: string }> = [
  {
    nombre: 'arquitectura',
    titulo: 'Revisión de arquitectura',
    descripcion: 'Analiza la estructura del proyecto y propone mejoras de diseño sin tocar código.',
    contenido: [
      'Analizá la arquitectura de este proyecto antes de proponer cambios.',
      '',
      '1. Describí cómo está organizado hoy: capas, módulos, dependencias entre ellos y flujo de datos principal.',
      '2. Señalá acoplamientos indebidos, responsabilidades mezcladas, duplicación y puntos frágiles, citando archivos concretos.',
      '3. Proponé mejoras ordenadas por impacto y costo, explicando el porqué de cada una y qué riesgo tiene aplicarla.',
      '',
      'No modifiques archivos: entregá solo el análisis y las propuestas.',
    ].join('\n'),
  },
  {
    nombre: 'seguridad',
    titulo: 'Auditoría de seguridad',
    descripcion: 'Busca vulnerabilidades con su severidad, evidencia y cómo corregirlas.',
    contenido: [
      'Hacé una auditoría de seguridad del código de este proyecto.',
      '',
      'Revisá como mínimo: validación de entradas, inyección (SQL, comandos, rutas), autenticación y autorización,',
      'manejo de secretos, datos sensibles en logs, dependencias vulnerables, CSRF/CORS y configuración insegura.',
      '',
      'Por cada hallazgo indicá: severidad (crítica/alta/media/baja), archivo y línea, cómo se explota y la corrección propuesta.',
      'Solo reportá lo que puedas sostener con el código; marcá como «a verificar» lo que sea una sospecha.',
      'No modifiques archivos salvo que se pida explícitamente.',
    ].join('\n'),
  },
  {
    nombre: 'analisis',
    titulo: 'Análisis de un problema',
    descripcion: 'Investiga causa raíz y alternativas antes de tocar nada.',
    contenido: [
      'Antes de cambiar código, analizá el problema descripto:',
      '',
      '1. Reproducí o ubicá el comportamiento en el código y explicá la causa raíz con evidencia (archivos, líneas, datos).',
      '2. Listá las alternativas de solución con sus ventajas, desventajas y riesgos.',
      '3. Recomendá una y detallá los pasos para aplicarla y cómo verificar que funcionó.',
      '',
      'No modifiques archivos: entregá solo el análisis.',
    ].join('\n'),
  },
];

/** `{ rol: plantilla }` → plantillas sin título ni descripción (lo mínimo para sembrar o para un test). */
export function templatesFrom(record: Readonly<Record<string, string>>): TemplateInput[] {
  return Object.entries(record).map(([rol, plantilla]) => ({ rol, titulo: '', descripcion: '', plantilla }));
}

/**
 * Plantillas iniciales. Se siembran UNA sola vez por base: si la persona las borra o las edita, no vuelven. Son puntos
 * de partida, no configuración.
 */
export const DEFAULT_TEMPLATES: readonly TemplateInput[] = [
  ...templatesFrom(DEFAULT_ROLE_TEMPLATES).map((template) => ({ ...template, ...ROLE_INFO[template.rol] })),
  ...FIXED_PROMPTS.map(({ nombre, titulo, descripcion, contenido }) => ({ rol: nombre, titulo, descripcion, plantilla: contenido })),
];

/**
 * Una plantilla usada fuera de una tarea (prompt MCP): las variables se completan con `detalle` como pedido, y si no
 * usa `{{descripcion}}` el detalle va debajo del texto, igual que en un paso.
 */
export function renderStandalone(plantilla: string, detalle: string): string {
  const own = detalle.trim();
  const text = plantilla.replace(/\{\{(\w+)\}\}/g, (_match, key: string) => (key === 'descripcion' ? own : ''));
  const body = text.replace(/\n{3,}/g, '\n\n').trim();
  return plantilla.includes('{{descripcion}}') || own === '' ? body : `${body}\n\n${own}`;
}
