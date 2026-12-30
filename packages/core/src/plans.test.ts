import { describe, expect, it } from 'vitest';
import { EMPTY_PLAN, PLAN_LIMITS, PlanValidationError, cleanPlanContent, countPlanTasks, describeSteps, planKeys, planTaskContext, renderPlanMarkdown, type PlanContent } from './plans';

const tarea = (titulo: string, extra: Record<string, unknown> = {}) => ({ titulo, descripcion: `hacé ${titulo}`, ...extra });
const opts = { componentIds: ['c-horno', 'c-despensa'] };

describe('cleanPlanContent', () => {
  it('asigna claves a lo nuevo y conserva las existentes aunque se muevan', () => {
    const primera = cleanPlanContent({ objetivo: ' Pan casero ', fases: [{ nombre: 'Masa', tareas: [tarea('amasar'), tarea('leudar')] }, { nombre: 'Horno', tareas: [tarea('hornear')] }] }, opts);
    expect(planKeys(primera)).toEqual(['F1', 'F1-T1', 'F1-T2', 'F2', 'F2-T1']);
    expect(primera.objetivo).toBe('Pan casero');

    // «leudar» pasa a la fase 2 y se agrega una tarea nueva a la fase 1: las claves viejas no cambian.
    const [masa, horno] = primera.fases;
    const segunda = cleanPlanContent({ ...primera, fases: [{ ...masa!, tareas: [masa!.tareas[0]!, tarea('sovar')] }, { ...horno!, tareas: [masa!.tareas[1]!, ...horno!.tareas] }] }, { ...opts, previas: planKeys(primera) });
    expect(segunda.fases.map((f) => f.tareas.map((t) => `${t.clave}:${t.titulo}`))).toEqual([['F1-T1:amasar', 'F1-T3:sovar'], ['F1-T2:leudar', 'F2-T1:hornear']]);
  });

  it('no reutiliza la clave de algo borrado y resuelve claves repetidas', () => {
    const conBorrada = cleanPlanContent({ fases: [{ clave: 'F1', nombre: 'Masa', tareas: [tarea('amasar', { clave: 'F1-T1' })] }] }, { ...opts, previas: ['F1', 'F1-T1', 'F1-T2', 'F2'] });
    const otra = cleanPlanContent({ fases: [...conBorrada.fases, { nombre: 'Nueva', tareas: [tarea('x')] }] }, { ...opts, previas: ['F1', 'F1-T1', 'F1-T2', 'F2'] });
    expect(otra.fases[1]!.clave).toBe('F3');
    const repetidas = cleanPlanContent({ fases: [{ clave: 'F1', nombre: 'A', tareas: [tarea('a', { clave: 'F1-T1' }), tarea('b', { clave: 'F1-T1' })] }, { clave: 'F1', nombre: 'B' }] }, opts);
    expect(planKeys(repetidas)).toEqual(['F1', 'F1-T1', 'F1-T2', 'F2']);
  });

  it('rechaza lo que no cumple: sin nombre, sin título, componentes ajenos y topes', () => {
    expect(() => cleanPlanContent('x', opts)).toThrow(PlanValidationError);
    expect(() => cleanPlanContent({ fases: [{ nombre: '' }] }, opts)).toThrow(/falta el nombre/);
    expect(() => cleanPlanContent({ fases: [{ nombre: 'A', tareas: [{ titulo: '  ' }] }] }, opts)).toThrow(/falta el título/);
    expect(() => cleanPlanContent({ fases: [{ nombre: 'A', tareas: [tarea('a', { componentIds: ['c-otro'] })] }] }, opts)).toThrow(/no es parte del plan/);
    expect(() => cleanPlanContent({ fases: Array.from({ length: PLAN_LIMITS.fases + 1 }, (_, i) => ({ nombre: `F${i}` })) }, opts)).toThrow(/hasta 12 fases/);
    expect(() => cleanPlanContent({ fases: [{ nombre: 'A', tareas: Array.from({ length: PLAN_LIMITS.tareasPorFase + 1 }, (_, i) => tarea(`t${i}`)) }] }, opts)).toThrow(/25 tareas por fase/);
    const muchas = Array.from({ length: 7 }, (_, f) => ({ nombre: `F${f}`, tareas: Array.from({ length: 22 }, (_, i) => tarea(`t${i}`)) }));
    expect(() => cleanPlanContent({ fases: muchas }, opts)).toThrow(/hasta 150 tareas/);
    expect(() => cleanPlanContent({ objetivo: 'x'.repeat(PLAN_LIMITS.texto + 1) }, opts)).toThrow(/supera/);
    expect(() => cleanPlanContent({ supuestos: 'no es lista' }, opts)).toThrow(/lista/);
  });

  it('normaliza listas y marcas', () => {
    const plan = cleanPlanContent({ supuestos: [' a ', '', 'b'], fases: [{ nombre: 'A', cortar: 'sí', tareas: [tarea('a', { aislar: true, componentIds: ['c-horno', 'c-horno'] })] }] }, opts);
    expect(plan.supuestos).toEqual(['a', 'b']);
    expect(plan.fases[0]!.cortar).toBe(false);
    expect(plan.fases[0]!.tareas[0]).toMatchObject({ aislar: true, componentIds: ['c-horno'], criterios: '' });
    expect(countPlanTasks(plan)).toBe(1);
    expect(cleanPlanContent(EMPTY_PLAN, opts)).toEqual(EMPTY_PLAN);
  });
});

describe('pipelines del plan', () => {
  const paso = { agentId: 'claude', modelo: 'sonnet' };
  it('normaliza el del plan y el de cada tarea; vacío o ausente es «sin definir» y uno inválido dice dónde', () => {
    const plan = cleanPlanContent({ pasos: [paso, { tipo: 'verificacion' }], fases: [{ nombre: 'A', tareas: [tarea('a', { pasos: [{ ...paso, rol: 'revisar' }] }), tarea('b', { pasos: [] }), tarea('c', { pasos: null })] }] }, opts);
    expect(describeSteps(plan.pasos!)).toBe('claude (sonnet) → verificación');
    expect(plan.fases[0]!.tareas.map((x) => 'pasos' in x)).toEqual([true, false, false]);
    expect(describeSteps(plan.fases[0]!.tareas[0]!.pasos!)).toBe('claude (sonnet, revisar)');
    expect(() => cleanPlanContent({ pasos: [{ tipo: 'verificacion' }] }, opts)).toThrow(/Pipeline del plan: El primer paso/);
    expect(() => cleanPlanContent({ fases: [{ nombre: 'A', tareas: [tarea('a', { pasos: [{ agentId: 'claude', modelo: '--mal' }] })] }] }, opts)).toThrow(/Fase 1, tarea 1, pipeline: Paso 1/);
  });
});

describe('renderPlanMarkdown', () => {
  const contenido: PlanContent = cleanPlanContent(
    {
      objetivo: 'Pan casero',
      supuestos: ['hay horno'],
      fases: [{ nombre: 'Masa', criterioSalida: 'leuda', cortar: true, tareas: [tarea('amasar', { criterios: '- sin grumos', componentIds: ['c-horno'], aislar: true })] }, { nombre: 'Vacía' }],
    },
    opts,
  );
  const md = renderPlanMarkdown({
    nombre: 'Panadería',
    proyecto: 'panaderia',
    origen: 'existente',
    estado: 'borrador',
    version: 3,
    componentes: [{ id: 'c-horno', nombre: 'horno', cwd: '/proyectos/horno' }],
    referencias: [{ componentId: 'c-horno', ruta: 'src/masa', tipo: 'carpeta' }, { componentId: 'c-horno', ruta: '', tipo: 'carpeta' }],
    adjuntos: ['/datos/planes/adjuntos/p1/receta.pdf'],
    contenido,
  });

  it('escribe encabezado, contexto, fases y tareas con sus claves', () => {
    expect(md).toContain('# Plan: Panadería');
    expect(md).toContain('- Origen: Sobre un proyecto existente');
    expect(md).toContain('- Estado: borrador · versión 3');
    expect(md).toContain('## Puntos de partida\n\n- horno: `src/masa/`\n- horno: `(carpeta entera)`');
    expect(md).toContain('## Adjuntos\n\n- `/datos/planes/adjuntos/p1/receta.pdf`');
    expect(md).toContain('## F1 · Masa');
    expect(md).toContain('**Criterio de salida:** leuda');
    expect(md).toContain('_Al terminar esta fase se espera la aprobación antes de seguir._');
    expect(md).toContain('### F1-T1 · amasar\n\n_Componentes: horno · Aislada en copia de trabajo_\n\nhacé amasar\n\n**Criterios de aceptación:**\n\n- sin grumos');
    expect(md).toContain('## F2 · Vacía\n\n_Sin tareas todavía._');
  });

  it('un texto no puede romper los encabezados del documento', () => {
    const raro = renderPlanMarkdown({ nombre: 'x', proyecto: 'p', origen: 'nuevo', estado: 'borrador', version: 1, componentes: [], referencias: [], adjuntos: [], contenido: { ...EMPTY_PLAN, objetivo: '# Inyectado\n## otro' } });
    expect(raro).toContain('\\# Inyectado\n\\## otro');
    expect(raro).toContain('- Origen: Proyecto sin base previa');
  });
});

describe('planTaskContext', () => {
  it('acota los resúmenes y, si no entran todos, conserva los más recientes', () => {
    const contenido = cleanPlanContent({ fases: [{ nombre: 'A', tareas: Array.from({ length: 25 }, (_, i) => tarea(`t${i + 1}`)) }] }, opts);
    const previas = Array.from({ length: 20 }, (_, i) => ({ clave: `F1-T${i + 1}`, titulo: `t${i + 1}`, resumen: `r${i + 1} ${'x'.repeat(2_000)}` }));
    const texto = planTaskContext({ nombre: 'P', contenido, clave: 'F1-T21', referencias: [], previas, documento: null });
    expect(texto.length).toBeLessThan(8_500);
    expect(texto).toMatch(/- F1-T20 «t20»: r20 x+…/);
    expect(texto).toMatch(/- F1-T1 «t1»\n/);
    expect(texto.indexOf('F1-T1 «')).toBeLessThan(texto.indexOf('F1-T20 «'));
    expect(texto).not.toContain('El plan completo está en');
    const primera = planTaskContext({ nombre: 'P', contenido, clave: 'F1-T1', referencias: [], previas: [], documento: null });
    expect(primera).toContain('… y 12 más');
  });
});
