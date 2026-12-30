import { existsSync } from 'node:fs';
import { DEFAULT_ROLE_TEMPLATES, DIRECT_ROLE, renderTemplate, SUGGESTIONS_INSTRUCTION, VERDICT_INSTRUCTION, type ProjectComponent, type Task, type TaskStep } from '@aisd/core';

export { DIRECT_ROLE };

/** Encabezado con el que se agrega el pedido a una plantilla que no usa {{descripcion}}. */
export const PEDIDO_HEADING = '## Lo que pide la tarea';

/** Encabezado del prompt de un paso de cambios pedidos en una revisión. */
export const CAMBIOS_HEADING = '# Cambios pedidos en la revisión';

/** Encabezado bajo el que viajan los criterios de aceptación de la tarea. */
export const CRITERIOS_HEADING = '## Criterios de aceptación';

/** Encabezado del prompt de un paso que se repite para corregir lo que marcó una verificación o un revisor. */
export const CORRECCION_HEADING = '# Corrección pedida';

/** Los componentes que toca la tarea: los que declara o, si no declara ninguno, todos los del proyecto. */
export function affectedComponents(task: Pick<Task, 'componentIds'>, components: readonly ProjectComponent[]): ProjectComponent[] {
  const declared = task.componentIds.flatMap((id) => components.find((c) => c.id === id) ?? []);
  return declared.length > 0 ? declared : [...components];
}

const isWithin = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir.replace(/\/+$/, '')}/`);

/**
 * A qué carpetas del proyecto accede el agente además de su `cwd`:
 *   - `trabajo`: los componentes afectados por la tarea (sin declarar ninguno, son todos).
 *   - `lectura`: los que la tarea NO toca (solo cuando declara alguno). Quedan afuera los que se solapan con una carpeta
 *     de trabajo: prohibir escribir en ellos prohibiría también escribir donde sí debe.
 */
export function componentAccess(
  task: Pick<Task, 'componentIds'>,
  components: readonly ProjectComponent[],
  cwd: string,
  exists: (path: string) => boolean = existsSync,
): { trabajo: ProjectComponent[]; lectura: ProjectComponent[] } {
  const afectados = affectedComponents(task, components);
  const carpetas = [cwd, ...afectados.map((c) => c.cwd)];
  const seen = new Set<string>([cwd]);
  const unique = (c: ProjectComponent): boolean => {
    if (seen.has(c.cwd) || !exists(c.cwd)) return false;
    seen.add(c.cwd);
    return true;
  };
  const trabajo = afectados.filter(unique);
  const lectura = components.filter((c) => !afectados.includes(c) && !carpetas.some((dir) => isWithin(c.cwd, dir) || isWithin(dir, c.cwd))).filter(unique);
  return { trabajo, lectura };
}

/**
 * Arma el prompt que recibe el agente en un paso. El «pedido» es el prompt mejorado si lo hay o, si no, la
 * descripción (que puede empezar con un prompt guardado): nunca se pierde, haya o no plantilla.
 *
 *   - Sin plantilla (`DIRECT_ROLE`): el pedido tal cual.
 *   - Con plantilla: la del rol rellenada. Si no menciona {{descripcion}} (las de revisar/tests/documentar están
 *     pensadas para pasos posteriores), el pedido se agrega al final igual.
 *   - Paso de cambios pedidos en una revisión (`instrucciones`): el comentario es el pedido y la tarea original va
 *     como contexto (el agente no tiene que rehacerla sino corregir lo hecho).
 * En ambos casos se suman, si los hay, el resultado del paso anterior, el contexto del proyecto desde las notas y la
 * memoria de sesiones anteriores.
 *
 * Las sesiones de Claude viven a nivel de grupo (`projects/Interno`) y no del repo, así que cuando hay
 * varios componentes el prompt tiene que decir CUÁLES son los afectados y dónde están.
 */
export const ADJUNTOS_HEADING = '## Archivos adjuntos';

export function buildPrompt(input: {
  task: Pick<Task, 'titulo' | 'descripcion' | 'promptMejorado' | 'componentIds'> & Partial<Pick<Task, 'criterios'>>;
  step: Pick<TaskStep, 'rol'> & Partial<Pick<TaskStep, 'instrucciones' | 'correccion'>>;
  /** Plantilla guardada para el rol (editable por el usuario); si no hay, se usa la inicial. */
  template: string | null;
  projectComponents: readonly ProjectComponent[];
  /** Directorio en el que arranca el agente; sin plantilla, si no es el de los componentes se le dicen cuáles son. */
  cwd?: string;
  /** Resultado del paso anterior (pipelines); vacío en el primer paso. */
  handoff?: string;
  /** Nota del proyecto desde las notas (si se activó «contexto del proyecto»). */
  contexto?: string | null;
  /** Memoria de las últimas sesiones del proyecto (solo en una sesión nueva, si se activó). */
  memoria?: string | null;
  /** Índice del mapa del código de los componentes afectados (solo en una sesión nueva, si se activó). */
  mapa?: string | null;
  /** Otros componentes del proyecto que el agente puede leer pero no modificar. */
  lectura?: readonly ProjectComponent[];
  /** Contexto del plan al que pertenece la tarea (bloque ya armado por `planTaskContext`). */
  plan?: string | null;
  /** Rutas de los archivos que la persona adjuntó a la tarea (capturas, documentos). */
  adjuntos?: readonly string[];
  /** Lecciones del proyecto (bloque ya armado por `lessonsBlock`): correcciones que no hay que repetir. */
  lecciones?: string | null;
  /** Pedirle que termine proponiendo los pasos siguientes. Va aparte del pedido, siempre al final. */
  sugerencias?: boolean;
  /** Paso de revisión: pedirle que termine con su veredicto (aprobado / cambios). */
  veredicto?: boolean;
}): string {
  const { task, step } = input;
  const pedido = (task.promptMejorado ?? task.descripcion).trim();
  const handoff = input.handoff?.trim() ?? '';

  let body: string;
  let handoffIncluded = false;
  const instrucciones = step.instrucciones?.trim() ?? '';
  const correccion = step.correccion?.trim() ?? '';
  if (correccion !== '') {
    // Gana sobre todo lo demás: el paso ya se ejecutó y lo único que falta es que la verificación pase.
    const componentes = affectedComponents(task, input.projectComponents).map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`).join('\n');
    body = [
      `${CORRECCION_HEADING} de «${task.titulo}»`,
      'Lo que hiciste en esta tarea pasó por un control posterior y no lo superó. Corregí lo que se indica abajo, sin deshacer lo que la tarea pide.',
      correccion,
      'Lo hecho hasta ahora ya está en los archivos: trabajá sobre eso, no empieces de cero.',
      ...(componentes === '' ? [] : ['## Componentes', componentes]),
      ...(instrucciones !== '' ? ['## Los cambios que se habían pedido (contexto)', instrucciones] : []),
      ...(pedido === '' ? [] : ['## La tarea original (contexto)', pedido]),
    ].join('\n\n');
  } else if (instrucciones !== '') {
    const componentes = affectedComponents(task, input.projectComponents).map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`).join('\n');
    body = [
      `${CAMBIOS_HEADING} de «${task.titulo}»`,
      'Revisé lo que se hizo en esta tarea y quiero estos cambios:',
      instrucciones,
      'Lo hecho hasta ahora ya está en los archivos: trabajá sobre eso, no empieces de cero.',
      ...(componentes === '' ? [] : ['## Componentes', componentes]),
      ...(pedido === '' ? [] : ['## La tarea original (contexto)', pedido]),
    ].join('\n\n');
  } else if (step.rol === DIRECT_ROLE) {
    body = pedido === '' ? task.titulo : pedido;
    // El pedido va tal cual, pero si el agente arranca en OTRO directorio (la sesión vinculada al proyecto manda el
    // cwd) no tiene cómo saber sobre qué componentes es la tarea: se le dicen cuáles y dónde están.
    const afectados = affectedComponents(task, input.projectComponents);
    if (input.cwd !== undefined && afectados.some((c) => c.cwd !== input.cwd)) {
      const lista = afectados.map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`).join('\n');
      body = `${body}\n\n## Componentes\n\nEstás trabajando desde ${input.cwd}. La tarea es sobre:\n${lista}`;
    }
  } else {
    const template = input.template ?? DEFAULT_ROLE_TEMPLATES[step.rol] ?? '{{titulo}}\n\n{{descripcion}}';
    // Sin paso anterior, la línea de {{handoff}} se quita de la PLANTILLA (no del pedido) para no dejar un hueco.
    const framed = handoff === '' ? template.replace(/(^|\n)[ \t]*\{\{handoff\}\}[ \t]*(?=\n|$)/g, '').replace(/\n{3,}/g, '\n\n') : template;
    const componentes = affectedComponents(task, input.projectComponents).map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`).join('\n');
    body = renderTemplate(framed, {
      titulo: task.titulo,
      descripcion: pedido,
      componentes: componentes === '' ? '(sin componentes registrados)' : componentes,
      handoff,
    }).trim();
    if (!template.includes('{{descripcion}}') && pedido !== '') body = `${body}\n\n${PEDIDO_HEADING}\n\n${pedido}`;
    handoffIncluded = template.includes('{{handoff}}');
  }

  // Lo del paso anterior llega siempre: si no, un pipeline revisar → implementar perdería los hallazgos justo donde más importan.
  if (handoff !== '' && !handoffIncluded && correccion === '') body = `${body}\n\n${handoff}`;
  // Los criterios valen para todo paso: quien implementa sabe cuándo terminó y quien revisa, contra qué mirar.
  const criterios = task.criterios?.trim() ?? '';
  if (criterios !== '') body = `${body}\n\n${CRITERIOS_HEADING}\n\nLa tarea está terminada solo si se cumple todo esto. Si algo no se puede cumplir, decilo en vez de darla por hecha.\n\n${criterios}`;
  const plan = input.plan?.trim() ?? '';
  if (plan !== '') body = `${body}\n\n${plan}`;
  const adjuntos = input.adjuntos ?? [];
  if (adjuntos.length > 0) {
    body = `${body}\n\n${ADJUNTOS_HEADING}\n\nLa persona adjuntó estos archivos a la tarea (capturas, documentos). Abrilos con tus herramientas de lectura si te sirven; no los modifiques:\n${adjuntos.map((ruta) => `- ${ruta}`).join('\n')}`;
  }
  const lecciones = input.lecciones?.trim() ?? '';
  if (lecciones !== '') body = `${body}\n\n${lecciones}`;
  const contexto = input.contexto?.trim() ?? '';
  if (contexto !== '') body = `${body}\n\n## Contexto del proyecto (nota de tus notas)\n\n${contexto}`;
  const memoria = input.memoria?.trim() ?? '';
  if (memoria !== '') body = `${body}\n\n## Memoria de sesiones anteriores del proyecto\n\nLo que se guardó de las últimas sesiones de este proyecto. Es contexto, no parte del pedido.\n\n${memoria}`;
  const mapa = input.mapa?.trim() ?? '';
  if (mapa !== '') body = `${body}\n\n## Mapa del código\n\n${mapa}`;
  const lectura = input.lectura ?? [];
  if (lectura.length > 0) {
    const carpetas = lectura.map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`).join('\n');
    body = `${body}\n\n## Otros componentes del proyecto (solo lectura)\n\nPodés leer su código y documentación si te sirve para esta tarea; no los modifiques:\n${carpetas}`;
  }
  if (input.sugerencias === true) body = `${body}\n\n${SUGGESTIONS_INSTRUCTION}`;
  // El veredicto va último: es lo que el pipeline lee para decidir si sigue o devuelve el trabajo.
  return input.veredicto === true ? `${body}\n\n${VERDICT_INSTRUCTION}` : body;
}
