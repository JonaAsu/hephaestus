import { describe, expect, it } from 'vitest';
import type { BoardCard } from '@aisd/core';
import { buildStep, buildSteps, buildTaskInput, EMPTY_FORM, VERIFICATION_EXTRA, pipelineFromValues, repeatDays, valuesFromPipeline, fromLocalInput, MAX_STEPS, stepsPayload, toLocalInput, transitionsFor, validateTaskForm, valuesFromCard, type TaskFormValues } from './task-form';

const valid: TaskFormValues = {
  ...EMPTY_FORM,
  projectId: 'p1',
  titulo: ' Mi tarea ',
  descripcion: 'detalle',
  agentId: 'claude',
  rol: 'implementar',
  modelo: ' sonnet ',
};

describe('validateTaskForm', () => {
  it('un formulario completo no tiene errores', () => {
    expect(validateTaskForm(valid, { requireStep: true })).toEqual({});
  });

  it('exige proyecto y título siempre', () => {
    expect(validateTaskForm(EMPTY_FORM, { requireStep: false })).toEqual({ projectId: 'Elegí un proyecto.', titulo: 'Escribí un título.' });
    expect(validateTaskForm({ ...valid, titulo: '   ' }, { requireStep: false }).titulo).toBeDefined();
  });

  it('sin agente se puede guardar en backlog pero no para encolar', () => {
    const sinAgente = { ...valid, agentId: '', rol: '', modelo: '' };
    expect(validateTaskForm(sinAgente, { requireStep: false })).toEqual({});
    expect(validateTaskForm(sinAgente, { requireStep: true }).agentId).toMatch(/encolarla/);
  });

  it('si hay agente, rol y modelo pasan a ser obligatorios aunque no se vaya a encolar', () => {
    const errors = validateTaskForm({ ...valid, rol: '', modelo: '  ' }, { requireStep: false });
    expect(errors).toEqual({ rol: 'Elegí el rol del paso.', modelo: 'Indicá el modelo.' });
  });

  it.each(['abc', '0', '-1', 'NaN', 'Infinity'])('rechaza el presupuesto "%s"', (budget) => {
    expect(validateTaskForm({ ...valid, budget }, { requireStep: true }).budget).toBeDefined();
  });

  it.each(['', '  ', '0.5', '2'])('acepta el presupuesto "%s"', (budget) => {
    expect(validateTaskForm({ ...valid, budget }, { requireStep: true }).budget).toBeUndefined();
  });
});

describe('buildTaskInput / buildStep', () => {
  it('recorta título y modelo y omite los opcionales vacíos', () => {
    expect(buildTaskInput(valid)).toEqual({
      projectId: 'p1',
      titulo: 'Mi tarea',
      descripcion: 'detalle',
      revisarCambios: false,
      usarMapa: false,
      pedirSugerencias: false,
      aislar: false,
      paso: { agentId: 'claude', rol: 'implementar', modelo: 'sonnet' },
    });
  });

  it('incluye esfuerzo, sesión, presupuesto y componentes cuando están', () => {
    const input = buildTaskInput({ ...valid, esfuerzo: 'high', sessionRef: 's-1', budget: '0.75', componentIds: ['c1', 'c2'] });
    expect(input).toMatchObject({
      componentIds: ['c1', 'c2'],
      paso: { agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', sessionRef: 's-1', budgetUsd: 0.75 },
    });
  });

  it('sin agente no manda paso', () => {
    expect(buildStep({ ...valid, agentId: '' })).toBeUndefined();
    expect(buildTaskInput({ ...valid, agentId: '' })).not.toHaveProperty('paso');
  });
});

describe('fork', () => {
  it('por defecto NO se manda; si se tilda, viaja en el paso', () => {
    expect(buildStep(valid)).not.toHaveProperty('fork');
    expect(buildStep({ ...valid, sessionRef: 's', fork: true })).toMatchObject({ sessionRef: 's', fork: true });
  });

  it('se conserva al editar una tarjeta y vuelve a viajar al guardar', () => {
    const card = {
      titulo: 'T', descripcion: '', componentIds: [], proyecto: { id: 'p', nombre: 'x' },
      paso: { id: 's', agentId: 'claude', rol: 'implementar', modelo: 'm', esfuerzo: null, sessionRef: 'sess', budgetUsd: null, fork: true },
    } as unknown as BoardCard;
    expect(valuesFromCard(card).fork).toBe(true);
    expect(buildStep(valuesFromCard(card))).toMatchObject({ fork: true });
  });
});

describe('valuesFromCard', () => {
  const card = {
    titulo: 'T',
    descripcion: 'D',
    componentIds: ['c1'],
    proyecto: { id: 'p9', nombre: 'x' },
    paso: { id: 's', agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: 'low', sessionRef: 'sess', budgetUsd: 1.5, fork: false },
  } as unknown as BoardCard;

  it('lleva todos los campos de la tarjeta al formulario', () => {
    expect(valuesFromCard(card)).toEqual({
      projectId: 'p9',
      titulo: 'T',
      descripcion: 'D',
      promptMejorado: '',
      componentIds: ['c1'],
      agentId: 'codex',
      rol: 'revisar',
      modelo: 'gpt',
      esfuerzo: 'low',
      sessionRef: 'sess',
      fork: false,
      budget: '1.5',
      permisos: '',
      programada: '',
      extras: [],
      criterios: '',
      repetir: '',
    });
  });

  it('una tarjeta sin paso da campos de agente vacíos', () => {
    expect(valuesFromCard({ ...card, paso: null } as BoardCard)).toMatchObject({ agentId: '', rol: '', modelo: '', esfuerzo: '', sessionRef: '', budget: '' });
  });

  it('es inverso de buildTaskInput para una tarea completa', () => {
    const roundTrip = buildTaskInput(valuesFromCard(card));
    expect(roundTrip).toEqual({
      projectId: 'p9',
      titulo: 'T',
      descripcion: 'D',
      componentIds: ['c1'],
      paso: { agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: 'low', sessionRef: 'sess', budgetUsd: 1.5 },
    });
  });
});

describe('transitionsFor', () => {
  it('lleva la tarea nueva (en backlog) hasta el destino pedido, pasando por Lista', () => {
    expect(transitionsFor('backlog')).toEqual([]);
    expect(transitionsFor('lista')).toEqual(['lista']);
    expect(transitionsFor('encolada')).toEqual(['lista', 'encolada']);
  });
});

describe('pipeline (pasos 2..n)', () => {
  const extra = { agentId: 'codex', rol: 'revisar', modelo: ' gpt-6-luna ', esfuerzo: '', permisos: '' };
  const withExtras = (extras: TaskFormValues['extras']): TaskFormValues => ({ ...valid, extras });

  it('sin pasos extra se manda "paso" como siempre; con extras, "pasos" en orden', () => {
    expect(stepsPayload(valid)).toEqual({ paso: { agentId: 'claude', rol: 'implementar', modelo: 'sonnet' } });
    expect(buildTaskInput(valid)).toHaveProperty('paso');
    expect(buildTaskInput(valid)).not.toHaveProperty('pasos');

    const input = buildTaskInput(withExtras([extra, { ...extra, agentId: 'qwen', rol: 'tests', esfuerzo: 'high' }]));
    expect(input).not.toHaveProperty('paso');
    expect(input.pasos).toEqual([
      { agentId: 'claude', rol: 'implementar', modelo: 'sonnet' },
      { agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna' },
      { agentId: 'qwen', rol: 'tests', modelo: 'gpt-6-luna', esfuerzo: 'high' },
    ]);
  });

  it('el primer paso conserva sesión, fork y tope; los siguientes no los llevan', () => {
    const steps = buildSteps({ ...withExtras([extra]), sessionRef: 's1', fork: true, budget: '2', esfuerzo: 'high' });
    expect(steps[0]).toEqual({ agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', sessionRef: 's1', fork: true, budgetUsd: 2 });
    expect(steps[1]).not.toHaveProperty('sessionRef');
    expect(steps[1]).not.toHaveProperty('budgetUsd');
  });

  it('sin agente en el primer paso no hay pipeline aunque haya extras', () => {
    expect(buildSteps({ ...withExtras([extra]), agentId: '' })).toEqual([]);
    expect(stepsPayload({ ...withExtras([extra]), agentId: '' })).toEqual({});
  });

  it('valida que cada paso extra tenga agente, rol y modelo, diciendo cuál falla', () => {
    expect(validateTaskForm(withExtras([extra]), { requireStep: true })).toEqual({});
    expect(validateTaskForm(withExtras([extra, { ...extra, rol: '' }]), { requireStep: true }).pasos).toBe('Paso 3: elegí el agente, la plantilla y el modelo.');
    expect(validateTaskForm(withExtras([{ ...extra, modelo: '  ' }]), { requireStep: false }).pasos).toBe('Paso 2: elegí el agente, la plantilla y el modelo.');
    expect(validateTaskForm({ ...withExtras([extra]), agentId: '', rol: '', modelo: '' }, { requireStep: false }).pasos).toBe('Definí primero el agente del paso 1.');
  });

  it(`rechaza más de ${MAX_STEPS} pasos en total`, () => {
    expect(validateTaskForm(withExtras(Array.from({ length: MAX_STEPS - 1 }, () => extra)), { requireStep: true })).toEqual({});
    expect(validateTaskForm(withExtras(Array.from({ length: MAX_STEPS }, () => extra)), { requireStep: true }).pasos).toMatch(/máximo/);
  });

  it('al editar una tarjeta con pipeline, el primer paso es el ORIGINAL y el resto son los extras', () => {
    const base = { id: 's', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false };
    const card = {
      titulo: 'T', descripcion: '', componentIds: [], proyecto: { id: 'p', nombre: 'x' },
      // El paso "actual" ya es el 2, pero editar parte del pipeline completo.
      paso: { ...base, agentId: 'codex', rol: 'revisar', modelo: 'gpt' },
      pasos: [
        { ...base, id: 's1', orden: 1, agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', estado: 'ok' },
        { ...base, id: 's2', orden: 2, agentId: 'codex', rol: 'revisar', modelo: 'gpt', estado: 'pendiente' },
        { ...base, id: 's3', orden: 3, agentId: 'qwen', rol: 'tests', modelo: 'q', esfuerzo: 'low', estado: 'pendiente' },
      ],
    } as unknown as BoardCard;
    const values = valuesFromCard(card);
    expect(values).toMatchObject({ agentId: 'claude', rol: 'implementar', esfuerzo: 'high' });
    expect(values.extras).toEqual([
      { agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: '', permisos: '' },
      { agentId: 'qwen', rol: 'tests', modelo: 'q', esfuerzo: 'low', permisos: '' },
    ]);
    expect(buildSteps(values).map((s) => ('agentId' in s ? s.agentId : s.tipo))).toEqual(['claude', 'codex', 'qwen']); // ida y vuelta
  });
});

describe('pasos de verificación', () => {
  const conVerificacion: TaskFormValues = { ...valid, extras: [{ ...VERIFICATION_EXTRA }, { agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: '', permisos: '' }] };

  it('viaja como { tipo: "verificacion" }, sin agente ni modelo, y no cuenta como paso incompleto', () => {
    expect(validateTaskForm(conVerificacion, { requireStep: true })).toEqual({});
    expect(buildSteps(conVerificacion)).toEqual([{ agentId: 'claude', rol: 'implementar', modelo: 'sonnet' }, { tipo: 'verificacion' }, { agentId: 'codex', rol: 'revisar', modelo: 'gpt' }]);
  });

  it('un paso de revisión con veredicto viaja con su tipo; uno común no lleva tipo', () => {
    const values: TaskFormValues = { ...valid, extras: [{ tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: '', permisos: 'planificar' }, { tipo: 'agente', agentId: 'codex', rol: 'tests', modelo: 'gpt', esfuerzo: '', permisos: '' }] };
    expect(buildSteps(values).slice(1)).toEqual([{ tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt', permisos: 'planificar' }, { agentId: 'codex', rol: 'tests', modelo: 'gpt' }]);
  });

  it('al editar una tarjeta, el paso de verificación vuelve al formulario como tal', () => {
    const base = { esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, instrucciones: null, estado: 'pendiente' };
    const card = {
      titulo: 'T', descripcion: '', componentIds: [], proyecto: { id: 'p', nombre: 'x' },
      pasos: [
        { ...base, id: 's1', orden: 1, tipo: 'agente', agentId: 'claude', rol: 'implementar', modelo: 'sonnet' },
        { ...base, id: 's2', orden: 2, tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-' },
      ],
    } as unknown as BoardCard;
    const values = valuesFromCard(card);
    expect(values.extras).toEqual([VERIFICATION_EXTRA]);
    expect(buildSteps(values)[1]).toEqual({ tipo: 'verificacion' });
  });
});

describe('tareas recurrentes', () => {
  it('«repetir» viaja como días enteros; vacío no viaja y un valor fuera de rango es un error del formulario', () => {
    expect(buildTaskInput({ ...valid, repetir: ' 7 ' })).toMatchObject({ repetirCadaDias: 7 });
    expect(buildTaskInput({ ...valid, repetir: '' })).not.toHaveProperty('repetirCadaDias');
    expect(repeatDays({ repetir: '1.5' })).toBeNull();
    expect(validateTaskForm({ ...valid, repetir: '0' }, { requireStep: true }).repetir).toMatch(/1 y 365/);
    expect(validateTaskForm({ ...valid, repetir: '366' }, { requireStep: true }).repetir).toMatch(/1 y 365/);
    expect(validateTaskForm({ ...valid, repetir: '30' }, { requireStep: true })).toEqual({});
  });
});

describe('pipelines guardados', () => {
  const values: TaskFormValues = {
    ...valid,
    esfuerzo: 'high',
    permisos: 'edicion',
    sessionRef: 's-1',
    budget: '2',
    extras: [{ ...VERIFICATION_EXTRA }, { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: '', permisos: 'planificar' }],
  };

  it('del formulario al pipeline: qué pasos, sin sesión ni tope (eso es de cada tarea)', () => {
    expect(pipelineFromValues(values)).toEqual([
      { tipo: 'agente', agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', permisos: 'edicion' },
      { tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-', esfuerzo: null, permisos: null },
      { tipo: 'revision', agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: null, permisos: 'planificar' },
    ]);
    expect(pipelineFromValues({ ...values, agentId: '' })).toEqual([]);
    expect(pipelineFromValues({ ...values, modelo: ' ' })).toEqual([]);
  });

  it('del pipeline al formulario, ida y vuelta; uno que no empieza con un agente no se aplica', () => {
    const pasos = pipelineFromValues(values);
    const patch = valuesFromPipeline(pasos)!;
    expect(patch).toMatchObject({ agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', permisos: 'edicion' });
    expect(pipelineFromValues({ ...EMPTY_FORM, ...patch })).toEqual(pasos);
    expect(valuesFromPipeline([])).toBeNull();
    expect(valuesFromPipeline([pasos[1]!])).toBeNull();
  });
});

describe('permisos y programación', () => {
  it('el modo de permisos viaja en el paso (y los extras llevan el suyo); vacío no viaja', () => {
    const values: TaskFormValues = {
      ...EMPTY_FORM,
      projectId: 'p',
      titulo: 'T',
      agentId: 'claude',
      rol: 'implementar',
      modelo: 'sonnet',
      permisos: 'automatico',
      extras: [{ agentId: 'codex', rol: 'revisar', modelo: 'gpt', esfuerzo: '', permisos: 'planificar' }],
    };
    const input = buildTaskInput(values);
    expect(input.pasos).toMatchObject([{ permisos: 'automatico' }, { permisos: 'planificar' }]);
    expect(buildTaskInput({ ...values, permisos: '', extras: [] }).paso).not.toHaveProperty('permisos');
  });

  it('toLocalInput/fromLocalInput van y vuelven en hora local; vacío o basura dan null', () => {
    const ms = new Date(2026, 10, 15, 22, 30).getTime();
    expect(toLocalInput(ms)).toBe('2026-11-15T22:30');
    expect(fromLocalInput('2026-11-15T22:30')).toBe(ms);
    expect(fromLocalInput('')).toBeNull();
    expect(fromLocalInput('no-es-fecha')).toBeNull();
  });

  it('programada viaja como programadaAt solo si está puesta, y una inválida es error de formulario', () => {
    const base: TaskFormValues = { ...EMPTY_FORM, projectId: 'p', titulo: 'T' };
    expect(buildTaskInput(base)).not.toHaveProperty('programadaAt');
    expect(buildTaskInput({ ...base, programada: '2026-11-15T22:30' }).programadaAt).toBe(new Date(2026, 10, 15, 22, 30).getTime());
    expect(validateTaskForm({ ...base, programada: 'zz' }, { requireStep: false }).programada).toBeDefined();
    expect(validateTaskForm({ ...base, programada: '2026-11-15T22:30' }, { requireStep: false }).programada).toBeUndefined();
  });
});
