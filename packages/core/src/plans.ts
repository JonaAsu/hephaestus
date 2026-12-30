import { cleanPipelineSteps, type PipelineStep } from './pipelines';
import { DIRECT_ROLE } from './roles';
import type { TaskEstado } from './states';

/**
 * Planes: plan → fases → tareas. La ESTRUCTURA es la fuente (se guarda como documento en `plans.contenido`) y el
 * Markdown se genera de ella, así el archivo y las tareas nunca se contradicen. Todo lo de acá es puro: lo usan el
 * servidor al guardar, la UI al editar y, más adelante, el planificador (lo que devuelve un modelo se valida igual).
 */

export const PLAN_ORIGENES = ['existente', 'nuevo'] as const;
export type PlanOrigen = (typeof PLAN_ORIGENES)[number];

export const PLAN_ESTADOS = ['borrador', 'aprobado', 'ejecutando', 'detenido', 'esperando-fase', 'completado', 'cancelado'] as const;
export type PlanEstado = (typeof PLAN_ESTADOS)[number];

export const PLAN_LIMITS = {
  nombre: 120,
  fases: 12,
  tareasPorFase: 25,
  tareasPorPlan: 150,
  titulo: 200,
  texto: 4_000,
  /** Descripción de una tarea: es el pedido que recibe el agente. */
  descripcion: 20_000,
  item: 500,
  items: 30,
  referencias: 40,
} as const;

/** Una tarea del plan. `clave` es estable entre versiones (`F2-T3`): con ella se replanifica sin tocar lo ejecutado. */
export interface PlanTask {
  clave: string;
  titulo: string;
  /** El pedido para el agente. */
  descripcion: string;
  criterios: string;
  /** Componentes que toca (vacío = los del plan). */
  componentIds: string[];
  /** Correr en una copia de trabajo propia. */
  aislar: boolean;
  /** Pipeline propio; ausente = el del plan (`PlanContent.pasos`). */
  pasos?: PipelineStep[];
}

export interface PlanPhase {
  clave: string;
  nombre: string;
  objetivo: string;
  /** Qué tiene que ser cierto para dar la fase por terminada. */
  criterioSalida: string;
  /** Al terminar la fase, esperar la aprobación de la persona antes de seguir. */
  cortar: boolean;
  tareas: PlanTask[];
}

export interface PlanContent {
  objetivo: string;
  alcance: string;
  supuestos: string[];
  fueraDeAlcance: string[];
  riesgos: string[];
  /** Pipeline por defecto de las tareas (agente, revisión, verificación…); ausente = todavía sin elegir. */
  pasos?: PipelineStep[];
  fases: PlanPhase[];
}

/** Una carpeta o archivo de un componente que el plan señala como punto de partida. */
export interface PlanReference {
  componentId: string;
  /** Relativa a la carpeta del componente ('' = la carpeta entera). */
  ruta: string;
  tipo: 'carpeta' | 'archivo';
}

export const EMPTY_PLAN: PlanContent = { objetivo: '', alcance: '', supuestos: [], fueraDeAlcance: [], riesgos: [], fases: [] };

export class PlanValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanValidationError';
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const CLAVE_FASE = /^F(\d{1,3})$/;
const CLAVE_TAREA = /^F(\d{1,3})-T(\d{1,3})$/;

function text(value: unknown, max: number, campo: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new PlanValidationError(`${campo}: tiene que ser texto.`);
  const clean = value.replace(/\r\n?/g, '\n').trim();
  if (clean.length > max) throw new PlanValidationError(`${campo}: supera los ${max} caracteres.`);
  return clean;
}

function list(value: unknown, campo: string): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new PlanValidationError(`${campo}: tiene que ser una lista.`);
  const items = value.map((item, i) => text(item, PLAN_LIMITS.item, `${campo} ${i + 1}`)).filter((item) => item !== '');
  if (items.length > PLAN_LIMITS.items) throw new PlanValidationError(`${campo}: hasta ${PLAN_LIMITS.items} elementos.`);
  return items;
}

/** Un pipeline opcional: ausente, null o vacío = sin definir. Solo la forma; los agentes se comprueban al aprobar. */
function steps(value: unknown, campo: string): { pasos?: PipelineStep[] } {
  if (value === undefined || value === null || (Array.isArray(value) && value.length === 0)) return {};
  try {
    return { pasos: cleanPipelineSteps(value) };
  } catch (error) {
    throw new PlanValidationError(`${campo}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * Valida y normaliza el contenido de un plan: textos acotados, topes de fases y tareas, componentes que pertenecen al
 * plan, y CLAVES ESTABLES. Una clave que ya existe y no se repite se conserva (aunque la fase o la tarea se haya
 * movido); a lo nuevo, o a lo repetido, se le asigna la siguiente libre. Nunca se reutiliza un número ya visto en
 * `previas` (las claves de versiones anteriores): una tarea borrada no le presta su clave a otra.
 */
export function cleanPlanContent(raw: unknown, options: { componentIds: readonly string[]; previas?: Iterable<string> }): PlanContent {
  if (!isRecord(raw)) throw new PlanValidationError('El plan tiene que ser un objeto.');
  const fasesRaw = raw['fases'] ?? [];
  if (!Array.isArray(fasesRaw)) throw new PlanValidationError('fases: tiene que ser una lista.');
  if (fasesRaw.length > PLAN_LIMITS.fases) throw new PlanValidationError(`El plan puede tener hasta ${PLAN_LIMITS.fases} fases.`);
  const allowed = new Set(options.componentIds);

  // Números ya usados (en esta versión y en las anteriores): lo nuevo toma el siguiente.
  const previas = [...(options.previas ?? [])];
  let maxFase = 0;
  const maxTarea = new Map<number, number>();
  const note = (clave: string): void => {
    const fase = CLAVE_FASE.exec(clave);
    if (fase) maxFase = Math.max(maxFase, Number(fase[1]));
    const tarea = CLAVE_TAREA.exec(clave);
    if (tarea) {
      maxFase = Math.max(maxFase, Number(tarea[1]));
      maxTarea.set(Number(tarea[1]), Math.max(maxTarea.get(Number(tarea[1])) ?? 0, Number(tarea[2])));
    }
  };
  previas.forEach(note);
  for (const fase of fasesRaw) {
    if (!isRecord(fase)) continue;
    if (typeof fase['clave'] === 'string') note(fase['clave']);
    for (const tarea of Array.isArray(fase['tareas']) ? fase['tareas'] : []) if (isRecord(tarea) && typeof tarea['clave'] === 'string') note(tarea['clave']);
  }

  const usadas = new Set<string>();
  let totalTareas = 0;
  const fases = fasesRaw.map((faseRaw, fi): PlanPhase => {
    const campo = `Fase ${fi + 1}`;
    if (!isRecord(faseRaw)) throw new PlanValidationError(`${campo}: tiene que ser un objeto.`);
    let clave = typeof faseRaw['clave'] === 'string' && CLAVE_FASE.test(faseRaw['clave']) && !usadas.has(faseRaw['clave']) ? faseRaw['clave'] : `F${++maxFase}`;
    usadas.add(clave);
    const numeroFase = Number(CLAVE_FASE.exec(clave)![1]);
    const nombre = text(faseRaw['nombre'], PLAN_LIMITS.titulo, `${campo}, nombre`);
    if (nombre === '') throw new PlanValidationError(`${campo}: falta el nombre.`);

    const tareasRaw = faseRaw['tareas'] ?? [];
    if (!Array.isArray(tareasRaw)) throw new PlanValidationError(`${campo}: las tareas tienen que ser una lista.`);
    if (tareasRaw.length > PLAN_LIMITS.tareasPorFase) throw new PlanValidationError(`${campo}: hasta ${PLAN_LIMITS.tareasPorFase} tareas por fase.`);
    totalTareas += tareasRaw.length;
    if (totalTareas > PLAN_LIMITS.tareasPorPlan) throw new PlanValidationError(`El plan puede tener hasta ${PLAN_LIMITS.tareasPorPlan} tareas.`);

    const tareas = tareasRaw.map((tareaRaw, ti): PlanTask => {
      const campoT = `${campo}, tarea ${ti + 1}`;
      if (!isRecord(tareaRaw)) throw new PlanValidationError(`${campoT}: tiene que ser un objeto.`);
      // Una tarea movida de fase conserva su clave: la clave identifica la tarea, no su lugar.
      const propia = typeof tareaRaw['clave'] === 'string' && CLAVE_TAREA.test(tareaRaw['clave']) && !usadas.has(tareaRaw['clave']) ? tareaRaw['clave'] : null;
      const claveT = propia ?? `F${numeroFase}-T${(() => {
        const next = (maxTarea.get(numeroFase) ?? 0) + 1;
        maxTarea.set(numeroFase, next);
        return next;
      })()}`;
      usadas.add(claveT);
      const titulo = text(tareaRaw['titulo'], PLAN_LIMITS.titulo, `${campoT}, título`);
      if (titulo === '') throw new PlanValidationError(`${campoT}: falta el título.`);
      const componentIds = tareaRaw['componentIds'] ?? [];
      if (!Array.isArray(componentIds) || componentIds.some((id) => typeof id !== 'string')) throw new PlanValidationError(`${campoT}: componentes inválidos.`);
      const ajeno = (componentIds as string[]).find((id) => !allowed.has(id));
      if (ajeno !== undefined) throw new PlanValidationError(`${campoT}: el componente ${ajeno} no es parte del plan.`);
      return {
        clave: claveT,
        titulo,
        descripcion: text(tareaRaw['descripcion'], PLAN_LIMITS.descripcion, `${campoT}, descripción`),
        criterios: text(tareaRaw['criterios'], PLAN_LIMITS.texto, `${campoT}, criterios`),
        componentIds: [...new Set(componentIds as string[])],
        aislar: tareaRaw['aislar'] === true,
        ...steps(tareaRaw['pasos'], `${campoT}, pipeline`),
      };
    });
    clave = clave as string;
    return {
      clave,
      nombre,
      objetivo: text(faseRaw['objetivo'], PLAN_LIMITS.texto, `${campo}, objetivo`),
      criterioSalida: text(faseRaw['criterioSalida'], PLAN_LIMITS.texto, `${campo}, criterio de salida`),
      cortar: faseRaw['cortar'] === true,
      tareas,
    };
  });

  return {
    objetivo: text(raw['objetivo'], PLAN_LIMITS.texto, 'Objetivo'),
    alcance: text(raw['alcance'], PLAN_LIMITS.texto, 'Alcance'),
    supuestos: list(raw['supuestos'], 'Supuestos'),
    fueraDeAlcance: list(raw['fueraDeAlcance'], 'Fuera de alcance'),
    riesgos: list(raw['riesgos'], 'Riesgos'),
    ...steps(raw['pasos'], 'Pipeline del plan'),
    fases,
  };
}

/** Todas las claves de un plan (fases y tareas), para no reutilizarlas en versiones siguientes. */
export function planKeys(content: PlanContent): string[] {
  return content.fases.flatMap((fase) => [fase.clave, ...fase.tareas.map((tarea) => tarea.clave)]);
}

export function countPlanTasks(content: PlanContent): number {
  return content.fases.reduce((n, fase) => n + fase.tareas.length, 0);
}

/** Un pipeline en una línea: `claude (sonnet) → verificación → codex (gpt, revisar)`. */
export function describeSteps(pasos: readonly PipelineStep[]): string {
  return pasos.map((s) => (s.tipo === 'verificacion' ? 'verificación' : `${s.agentId} (${s.modelo}${s.rol === DIRECT_ROLE ? '' : `, ${s.rol}`})`)).join(' → ');
}

const ORIGEN_LABEL: Record<PlanOrigen, string> = { existente: 'Sobre un proyecto existente', nuevo: 'Proyecto sin base previa' };

/**
 * El plan como Markdown, para el archivo junto a la base, la vista previa y (más adelante) el vault y el prompt de las
 * tareas. Los textos los escribió una persona o un modelo: van tal cual, pero nunca pueden romper los encabezados
 * del documento (una línea que empieza con `#` se escapa).
 */
export function renderPlanMarkdown(input: {
  nombre: string;
  proyecto: string;
  origen: PlanOrigen;
  estado: PlanEstado;
  version: number;
  componentes: ReadonlyArray<{ id: string; nombre: string; cwd: string }>;
  referencias: ReadonlyArray<PlanReference>;
  adjuntos: readonly string[];
  contenido: PlanContent;
}): string {
  const safe = (value: string): string => value.replace(/^(\s*)#/gm, '$1\\#');
  const byId = new Map(input.componentes.map((c) => [c.id, c]));
  const c = input.contenido;
  const out: string[] = [
    `# Plan: ${safe(input.nombre)}`,
    '',
    `- Proyecto: ${safe(input.proyecto)}`,
    `- Origen: ${ORIGEN_LABEL[input.origen]}`,
    `- Estado: ${input.estado} · versión ${input.version}`,
    `- Fases: ${c.fases.length} · tareas: ${countPlanTasks(c)}`,
  ];
  const section = (titulo: string, body: string): void => {
    if (body.trim() === '') return;
    out.push('', `## ${titulo}`, '', safe(body));
  };
  const bullets = (titulo: string, items: readonly string[]): void => section(titulo, items.map((item) => `- ${item}`).join('\n'));

  section('Objetivo', c.objetivo);
  section('Alcance', c.alcance);
  if (input.componentes.length > 0) bullets('Componentes', input.componentes.map((comp) => `${comp.nombre}: \`${comp.cwd}\``));
  if (input.referencias.length > 0) {
    bullets(
      'Puntos de partida',
      input.referencias.map((ref) => {
        const comp = byId.get(ref.componentId);
        const ruta = ref.ruta === '' ? '(carpeta entera)' : `${ref.ruta}${ref.tipo === 'carpeta' ? '/' : ''}`;
        return `${comp?.nombre ?? ref.componentId}: \`${ruta}\``;
      }),
    );
  }
  if (input.adjuntos.length > 0) bullets('Adjuntos', input.adjuntos.map((ruta) => `\`${ruta}\``));
  if (c.pasos !== undefined) section('Pipeline por defecto', describeSteps(c.pasos));
  bullets('Supuestos', c.supuestos);
  bullets('Fuera de alcance', c.fueraDeAlcance);
  bullets('Riesgos', c.riesgos);

  for (const fase of c.fases) {
    out.push('', `## ${fase.clave} · ${safe(fase.nombre)}`);
    if (fase.objetivo !== '') out.push('', `**Objetivo:** ${safe(fase.objetivo)}`);
    if (fase.criterioSalida !== '') out.push('', `**Criterio de salida:** ${safe(fase.criterioSalida)}`);
    if (fase.cortar) out.push('', '_Al terminar esta fase se espera la aprobación antes de seguir._');
    if (fase.tareas.length === 0) out.push('', '_Sin tareas todavía._');
    for (const tarea of fase.tareas) {
      out.push('', `### ${tarea.clave} · ${safe(tarea.titulo)}`);
      const meta = [
        tarea.componentIds.length === 0 ? null : `Componentes: ${tarea.componentIds.map((id) => byId.get(id)?.nombre ?? id).join(', ')}`,
        tarea.aislar ? 'Aislada en copia de trabajo' : null,
        tarea.pasos === undefined ? null : `Pipeline: ${describeSteps(tarea.pasos)}`,
      ].filter((x) => x !== null);
      if (meta.length > 0) out.push('', `_${meta.join(' · ')}_`);
      if (tarea.descripcion !== '') out.push('', safe(tarea.descripcion));
      if (tarea.criterios !== '') out.push('', '**Criterios de aceptación:**', '', safe(tarea.criterios));
    }
  }
  return `${out.join('\n')}\n`;
}

/** Qué parte del plan se ejecuta. Siempre en el orden del plan. */
export type PlanScope = { tipo: 'plan' } | { tipo: 'fase'; fase: string } | { tipo: 'seleccion'; claves: string[] };

/** Una ejecución en curso o detenida. */
export interface PlanExecution {
  alcance: PlanScope;
  /** Claves de las tareas del alcance, en el orden del plan. */
  claves: string[];
  /** La tarea que el plan mandó a la cola por última vez (id); null = todavía ninguna desde que se inició o continuó. */
  actual: string | null;
  /** Fases con corte que ya no hay que consultar: las aprobó la persona o estaban terminadas al arrancar. */
  fasesAprobadas: string[];
  /** Por qué está detenido o qué espera; null mientras corre. */
  motivo: string | null;
}

/** El plan como se aprobó, mientras se lo está cambiando: contra esto se compara al aprobar, y a esto se vuelve. */
export interface PlanSnapshot {
  version: number;
  contenido: PlanContent;
  componentIds: string[];
  referencias: PlanReference[];
}

/** Un plan guardado. `contenido` es la versión vigente; cada cambio deja una fila en `plan_versions`. */
export interface Plan {
  id: string;
  projectId: string;
  nombre: string;
  origen: PlanOrigen;
  estado: PlanEstado;
  /** Componentes que abarca (en un plan sin base, el destino; puede estar vacío). */
  componentIds: string[];
  referencias: PlanReference[];
  contenido: PlanContent;
  /** Número de la versión vigente. */
  version: number;
  /** Agente del planificador (lo usa la conversación); null = el del ajuste «agente de la tarea nueva». */
  agentId: string | null;
  /** Modelo del planificador; null = el del agente por defecto. */
  modelo: string | null;
  /** La última ejecución pedida; null = ninguna, o la anterior terminó. */
  ejecucion: PlanExecution | null;
  /** No nulo ⇔ es un borrador de CAMBIOS sobre un plan que ya creó sus tareas. */
  aprobado: PlanSnapshot | null;
  createdAt: number;
  updatedAt: number;
}

export const PLAN_VERSION_ORIGENES = ['manual', 'restaurada', 'planificador'] as const;
export type PlanVersionOrigen = (typeof PLAN_VERSION_ORIGENES)[number];

export interface PlanVersion {
  id: string;
  planId: string;
  numero: number;
  contenido: PlanContent;
  origen: PlanVersionOrigen;
  createdAt: number;
}

export type NewPlan = Pick<Plan, 'projectId' | 'nombre' | 'origen' | 'componentIds' | 'referencias' | 'contenido' | 'agentId'>;
export type PlanPatch = Partial<Pick<Plan, 'nombre' | 'componentIds' | 'referencias' | 'contenido' | 'version' | 'agentId' | 'modelo' | 'estado' | 'ejecucion' | 'aprobado'>>;

/** Un plan en la lista: lo justo para elegirlo. */
export interface PlanSummary {
  id: string;
  projectId: string;
  proyecto: string;
  nombre: string;
  origen: PlanOrigen;
  estado: PlanEstado;
  fases: number;
  tareas: number;
  version: number;
  updatedAt: number;
  /** Tareas del tablero creadas al aprobarlo y cuántas están hechas; null = todavía no las creó. */
  avance: { creadas: number; hechas: number } | null;
}

/** Una tarea del tablero creada por el plan. */
export interface PlanTaskLink {
  id: string;
  clave: string;
  fase: string;
  orden: number;
  titulo: string;
  estado: TaskEstado;
  archivada: boolean;
  aislar: boolean;
  /** Si cambia archivos queda en Revisión, así que detiene el plan. */
  revisarCambios: boolean;
  /** Algún paso puede pedir permiso (modo manual o edición): si nadie responde, queda en Revisión. */
  puedePreguntar: boolean;
}

/** Lo gastado en un plan. Pagado (API) y equivalente en precio de API (suscripción) van aparte, como en Informes. */
export interface PlanCost {
  tareas: { costoUsd: number; equivalenteUsd: number };
  conversacion: { costoUsd: number; equivalenteUsd: number };
  /** Ejecuciones y respuestas terminadas que no informaron su costo: el total real es mayor. */
  sinInformar: number;
}

/** Un plan con lo que hace falta para mostrarlo y editarlo. */
export interface PlanView {
  plan: Plan;
  proyecto: { id: string; nombre: string };
  /** Todos los componentes del proyecto (para elegir); los del plan son los de `plan.componentIds`. */
  componentes: Array<{ id: string; nombre: string; cwd: string }>;
  adjuntos: Array<{ nombre: string; bytes: number; ruta: string; createdAt: number }>;
  /** Dónde quedó escrito el documento del plan; null si el servidor no guarda archivos (base en memoria). */
  documento: string | null;
  /** Solo un borrador se edita, y no mientras el planificador responde. */
  editable: boolean;
  /** El planificador está respondiendo. */
  pensando: boolean;
  /** Qué falta para poder aprobarlo (vacío = se puede). Solo se calcula en borrador. */
  pendientes: string[];
  /** Las tareas que creó al aprobarse, en el orden del plan. */
  tareas: PlanTaskLink[];
  costo: PlanCost;
}

const RESUMEN_TAREA = 700;
const RESUMEN_TOTAL = 6_000;
const SIGUIENTES = 12;
export const PLAN_CONTEXT_HEADING = '## Contexto del plan';

const cut = (text: string, max: number): string => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max)}…`;
};

/**
 * Lo que recibe el agente de una tarea de un plan, además de su pedido: para qué es el plan, en qué fase está, qué
 * hicieron las tareas anteriores (acotado: si no entra todo se priorizan las más recientes) y qué queda para otras.
 */
export function planTaskContext(input: {
  nombre: string;
  contenido: PlanContent;
  clave: string;
  /** Rutas absolutas de los puntos de partida. */
  referencias: readonly string[];
  /** Las tareas ya hechas antes que esta, en orden, con la respuesta final de su agente. */
  previas: ReadonlyArray<{ clave: string; titulo: string; resumen: string | null }>;
  /** Ruta del documento, si el agente puede leerlo. */
  documento: string | null;
}): string {
  const todas = input.contenido.fases.flatMap((fase) => fase.tareas.map((tarea) => ({ fase, tarea })));
  const index = todas.findIndex((x) => x.tarea.clave === input.clave);
  const propia = todas[index];
  const c = input.contenido;
  const out = [
    PLAN_CONTEXT_HEADING,
    `Esta es la tarea ${input.clave} del plan «${input.nombre}»${index === -1 ? '' : ` (${index + 1} de ${todas.length})`}. Hacé solo lo que pide esta tarea: las demás se ejecutan aparte.`,
  ];
  if (c.objetivo !== '') out.push(`**Objetivo del plan:** ${c.objetivo}`);
  if (c.alcance !== '') out.push(`**Alcance:** ${c.alcance}`);
  if (c.fueraDeAlcance.length > 0) out.push(`**Fuera de alcance:**\n${c.fueraDeAlcance.map((x) => `- ${x}`).join('\n')}`);
  if (propia !== undefined) {
    const { fase } = propia;
    out.push([`**Fase ${fase.clave} · ${fase.nombre}**${fase.objetivo === '' ? '' : `: ${fase.objetivo}`}`, ...(fase.criterioSalida === '' ? [] : [`La fase termina cuando: ${fase.criterioSalida}`])].join('\n'));
  }
  if (input.referencias.length > 0) out.push(`**Puntos de partida** (leelos antes de empezar y seguí sus convenciones):\n${input.referencias.map((x) => `- ${x}`).join('\n')}`);
  if (input.previas.length > 0) {
    let resto = RESUMEN_TOTAL;
    const lineas = [...input.previas].reverse().map((previa) => {
      const resumen = previa.resumen === null || resto <= 0 ? '' : cut(previa.resumen, Math.min(RESUMEN_TAREA, resto));
      resto -= resumen.length;
      return `- ${previa.clave} «${previa.titulo}»${resumen === '' ? '' : `: ${resumen}`}`;
    });
    out.push(`**Lo que ya hicieron las tareas anteriores** (está en los archivos; verificalo ahí si lo necesitás):\n${lineas.reverse().join('\n')}`);
  }
  const siguen = index === -1 ? [] : todas.slice(index + 1);
  if (siguen.length > 0) {
    out.push(`**Queda para después** (no lo adelantes):\n${siguen.slice(0, SIGUIENTES).map((x) => `- ${x.tarea.clave} «${x.tarea.titulo}»`).join('\n')}${siguen.length > SIGUIENTES ? `\n- … y ${siguen.length - SIGUIENTES} más` : ''}`);
  }
  if (input.documento !== null) out.push(`El plan completo está en ${input.documento} (solo lectura).`);
  return out.join('\n\n');
}
