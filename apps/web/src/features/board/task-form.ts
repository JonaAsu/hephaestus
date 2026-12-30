import { fromZoned, zoned } from '../../lib/dates';
import type { BoardCard, PipelineStep } from '@aisd/core';
import type { AgentStepInput, StepInput, TaskInput } from '../../api/client';
import { t } from '../../i18n';

/** Paso 2..n de un pipeline. (La sesión, el fork y el tope en USD se configuran solo en el primer paso.) */
export interface ExtraStep {
  /**
   * `verificacion` = corre el comando de verificación de los componentes (sin agente); `revision` = paso de agente
   * cuyo veredicto decide (si pide cambios, el trabajo vuelve al agente anterior); omitido = paso de agente común.
   */
  tipo?: 'agente' | 'verificacion' | 'revision';
  agentId: string;
  rol: string;
  modelo: string;
  esfuerzo: string;
  /** Modo de permisos; '' = manual (por defecto). */
  permisos: string;
}

export const isVerificationExtra = (step: ExtraStep): boolean => step.tipo === 'verificacion';

/** Un paso de verificación en el formulario: no tiene nada que elegir. */
export const VERIFICATION_EXTRA: ExtraStep = { tipo: 'verificacion', agentId: '', rol: '', modelo: '', esfuerzo: '', permisos: '' };

/** Tope de pasos de un pipeline (el servidor aplica el mismo). */
export const MAX_STEPS = 10;

export interface TaskFormValues {
  projectId: string;
  titulo: string;
  descripcion: string;
  /** Descripción convertida en prompt por el modelo local; '' = sin mejora. Si existe, es lo que recibe el agente. */
  promptMejorado: string;
  componentIds: string[];
  agentId: string;
  rol: string;
  modelo: string;
  esfuerzo: string;
  sessionRef: string;
  fork: boolean;
  budget: string;
  /** Modo de permisos del paso 1; '' = manual (por defecto). */
  permisos: string;
  /** Hora programada, como la escribe un <input type="datetime-local">; '' = sin programar. */
  programada: string;
  /** Pasos siguientes al primero; vacío = tarea de un solo paso. */
  extras: ExtraStep[];
  /** Revisar los cambios antes de darla por hecha (una tarea nueva lo toma del ajuste). */
  revisarCambios: boolean;
  /** Las sesiones nuevas reciben el mapa del código (una tarea nueva lo toma del ajuste). */
  usarMapa: boolean;
  /** Pedirle al agente los pasos siguientes aparte (una tarea nueva lo toma del ajuste). */
  pedirSugerencias: boolean;
  aislar: boolean;
  /** Criterios de aceptación: qué tiene que cumplirse para darla por terminada; '' = sin criterios. */
  criterios: string;
  /** Recurrente: cada cuántos días se repite, como lo escribe un <input type="number">; '' = no se repite. */
  repetir: string;
}

export const EMPTY_FORM: TaskFormValues = {
  projectId: '',
  titulo: '',
  descripcion: '',
  promptMejorado: '',
  componentIds: [],
  agentId: '',
  rol: '',
  modelo: '',
  esfuerzo: '',
  sessionRef: '',
  fork: false,
  budget: '',
  permisos: '',
  programada: '',
  extras: [],
  revisarCambios: false,
  usarMapa: false,
  pedirSugerencias: false,
  aislar: false,
  criterios: '',
  repetir: '',
};

export type FormField = 'projectId' | 'titulo' | 'agentId' | 'rol' | 'modelo' | 'budget' | 'programada' | 'repetir' | 'pasos';
export type FormErrors = Partial<Record<FormField, string>>;

const extraFromPipeline = (s: PipelineStep): ExtraStep =>
  s.tipo === 'verificacion' ? { ...VERIFICATION_EXTRA } : { ...(s.tipo === 'revision' ? { tipo: 'revision' as const } : {}), agentId: s.agentId, rol: s.rol, modelo: s.modelo, esfuerzo: s.esfuerzo ?? '', permisos: s.permisos ?? '' };

/**
 * Los pasos del formulario con la forma de un pipeline guardado (sin sesión, copia ni tope: eso es de cada tarea).
 * Vacío si todavía no hay un primer paso completo.
 */
export function pipelineFromValues(values: TaskFormValues): PipelineStep[] {
  if (!hasStep(values) || values.rol === '' || values.modelo.trim() === '') return [];
  const agentStep = (s: { tipo?: ExtraStep['tipo']; agentId: string; rol: string; modelo: string; esfuerzo: string; permisos: string }): PipelineStep => ({
    tipo: s.tipo === 'revision' ? 'revision' : 'agente',
    agentId: s.agentId,
    rol: s.rol,
    modelo: s.modelo.trim(),
    esfuerzo: s.esfuerzo === '' ? null : s.esfuerzo,
    permisos: s.permisos === '' ? null : (s.permisos as PipelineStep['permisos']),
  });
  return [agentStep({ ...values, tipo: 'agente' }), ...values.extras.map((s) => (isVerificationExtra(s) ? { tipo: 'verificacion' as const, agentId: 'verificacion', rol: 'verificacion', modelo: '-', esfuerzo: null, permisos: null } : agentStep(s)))];
}

/** Lo que cambia en el formulario al aplicar un pipeline (guardado o propuesto): el primer paso y los siguientes. */
export function valuesFromPipeline(pasos: readonly PipelineStep[]): Pick<TaskFormValues, 'agentId' | 'rol' | 'modelo' | 'esfuerzo' | 'permisos' | 'extras'> | null {
  const [first, ...rest] = pasos;
  if (first === undefined || first.tipo !== 'agente') return null;
  return { agentId: first.agentId, rol: first.rol, modelo: first.modelo, esfuerzo: first.esfuerzo ?? '', permisos: first.permisos ?? '', extras: rest.map(extraFromPipeline) };
}

/** Valores iniciales para editar una tarjeta existente. */
export function valuesFromCard(card: BoardCard): TaskFormValues {
  // Se edita el pipeline ORIGINAL: el primer paso es el que está primero, no el "actual" de la tarjeta. Los cambios
  // pedidos en revisiones no son parte de él (al guardar la edición se descartan, como al empezar de nuevo).
  const pipeline = (card.pasos ?? []).filter((s) => s.instrucciones == null);
  // El primer paso del formulario es siempre de agente (una verificación al principio no tendría qué comprobar).
  const first = pipeline[0] ?? card.paso;
  return {
    projectId: card.proyecto.id,
    titulo: card.titulo,
    descripcion: card.descripcion,
    promptMejorado: card.promptMejorado ?? '',
    componentIds: card.componentIds,
    agentId: first?.agentId ?? '',
    rol: first?.rol ?? '',
    modelo: first?.modelo ?? '',
    esfuerzo: first?.esfuerzo ?? '',
    sessionRef: first?.sessionRef ?? '',
    fork: first?.fork ?? false,
    budget: first?.budgetUsd === null || first?.budgetUsd === undefined ? '' : String(first.budgetUsd),
    permisos: first?.permisos ?? '',
    programada: card.programadaAt == null ? '' : toLocalInput(card.programadaAt),
    revisarCambios: card.revisarCambios,
    usarMapa: card.usarMapa,
    pedirSugerencias: card.pedirSugerencias,
    aislar: card.aislar,
    criterios: card.criterios ?? '',
    repetir: card.repetirCadaDias == null ? '' : String(card.repetirCadaDias),
    extras: pipeline.slice(1).map((s) => (s.tipo === 'verificacion' ? { ...VERIFICATION_EXTRA } : { ...(s.tipo === 'revision' ? { tipo: 'revision' as const } : {}), agentId: s.agentId, rol: s.rol, modelo: s.modelo, esfuerzo: s.esfuerzo ?? '', permisos: s.permisos ?? '' })),
  };
}

/** epoch-ms → valor de un <input type="datetime-local">, en la zona horaria de Preferencias. */
export function toLocalInput(ms: number): string {
  const p = zoned(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${p.year}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/** Valor de un <input type="datetime-local"> → epoch-ms, en esa misma zona; null si está vacío o es inválido. */
export function fromLocalInput(value: string): number | null {
  if (value.trim() === '') return null;
  const ms = fromZoned(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Días entre repeticiones según el formulario; null = no se repite (vacío) o el valor no es válido. */
export function repeatDays(values: Pick<TaskFormValues, 'repetir'>): number | null {
  const raw = values.repetir.trim();
  if (raw === '') return null;
  const days = Number(raw);
  return Number.isInteger(days) && days >= 1 && days <= 365 ? days : null;
}

/** ¿El formulario define un paso (agente)? Una tarea puede guardarse sin él, pero no encolarse. */
export const hasStep = (values: TaskFormValues): boolean => values.agentId !== '';

export function validateTaskForm(values: TaskFormValues, options: { requireStep: boolean }): FormErrors {
  const errors: FormErrors = {};
  if (values.projectId === '') errors.projectId = t('Elegí un proyecto.');
  if (values.titulo.trim() === '') errors.titulo = t('Escribí un título.');

  if (options.requireStep || hasStep(values)) {
    if (values.agentId === '') errors.agentId = t('Elegí un agente para poder encolarla.');
    if (values.agentId !== '' && values.rol === '') errors.rol = t('Elegí el rol del paso.');
    if (values.agentId !== '' && values.modelo.trim() === '') errors.modelo = t('Indicá el modelo.');
  }

  if (values.budget.trim() !== '') {
    const budget = Number(values.budget);
    if (!Number.isFinite(budget) || budget <= 0) errors.budget = t('Debe ser un número mayor que 0.');
  }

  if (values.programada !== '' && fromLocalInput(values.programada) === null) errors.programada = t('Fecha y hora inválidas.');
  if (values.repetir.trim() !== '' && repeatDays(values) === null) errors.repetir = t('Entre 1 y 365 días.');

  if (values.extras.length > 0) {
    const incomplete = values.extras.findIndex((s) => !isVerificationExtra(s) && (s.agentId === '' || s.rol === '' || s.modelo.trim() === ''));
    if (!hasStep(values)) errors.pasos = t('Definí primero el agente del paso 1.');
    else if (incomplete >= 0) errors.pasos = t('Paso {n}: elegí el agente, la plantilla y el modelo.', { n: incomplete + 2 });
    else if (values.extras.length + 1 > MAX_STEPS) errors.pasos = t('Un pipeline admite como máximo {max} pasos.', { max: MAX_STEPS });
  }
  return errors;
}

export function buildStep(values: TaskFormValues): AgentStepInput | undefined {
  if (!hasStep(values)) return undefined;
  return {
    agentId: values.agentId,
    rol: values.rol,
    modelo: values.modelo.trim(),
    ...(values.esfuerzo === '' ? {} : { esfuerzo: values.esfuerzo }),
    ...(values.sessionRef === '' ? {} : { sessionRef: values.sessionRef }),
    ...(values.fork ? { fork: true } : {}),
    ...(values.budget.trim() === '' ? {} : { budgetUsd: Number(values.budget) }),
    ...(values.permisos === '' ? {} : { permisos: values.permisos as AgentStepInput['permisos'] }),
  };
}

/** Todos los pasos del formulario en orden (el primero con su sesión/fork/tope; los demás, solo agente, rol, modelo y esfuerzo). */
export function buildSteps(values: TaskFormValues): StepInput[] {
  const first = buildStep(values);
  if (first === undefined) return [];
  return [
    first,
    ...values.extras.map((s): StepInput =>
      isVerificationExtra(s)
        ? { tipo: 'verificacion' }
        : {
            ...(s.tipo === 'revision' ? { tipo: 'revision' as const } : {}),
            agentId: s.agentId,
            rol: s.rol,
            modelo: s.modelo.trim(),
            ...(s.esfuerzo === '' ? {} : { esfuerzo: s.esfuerzo }),
            ...(s.permisos === '' ? {} : { permisos: s.permisos as AgentStepInput['permisos'] }),
          },
    ),
  ];
}

/** Lo que se manda al servidor para los pasos: `paso` si hay uno solo (formato de siempre), `pasos` si es un pipeline. */
export function stepsPayload(values: TaskFormValues): { paso: StepInput } | { pasos: StepInput[] } | Record<string, never> {
  const steps = buildSteps(values);
  if (steps.length === 0) return {};
  return steps.length === 1 ? { paso: steps[0]! } : { pasos: steps };
}

export function buildTaskInput(values: TaskFormValues): TaskInput {
  return {
    projectId: values.projectId,
    titulo: values.titulo.trim(),
    descripcion: values.descripcion,
    ...(values.componentIds.length === 0 ? {} : { componentIds: values.componentIds }),
    ...(values.promptMejorado.trim() === '' ? {} : { promptMejorado: values.promptMejorado.trim() }),
    ...(fromLocalInput(values.programada) === null ? {} : { programadaAt: fromLocalInput(values.programada)! }),
    revisarCambios: values.revisarCambios,
    usarMapa: values.usarMapa,
    pedirSugerencias: values.pedirSugerencias,
    aislar: values.aislar,
    ...(values.criterios.trim() === '' ? {} : { criterios: values.criterios.trim() }),
    ...(repeatDays(values) === null ? {} : { repetirCadaDias: repeatDays(values)! }),
    ...stepsPayload(values),
  };
}

/** A qué estado se lleva la tarea al guardarla. */
export type SaveTarget = 'backlog' | 'lista' | 'encolada';

/** Pasos de estado a recorrer desde `backlog` para llegar al destino pedido. */
export function transitionsFor(target: SaveTarget): Array<'lista' | 'encolada'> {
  if (target === 'backlog') return [];
  return target === 'lista' ? ['lista'] : ['lista', 'encolada'];
}
