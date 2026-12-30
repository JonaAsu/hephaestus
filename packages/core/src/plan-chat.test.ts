import { describe, expect, it } from 'vitest';
import { describePlanChange, fromPlannerPlan, plannerPrompt, splitPlan, toPlannerPlan, type PlannerComponent } from './plan-chat';
import { cleanPlanContent, planKeys } from './plans';

const componentes: PlannerComponent[] = [{ id: 'c1', nombre: 'Horno', cwd: '/p/horno', tipo: 'api', verificacion: 'make test' }];
const opts = { componentIds: ['c1'] };
const pasos = [{ agentId: 'claude', modelo: 'sonnet' }];
const vigente = cleanPlanContent({ objetivo: 'Pan', pasos, fases: [{ nombre: 'Masa', cortar: true, tareas: [{ titulo: 'Amasar', descripcion: 'd', componentIds: ['c1'], pasos }, { titulo: 'Leudar', descripcion: 'd' }] }] }, opts);

describe('splitPlan', () => {
  it('toma el último bloque y lo saca del texto', () => {
    expect(splitPlan('Hola\n\n```plan\n{"a": 1}\n```\n\nLuego\n```plan\n{"a": 2}\n```\nChau')).toEqual({ texto: 'Hola\n\n```plan\n{"a": 1}\n```\n\nLuego\n\nChau', plan: { a: 2 }, error: null });
    expect(splitPlan('Solo pregunto')).toEqual({ texto: 'Solo pregunto', plan: null, error: null });
  });
  it('un bloque de código dentro de una descripción no lo corta', () => {
    const plan = { fases: [{ tareas: [{ descripcion: 'usá\n```ts\nx\n```\nlisto' }] }] };
    expect(splitPlan(`Va:\n\`\`\`plan\n${JSON.stringify(plan, null, 2)}\n\`\`\``).plan).toEqual(plan);
  });
  it('dice qué está mal si llegó cortado o no es JSON, y conserva el texto', () => {
    expect(splitPlan('Hola\n```plan\n{"a": ')).toEqual({ texto: 'Hola', plan: null, error: 'el bloque del plan llegó cortado' });
    expect(splitPlan('Hola\n```plan\n{a}\n```')).toMatchObject({ texto: 'Hola', plan: null, error: expect.stringContaining('no es JSON válido') });
    expect(splitPlan('```plan\n[1]\n```').error).toMatch(/no es un objeto/);
  });
});

describe('ida y vuelta con el planificador', () => {
  it('ve nombres de componentes y no los pipelines; al volver se restauran por clave', () => {
    const visto = toPlannerPlan(vigente, componentes);
    expect(JSON.stringify(visto)).not.toMatch(/pasos|c1|sonnet/);
    const { contenido, avisos } = fromPlannerPlan(visto, vigente, componentes);
    expect(avisos).toEqual([]);
    expect(cleanPlanContent(contenido, { ...opts, previas: planKeys(vigente) })).toEqual(vigente);
  });
  it('tolera listas donde va texto y avisa de componentes ajenos', () => {
    const { contenido, avisos } = fromPlannerPlan({ fases: [{ nombre: 'A', tareas: [{ titulo: 't', criterios: ['uno', 'dos'], componentes: ['HORNO', 'nave'] }] }] }, vigente, componentes);
    expect(cleanPlanContent(contenido, { ...opts, previas: planKeys(vigente) }).fases[0]).toMatchObject({ clave: 'F2', tareas: [{ clave: 'F2-T1', criterios: '- uno\n- dos', componentIds: ['c1'] }] });
    expect(avisos[0]).toContain('nave');
  });
  it('las rutas absolutas de los componentes quedan relativas (una tarea aislada corre en una copia)', () => {
    const plan = { fases: [{ nombre: 'A', tareas: [{ titulo: 't', descripcion: 'Editá /p/horno/src/x.ts y /p/horno/web/y.ts, no /p/hornos/z', criterios: ['/p/horno/README.md existe'] }] }] };
    const leer = (cs: PlannerComponent[]) => cleanPlanContent(fromPlannerPlan(plan, vigente, cs).contenido, opts).fases[0]!.tareas[0]!;
    expect(leer(componentes)).toMatchObject({ descripcion: 'Editá src/x.ts y web/y.ts, no /p/hornos/z', criterios: '- README.md existe' });
    expect(leer([...componentes, { ...componentes[0]!, id: 'c2', nombre: 'Web', cwd: '/p/horno/web' }]).descripcion).toBe('Editá [Horno] src/x.ts y [Web] y.ts, no /p/hornos/z');
  });
  it('describe el cambio nombrando lo que se quitó', () => {
    const despues = cleanPlanContent({ ...vigente, fases: [{ ...vigente.fases[0]!, tareas: [{ ...vigente.fases[0]!.tareas[0]!, titulo: 'Amasar mejor' }, { titulo: 'Nueva' }] }] }, { ...opts, previas: planKeys(vigente) });
    expect(describePlanChange(vigente, despues)).toBe('1 tarea nueva · 1 modificada · quitó F1-T2 (1 fase, 2 tareas)');
    expect(describePlanChange(vigente, { ...vigente, objetivo: 'otro' })).toBe('Cambió los datos generales (1 fase, 2 tareas)');
  });
});

describe('plannerPrompt', () => {
  const base = { nombre: 'Pan', proyecto: 'panaderia', componentes, referencias: ['/p/horno/src'], adjuntos: ['/a/receta.pdf'], mensajes: ['hola'], contenido: vigente, rechazo: null };
  it('una sesión nueva recibe las reglas de su origen y el contexto; una que sigue, solo lo que cambió', () => {
    const inicio = { mapa: 'MAPA', lecciones: 'LECCIONES', memoria: null, historial: [{ autor: 'persona' as const, texto: 'antes' }] };
    const nueva = plannerPrompt({ ...base, origen: 'existente', mandarPlan: true, inicio });
    for (const x of ['YA EXISTE', '- Horno (api): /p/horno — se verifica con `make test`', '- /p/horno/src', '- /a/receta.pdf', 'MAPA', 'LECCIONES', '**Persona:** antes', '"clave":"F1-T1"']) expect(nueva).toContain(x);
    expect(plannerPrompt({ ...base, origen: 'nuevo', mandarPlan: true, inicio })).toContain('SIN BASE PREVIA');
    const sigue = plannerPrompt({ ...base, origen: 'existente', mandarPlan: false, inicio: null, rechazo: 'faltaba el nombre' });
    expect(sigue).not.toMatch(/YA EXISTE|F1-T1/);
    expect(sigue).toContain('faltaba el nombre');
    expect(sigue).toContain('## Mensaje de la persona\n\nhola');
  });

  it('al cambiar un plan aprobado dice cómo viene cada tarea y cuáles son fijas; acotado, las últimas primero', () => {
    const base = { origen: 'existente' as const, nombre: 'Pan', proyecto: 'horno', componentes, referencias: [], adjuntos: [], mensajes: ['sigamos'], contenido: vigente, mandarPlan: false, rechazo: null, inicio: null };
    expect(plannerPrompt(base)).not.toContain('Cómo viene la ejecución');
    expect(plannerPrompt({ ...base, ejecucion: [] })).not.toContain('Cómo viene la ejecución');
    const texto = plannerPrompt({ ...base, ejecucion: [{ clave: 'F1-T1', titulo: 'Amasar', estado: 'hecha', fija: true, detalle: 'usé\nharina' }, { clave: 'F1-T2', titulo: 'Leudar', estado: 'fallida', fija: false, detalle: null }] });
    expect(texto).toContain('- F1-T1 «Amasar»: hecha (fija) — usé harina\n- F1-T2 «Leudar»: fallida\n');
    const largo = plannerPrompt({ ...base, ejecucion: Array.from({ length: 30 }, (_, i) => ({ clave: `F1-T${i + 1}`, titulo: 't', estado: 'hecha' as const, fija: true, detalle: 'x'.repeat(5_000) })) });
    expect(largo.length).toBeLessThan(12_000);
    expect(largo).toMatch(/F1-T30 «t»: hecha \(fija\) — x/);
    expect(largo).toMatch(/F1-T1 «t»: hecha \(fija\)\n/);
  });
});
