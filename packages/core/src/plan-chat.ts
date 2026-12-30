import type { Facturacion } from './entities';
import { planTaskChanges } from './plan-changes';
import { PLAN_LIMITS, countPlanTasks, type PlanContent, type PlanOrigen } from './plans';
import type { TaskEstado } from './states';

/**
 * La conversación con el planificador de un plan. El planificador es un agente en SOLO LECTURA: responde en texto y,
 * cuando el plan cambia, agrega al final un bloque ```plan con el plan COMPLETO en JSON. Lo escribió un modelo: acá se
 * separa y se traduce; `cleanPlanContent` lo valida como a cualquier otro contenido.
 */

export const PLAN_MESSAGE_ESTADOS = ['pensando', 'ok', 'fallo', 'cancelado', 'interrumpido'] as const;
export type PlanMessageEstado = (typeof PLAN_MESSAGE_ESTADOS)[number];

export interface PlanMessage {
  id: string;
  planId: string;
  autor: 'persona' | 'planificador';
  texto: string;
  estado: PlanMessageEstado;
  /** Qué cambió en el plan con este turno; null = nada. */
  cambios: string | null;
  /** Por qué no se aplicó (o se ajustó) lo que propuso, o por qué falló el turno. */
  aviso: string | null;
  /** La versión del plan al cerrar el turno: si después cambia, el planificador tiene que volver a verlo. */
  version: number | null;
  agentId: string | null;
  modelo: string | null;
  sessionRef: string | null;
  costoUsd: number | null;
  facturacion: Facturacion | null;
  createdAt: number;
  endedAt: number | null;
}

export type NewPlanMessage = Pick<PlanMessage, 'planId' | 'autor' | 'texto' | 'estado' | 'agentId' | 'modelo'>;
export type PlanMessagePatch = Partial<Pick<PlanMessage, 'texto' | 'estado' | 'cambios' | 'aviso' | 'version' | 'sessionRef' | 'costoUsd' | 'facturacion' | 'endedAt'>>;

export interface PlanChat {
  mensajes: PlanMessage[];
  pensando: boolean;
  /** Lo último que está haciendo el planificador (qué lee), mientras piensa. */
  actividad: string | null;
  /** Con qué se manda el próximo mensaje si no se elige otra cosa; null = ningún agente configurado puede planificar. */
  agentId: string | null;
  modelo: string | null;
}

export const MAX_PLAN_MESSAGE = 20_000;

// El cierre va a principio de línea: dentro de un string JSON no hay saltos crudos, así que un ``` de una descripción no lo corta.
const BLOCK = /^```plan[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/gm;
const OPEN = /^```plan[ \t]*$/m;

/** Separa el bloque ```plan (el último) del texto. `error`: había un bloque pero no se entiende. */
export function splitPlan(respuesta: string): { texto: string; plan: Record<string, unknown> | null; error: string | null } {
  const match = [...respuesta.matchAll(BLOCK)].at(-1);
  if (match === undefined) {
    if (!OPEN.test(respuesta)) return { texto: respuesta.trim(), plan: null, error: null };
    return { texto: respuesta.slice(0, respuesta.search(OPEN)).trim(), plan: null, error: 'el bloque del plan llegó cortado' };
  }
  const texto = `${respuesta.slice(0, match.index)}${respuesta.slice(match.index + match[0].length)}`.trim();
  try {
    const parsed: unknown = JSON.parse(match[1]!);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { texto, plan: null, error: 'el bloque del plan no es un objeto JSON' };
    return { texto, plan: parsed as Record<string, unknown>, error: null };
  } catch (error) {
    return { texto, plan: null, error: `el bloque del plan no es JSON válido (${error instanceof Error ? error.message : String(error)})` };
  }
}

export interface PlannerComponent {
  id: string;
  nombre: string;
  cwd: string;
  tipo: string;
  verificacion: string | null;
}

/** El plan con la forma que ve y devuelve el planificador: componentes por nombre y sin los pipelines (no los decide él). */
export function toPlannerPlan(contenido: PlanContent, componentes: readonly PlannerComponent[]): Record<string, unknown> {
  const nombre = new Map(componentes.map((c) => [c.id, c.nombre]));
  return {
    objetivo: contenido.objetivo,
    alcance: contenido.alcance,
    supuestos: contenido.supuestos,
    fueraDeAlcance: contenido.fueraDeAlcance,
    riesgos: contenido.riesgos,
    fases: contenido.fases.map((fase) => ({
      clave: fase.clave,
      nombre: fase.nombre,
      objetivo: fase.objetivo,
      criterioSalida: fase.criterioSalida,
      esperarAprobacion: fase.cortar,
      tareas: fase.tareas.map((tarea) => ({
        clave: tarea.clave,
        titulo: tarea.titulo,
        descripcion: tarea.descripcion,
        criterios: tarea.criterios,
        componentes: tarea.componentIds.flatMap((id) => nombre.get(id) ?? []),
        aislar: tarea.aislar,
      })),
    })),
  };
}

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
/** Un modelo a veces entrega una lista donde va un texto: se vuelve una lista de Markdown. */
const prose = (value: unknown): unknown => (Array.isArray(value) ? value.map((x) => `- ${String(x)}`).join('\n') : value);

/**
 * Traduce el plan del planificador al contenido guardado: componentes por id y los pipelines que eligió la persona
 * (del plan y de cada tarea, por su clave), que el planificador no ve. Un componente que no es del plan se quita y se
 * avisa. El resultado todavía tiene que pasar por `cleanPlanContent`.
 */
export function fromPlannerPlan(raw: Record<string, unknown>, vigente: PlanContent, componentes: readonly PlannerComponent[]): { contenido: Record<string, unknown>; avisos: string[] } {
  const porNombre = new Map(componentes.map((c) => [c.nombre.trim().toLowerCase(), c.id]));
  const pasos = new Map(vigente.fases.flatMap((f) => f.tareas.map((x) => [x.clave, x.pasos] as const)));
  const ajenos = new Set<string>();
  // Una ruta absoluta mandaría a una tarea aislada a escribir en la carpeta del proyecto en vez de en su copia. Las más
  // largas primero: un componente puede estar dentro de otro. Con varios componentes se dice de cuál es.
  const carpetas = [...componentes].sort((a, b) => b.cwd.length - a.cwd.length);
  const relativa = (value: unknown): unknown => {
    const texto = prose(value);
    if (typeof texto !== 'string') return texto;
    return carpetas.reduce((acc, c) => acc.replaceAll(`${c.cwd.replace(/\/+$/, '')}/`, componentes.length === 1 ? '' : `[${c.nombre}] `), texto);
  };
  const fases = raw['fases'];
  const contenido = {
    objetivo: raw['objetivo'],
    alcance: prose(raw['alcance']),
    supuestos: raw['supuestos'],
    fueraDeAlcance: raw['fueraDeAlcance'],
    riesgos: raw['riesgos'],
    pasos: vigente.pasos,
    fases: !Array.isArray(fases)
      ? fases
      : fases.map((entry: unknown) => {
          const fase = record(entry);
          return {
            clave: fase['clave'],
            nombre: fase['nombre'],
            objetivo: prose(fase['objetivo']),
            criterioSalida: prose(fase['criterioSalida']),
            cortar: fase['esperarAprobacion'] === true,
            tareas: !Array.isArray(fase['tareas'])
              ? fase['tareas']
              : fase['tareas'].map((item: unknown) => {
                  const tarea = record(item);
                  const nombres = Array.isArray(tarea['componentes']) ? tarea['componentes'].map(String) : [];
                  const componentIds = nombres.flatMap((n) => {
                    const id = porNombre.get(n.trim().toLowerCase());
                    if (id === undefined) ajenos.add(n);
                    return id ?? [];
                  });
                  return {
                    clave: tarea['clave'],
                    titulo: tarea['titulo'],
                    descripcion: relativa(tarea['descripcion']),
                    criterios: relativa(tarea['criterios']),
                    componentIds,
                    aislar: tarea['aislar'] === true,
                    pasos: typeof tarea['clave'] === 'string' ? pasos.get(tarea['clave']) : undefined,
                  };
                }),
          };
        }),
  };
  return { contenido, avisos: ajenos.size === 0 ? [] : [`Nombró componentes que no son del plan (${[...ajenos].join(', ')}): esas tareas quedaron sin componente propio.`] };
}

/** Qué cambió entre dos versiones, en una línea. Lo que se quita va con su clave: es lo que conviene mirar. */
export function describePlanChange(antes: PlanContent, despues: PlanContent): string {
  const cambios = planTaskChanges(antes, despues);
  const quitadas = [...antes.fases.map((f) => f.clave).filter((k) => !despues.fases.some((f) => f.clave === k)), ...cambios.quitadas];
  const nuevas = cambios.nuevas.length;
  const editadas = cambios.modificadas.length;
  const partes = [
    nuevas === 0 ? null : `${nuevas} ${nuevas === 1 ? 'tarea nueva' : 'tareas nuevas'}`,
    editadas === 0 ? null : `${editadas} ${editadas === 1 ? 'modificada' : 'modificadas'}`,
    quitadas.length === 0 ? null : `quitó ${quitadas.join(', ')}`,
  ].filter((x) => x !== null);
  const total = `${despues.fases.length} ${despues.fases.length === 1 ? 'fase' : 'fases'}, ${countPlanTasks(despues)} ${countPlanTasks(despues) === 1 ? 'tarea' : 'tareas'}`;
  return `${partes.length === 0 ? 'Cambió los datos generales' : partes.join(' · ')} (${total})`;
}

const EJEMPLO = `\`\`\`plan
{"objetivo": "…", "alcance": "…", "supuestos": ["…"], "fueraDeAlcance": ["…"], "riesgos": ["…"],
 "fases": [{"clave": "F1", "nombre": "…", "objetivo": "…", "criterioSalida": "…", "esperarAprobacion": false,
  "tareas": [{"clave": "F1-T1", "titulo": "…", "descripcion": "…", "criterios": "- …", "componentes": ["…"], "aislar": false}]}]}
\`\`\``;

const COMO_EMPEZAR: Record<PlanOrigen, string> = {
  existente:
    'El plan es sobre algo que YA EXISTE. Antes de proponer, relevá: leé los puntos de partida y lo que haga falta alrededor (estructura, convenciones, dependencias, pruebas, documentación). El plan tiene que respetar cómo está hecho el proyecto y nombrar archivos y piezas reales. Contá en pocas líneas lo que encontraste y preguntá lo que no se deduzca del código.',
  nuevo:
    'El proyecto arranca SIN BASE PREVIA: no hay código que relevar. Empezá preguntando lo que define el plan (para quién es, qué tiene que resolver primero, tecnología, restricciones, qué no entra). La primera fase tiene que ser de fundaciones: estructura del repositorio, herramientas y cómo se verifica.',
};

/** Instrucciones fijas del planificador: van una vez por sesión. */
export function plannerRules(origen: PlanOrigen): string {
  return `Sos el planificador de Hephaestus. Conversás con una persona para armar juntos el plan de trabajo de un proyecto. No implementás nada: solo leés y planificás.

## Cómo trabajar

- ${COMO_EMPEZAR[origen]}
- Las preguntas van en el texto de tu respuesta: pocas y las que cambian el plan, con tu recomendación en cada una. No uses herramientas para preguntar, para entregar el plan ni para escribir archivos.
- No hace falta tener todo definido para proponer: si con lo que sabés alcanza para un borrador útil, entregalo y marcá en «supuestos» lo que asumiste.
- Respondé en el idioma de la persona, breve. No repitas el plan en prosa: la persona lo ve al lado.

## Cómo es un buen plan

- Fases en orden, cada una con un resultado comprobable («criterioSalida»). «esperarAprobacion» solo donde convenga que la persona mire antes de seguir.
- Cada tarea la ejecuta después un agente, de a una y en orden. Ese agente NO ve esta conversación: recibe la descripción de su tarea, el objetivo del plan y un resumen de las anteriores. La «descripcion» tiene que alcanzarle: qué hacer, dónde, qué respetar y qué no tocar. Las rutas van SIEMPRE relativas a la carpeta del componente (src/x.ts), nunca absolutas: la tarea puede correr en una copia.
- Una tarea = algo que un agente termina y se puede verificar en una sesión. «criterios»: cómo se comprueba que quedó bien, concreto.
- «componentes»: los nombres exactos de los del plan que toca; vacío = todos. «aislar»: false, salvo que la persona lo pida.
- Topes: ${PLAN_LIMITS.fases} fases, ${PLAN_LIMITS.tareasPorFase} tareas por fase, ${PLAN_LIMITS.tareasPorPlan} por plan; títulos de hasta ${PLAN_LIMITS.titulo} caracteres.

## Formato

Cuando el plan cambie, terminá tu respuesta con UN bloque como este, con el plan COMPLETO (lo que no esté se borra), en JSON válido:

${EJEMPLO}

- Conservá la «clave» de cada fase y tarea que ya exista, aunque la muevas o la edites. A lo nuevo no le pongas clave: se asigna sola.
- Si en este turno el plan no cambia (solo preguntás o respondés), no incluyas el bloque.`;
}

/** Cómo viene una tarea de un plan que se está cambiando. */
export interface PlanProgress {
  clave: string;
  titulo: string;
  estado: TaskEstado;
  /** Ya se ejecutó o está en marcha: no se toca. */
  fija: boolean;
  /** Qué hizo, o por qué falló. */
  detalle: string | null;
}

const DETALLE_TAREA = 700;
const DETALLE_TOTAL = 8_000;

function progressSection(tareas: readonly PlanProgress[]): string {
  let resto = DETALLE_TOTAL;
  // Si no entra todo se priorizan las últimas: son las que explican por qué hay que cambiar el plan.
  const lineas = [...tareas].reverse().map((x) => {
    const plano = (x.detalle ?? '').replace(/\s+/g, ' ').trim();
    const detalle = plano.slice(0, Math.min(DETALLE_TAREA, Math.max(0, resto)));
    resto -= detalle.length;
    return `- ${x.clave} «${x.titulo}»: ${x.estado}${x.fija ? ' (fija)' : ''}${detalle === '' ? '' : ` — ${detalle}${detalle.length < plano.length ? '…' : ''}`}`;
  });
  return `## Cómo viene la ejecución

Este plan ya se aprobó y tiene tareas en el tablero: ahora se lo está cambiando. Las marcadas «fija» ya se ejecutaron o están en marcha: incluilas en el bloque tal como están, sin editarlas, moverlas ni quitarlas (si lo hacés, se reponen). Si algo de lo hecho hay que corregirlo, agregá una tarea nueva. Las demás se pueden cambiar o quitar.

${lineas.reverse().join('\n')}`;
}

/** El mensaje que recibe el planificador en un turno. */
export function plannerPrompt(input: {
  origen: PlanOrigen;
  nombre: string;
  proyecto: string;
  componentes: readonly PlannerComponent[];
  /** Rutas absolutas. */
  referencias: readonly string[];
  adjuntos: readonly string[];
  /** Lo que escribió la persona y el planificador todavía no contestó (normalmente un mensaje). */
  mensajes: readonly string[];
  contenido: PlanContent;
  /** El plan cambió desde lo último que vio (o es la primera vez): se le manda entero. */
  mandarPlan: boolean;
  /** Las tareas que ya creó el plan, si se está cambiando uno aprobado; vacío en un borrador común. */
  ejecucion?: readonly PlanProgress[];
  /** Por qué no se aplicó su bloque anterior. */
  rechazo: string | null;
  /** Sesión nueva: reglas y contexto. `historial` = lo conversado antes en otra sesión. */
  inicio: { mapa: string | null; lecciones: string | null; memoria: string | null; historial: ReadonlyArray<Pick<PlanMessage, 'autor' | 'texto'>> } | null;
}): string {
  const out: string[] = [];
  if (input.inicio !== null) out.push(plannerRules(input.origen));
  const lista = (items: readonly string[]): string => items.map((x) => `- ${x}`).join('\n');
  out.push(
    [
      `## El plan «${input.nombre}» del proyecto «${input.proyecto}»`,
      input.componentes.length === 0
        ? 'Todavía no tiene componentes elegidos: las tareas van con «componentes» vacío.'
        : `Componentes:\n${lista(input.componentes.map((c) => `${c.nombre} (${c.tipo}): ${c.cwd}${c.verificacion === null || c.verificacion.trim() === '' ? '' : ` — se verifica con \`${c.verificacion}\``}`))}`,
      ...(input.referencias.length === 0 ? [] : [`Puntos de partida:\n${lista(input.referencias)}`]),
      ...(input.adjuntos.length === 0 ? [] : [`Archivos que adjuntó la persona (leelos):\n${lista(input.adjuntos)}`]),
    ].join('\n\n'),
  );
  if (input.inicio !== null) {
    const { mapa, lecciones, memoria, historial } = input.inicio;
    if (lecciones !== null && lecciones.trim() !== '') out.push(lecciones.trim());
    if (mapa !== null && mapa.trim() !== '') out.push(`## Mapa del código\n\n${mapa.trim()}`);
    if (memoria !== null && memoria.trim() !== '') out.push(`## Memoria de sesiones anteriores del proyecto\n\nEs contexto, no parte del pedido.\n\n${memoria.trim()}`);
    if (historial.length > 0) out.push(`## Lo conversado hasta ahora\n\n${historial.map((m) => `**${m.autor === 'persona' ? 'Persona' : 'Vos'}:** ${m.texto}`).join('\n\n')}`);
  }
  if (input.mandarPlan) out.push(`## El plan vigente\n\n${input.inicio === null ? 'La persona lo cambió desde tu última respuesta: este es el que vale.\n\n' : ''}\`\`\`json\n${JSON.stringify(toPlannerPlan(input.contenido, input.componentes))}\n\`\`\``);
  if (input.ejecucion !== undefined && input.ejecucion.length > 0) out.push(progressSection(input.ejecucion));
  if (input.rechazo !== null) out.push(`## Tu bloque anterior no se aplicó\n\n${input.rechazo}\n\nSi el cambio sigue valiendo, volvé a entregar el plan completo corregido.`);
  out.push(`## Mensaje de la persona\n\n${input.mensajes.join('\n\n')}`);
  if (input.inicio === null) out.push('(Si el plan cambia, terminá con el bloque ```plan completo, con las claves existentes; si no, sin bloque.)');
  return out.join('\n\n');
}
