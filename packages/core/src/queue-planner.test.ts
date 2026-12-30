import { describe, expect, it } from 'vitest';
import { planQueue, sessionKeyOf, type PlannerCandidate, type PlannerState } from './queue-planner';

const free = (overrides: Partial<PlannerState> = {}): PlannerState => ({
  activeProjects: new Set(),
  activeSessions: new Set(),
  externalBusySessions: new Set(),
  activeRelations: new Set(),
  freeSlots: 3,
  now: 1_000_000,
  paused: null,
  ...overrides,
});

const task = (taskId: string, projectId: string, sessionKey: string | null = null, extra: Partial<PlannerCandidate> = {}): PlannerCandidate => ({
  taskId,
  projectId,
  sessionKey,
  ...extra,
});

const summary = (decisions: ReturnType<typeof planQueue>) =>
  decisions.map((d) => `${d.taskId}:${d.accion === 'esperar' ? `espera(${d.razon})` : d.accion}`);

describe('planQueue — lo básico', () => {
  it('sin candidatas no hace nada', () => {
    expect(planQueue([], free())).toEqual([]);
  });

  it('lanza todo lo que cabe cuando son proyectos distintos y hay cupo', () => {
    expect(summary(planQueue([task('a', 'p1'), task('b', 'p2'), task('c', 'p3')], free()))).toEqual(['a:lanzar', 'b:lanzar', 'c:lanzar']);
  });

  it('devuelve una decisión por candidata, en el mismo orden (FIFO)', () => {
    const decisions = planQueue([task('x', 'p1'), task('y', 'p2'), task('z', 'p3')], free());
    expect(decisions.map((d) => d.taskId)).toEqual(['x', 'y', 'z']);
  });
});

describe('planQueue — lock de proyecto', () => {
  it('dos tareas del mismo proyecto: arranca la primera, la segunda espera', () => {
    expect(summary(planQueue([task('a', 'p1'), task('b', 'p1')], free()))).toEqual(['a:lanzar', 'b:espera(proyecto-ocupado)']);
  });

  it('un run ya activo en el proyecto bloquea a las encoladas del mismo proyecto', () => {
    expect(summary(planQueue([task('a', 'p1'), task('b', 'p2')], free({ activeProjects: new Set(['p1']) })))).toEqual([
      'a:espera(proyecto-ocupado)',
      'b:lanzar',
    ]);
  });

  it('FIFO estricto dentro del proyecto: si la primera espera (sesión ocupada), la segunda NO se cuela', () => {
    const decisions = planQueue(
      [task('primera', 'p1', 'claude:S'), task('segunda', 'p1', null)],
      free({ activeSessions: new Set(['claude:S']) }),
    );
    expect(summary(decisions)).toEqual(['primera:espera(sesion-ocupada)', 'segunda:espera(proyecto-ocupado)']);
  });

  it('una tarea que espera en un proyecto no bloquea a OTROS proyectos', () => {
    const decisions = planQueue([task('a', 'p1', 'claude:S'), task('b', 'p2')], free({ activeSessions: new Set(['claude:S']) }));
    expect(summary(decisions)).toEqual(['a:espera(sesion-ocupada)', 'b:lanzar']);
  });
});

describe('planQueue — lock de sesión', () => {
  it('dos proyectos que comparten la misma sesión de grupo no corren a la vez', () => {
    expect(summary(planQueue([task('a', 'p1', 'claude:G'), task('b', 'p2', 'claude:G')], free()))).toEqual(['a:lanzar', 'b:espera(sesion-ocupada)']);
  });

  it('agentes distintos sobre "la misma" referencia de sesión no chocan (la clave incluye al agente)', () => {
    expect(summary(planQueue([task('a', 'p1', 'claude:X'), task('b', 'p2', 'codex:X')], free()))).toEqual(['a:lanzar', 'b:lanzar']);
  });

  it('las sesiones nuevas (sessionKey null) no pueden chocar entre sí, solo por proyecto', () => {
    expect(summary(planQueue([task('a', 'p1', null), task('b', 'p2', null)], free()))).toEqual(['a:lanzar', 'b:lanzar']);
  });

  it('una sesión abierta en una terminal bloquea la tarea', () => {
    expect(summary(planQueue([task('a', 'p1', 'claude:T')], free({ externalBusySessions: new Set(['claude:T']) })))).toEqual(['a:espera(sesion-terminal)']);
  });

  it('el lock de sesión del dashboard se evalúa antes que el de terminal', () => {
    const decisions = planQueue([task('a', 'p1', 'claude:S')], free({ activeSessions: new Set(['claude:S']), externalBusySessions: new Set(['claude:S']) }));
    expect(decisions[0]).toMatchObject({ razon: 'sesion-ocupada' });
  });
});

describe('planQueue — capacidad y pausa', () => {
  it('respeta el paralelismo: solo lanza tantas como cupos libres', () => {
    const decisions = planQueue([task('a', 'p1'), task('b', 'p2'), task('c', 'p3'), task('d', 'p4')], free({ freeSlots: 2 }));
    expect(summary(decisions)).toEqual(['a:lanzar', 'b:lanzar', 'c:espera(capacidad)', 'd:espera(capacidad)']);
  });

  it('sin cupos nada arranca', () => {
    expect(summary(planQueue([task('a', 'p1')], free({ freeSlots: 0 })))).toEqual(['a:espera(capacidad)']);
  });

  it('cupos negativos (más runs activos que el nuevo paralelismo) tampoco dejan arrancar', () => {
    expect(summary(planQueue([task('a', 'p1')], free({ freeSlots: -2 })))).toEqual(['a:espera(capacidad)']);
  });

  it('esperar por capacidad no deja que una tarea posterior del MISMO proyecto se adelante', () => {
    const decisions = planQueue([task('a', 'p1'), task('b', 'p2'), task('c', 'p2')], free({ freeSlots: 1 }));
    expect(summary(decisions)).toEqual(['a:lanzar', 'b:espera(capacidad)', 'c:espera(proyecto-ocupado)']);
  });

  it.each([
    ['manual', 'pausada'],
    ['presupuesto-diario', 'presupuesto-diario'],
  ] as const)('con la cola pausada (%s) todo espera con la razón correcta', (paused, razon) => {
    expect(summary(planQueue([task('a', 'p1'), task('b', 'p2')], free({ paused })))).toEqual([`a:espera(${razon})`, `b:espera(${razon})`]);
  });
});

describe('planQueue — errores de resolución', () => {
  it('una tarea sin destino se marca error y NO bloquea a las demás ni consume cupo', () => {
    const decisions = planQueue(
      [task('rota', 'p1', null, { resolveError: 'sin componentes' }), task('a', 'p1'), task('b', 'p2')],
      free({ freeSlots: 2 }),
    );
    expect(decisions[0]).toEqual({ taskId: 'rota', accion: 'error', error: 'sin componentes' });
    expect(summary(decisions.slice(1))).toEqual(['a:lanzar', 'b:lanzar']);
  });

  it('con la cola pausada, un error de resolución se informa igual (no queda escondido tras la pausa)', () => {
    const decisions = planQueue([task('rota', 'p1', null, { resolveError: 'x' })], free({ paused: 'manual' }));
    expect(decisions[0]).toMatchObject({ accion: 'error' });
  });
});

describe('planQueue — invariantes', () => {
  it('no muta el estado recibido', () => {
    const state = free({ activeProjects: new Set(['p9']), activeSessions: new Set(['claude:Z']) });
    planQueue([task('a', 'p1', 'claude:S'), task('b', 'p2')], state);
    expect([...state.activeProjects]).toEqual(['p9']);
    expect([...state.activeSessions]).toEqual(['claude:Z']);
    expect(state.freeSlots).toBe(3);
  });

  it('nunca lanza dos tareas del mismo proyecto ni dos de la misma sesión, ni más que los cupos (propiedad, 500 casos)', () => {
    let seed = 12345;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const candidates = Array.from({ length: rand(10) }, (_, k) =>
        task(`t${k}`, `p${rand(4)}`, rand(3) === 0 ? null : `claude:S${rand(3)}`),
      );
      const state = free({
        freeSlots: rand(5),
        activeProjects: new Set(rand(2) ? [`p${rand(4)}`] : []),
        activeSessions: new Set(rand(2) ? [`claude:S${rand(3)}`] : []),
        externalBusySessions: new Set(rand(2) ? [`claude:S${rand(3)}`] : []),
        paused: rand(6) === 0 ? 'manual' : null,
      });
      const launched = planQueue(candidates, state).filter((d) => d.accion === 'lanzar').map((d) => candidates.find((c) => c.taskId === d.taskId)!);

      expect(launched.length).toBeLessThanOrEqual(Math.max(0, state.freeSlots));
      const projects = launched.map((c) => c.projectId);
      expect(new Set(projects).size).toBe(projects.length);
      for (const p of projects) expect(state.activeProjects.has(p)).toBe(false);
      const sessions = launched.flatMap((c) => (c.sessionKey ? [c.sessionKey] : []));
      expect(new Set(sessions).size).toBe(sessions.length);
      for (const s of sessions) {
        expect(state.activeSessions.has(s)).toBe(false);
        expect(state.externalBusySessions.has(s)).toBe(false);
      }
      if (state.paused) expect(launched).toHaveLength(0);
    }
  });

  it('el orden dentro de un proyecto es FIFO: nunca se lanza una tarea con otra anterior del mismo proyecto esperando (500 casos)', () => {
    let seed = 777;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let i = 0; i < 500; i++) {
      const candidates = Array.from({ length: 1 + rand(9) }, (_, k) => task(`t${k}`, `p${rand(3)}`, rand(2) ? `claude:S${rand(2)}` : null));
      const decisions = planQueue(candidates, free({ freeSlots: rand(4), activeSessions: new Set(rand(2) ? ['claude:S0'] : []) }));
      const waitingProjects = new Set<string>();
      decisions.forEach((d, index) => {
        const project = candidates[index]!.projectId;
        if (d.accion === 'lanzar') expect(waitingProjects.has(project), `${d.taskId} se coló en ${project}`).toBe(false);
        if (d.accion === 'esperar') waitingProjects.add(project);
      });
    }
  });
});

describe('sessionKeyOf', () => {
  it('incluye al agente, y es null para sesión nueva', () => {
    expect(sessionKeyOf('claude', 'abc')).toBe('claude:abc');
    expect(sessionKeyOf('claude', null)).toBeNull();
  });
});

describe('planQueue — tareas programadas', () => {
  it('una programada para más adelante espera sin bloquear a las siguientes de su proyecto', () => {
    const d = planQueue([task('a', 'p1', null, { programadaAt: 2_000_000 }), task('b', 'p1')], free());
    expect(summary(d)).toEqual(['a:espera(programada)', 'b:lanzar']);
  });

  it('con la hora cumplida (o pasada) arranca normalmente', () => {
    const d = planQueue([task('a', 'p1', null, { programadaAt: 1_000_000 }), task('b', 'p2', null, { programadaAt: 5 })], free());
    expect(summary(d)).toEqual(['a:lanzar', 'b:lanzar']);
  });

  it('sin hora (null) no es una espera', () => {
    expect(summary(planQueue([task('a', 'p1', null, { programadaAt: null })], free()))).toEqual(['a:lanzar']);
  });

  it('la pausa manda sobre la hora: pausada, la razón es la pausa', () => {
    const d = planQueue([task('a', 'p1', null, { programadaAt: 2_000_000 })], free({ paused: 'manual' }));
    expect(summary(d)).toEqual(['a:espera(pausada)']);
  });
});

describe('planQueue — relaciones (dependencias entre tareas)', () => {
  const rel = (orden: number) => ({ relacion: { id: 'g1', orden } });

  it('encoladas en cualquier orden FIFO, arranca la de MENOR orden del grupo; el resto espera', () => {
    // FIFO: t1 (orden 2), t3 (orden 1), t5 (orden 3) — debe arrancar t3.
    const d = planQueue([task('t1', 'p1', null, rel(2)), task('t3', 'p2', null, rel(1)), task('t5', 'p3', null, rel(3))], free());
    expect(summary(d)).toEqual(['t1:espera(relacion)', 't3:lanzar', 't5:espera(relacion)']);
  });

  it('con una del grupo ejecutándose, ninguna otra del grupo arranca (corren de a una)', () => {
    const d = planQueue([task('t1', 'p1', null, rel(1))], free({ activeRelations: new Set(['g1']) }));
    expect(summary(d)).toEqual(['t1:espera(relacion)']);
  });

  it('una sola encolada del grupo corre sin esperar a las que no están encoladas', () => {
    expect(summary(planQueue([task('t5', 'p1', null, rel(3))], free()))).toEqual(['t5:lanzar']);
  });

  it('grupos distintos no se estorban', () => {
    const d = planQueue(
      [task('a', 'p1', null, { relacion: { id: 'g1', orden: 1 } }), task('b', 'p2', null, { relacion: { id: 'g2', orden: 1 } })],
      free(),
    );
    expect(summary(d)).toEqual(['a:lanzar', 'b:lanzar']);
  });

  it('la espera por relación no bloquea el FIFO de su proyecto', () => {
    // t5 espera por su grupo; c (mismo proyecto, sin relación) no tiene por qué esperarla.
    const d = planQueue([task('t5', 'p1', null, rel(2)), task('c', 'p1')], free({ activeRelations: new Set(['g1']) }));
    expect(summary(d)).toEqual(['t5:espera(relacion)', 'c:lanzar']);
  });

  it('si la de menor orden espera por otra causa, las siguientes del grupo también esperan (orden estricto)', () => {
    // t3 (orden 1) espera por proyecto ocupado; t1 (orden 2, proyecto libre) NO se le adelanta.
    const d = planQueue(
      [task('t3', 'p1', null, rel(1)), task('t1', 'p2', null, rel(2))],
      free({ activeProjects: new Set(['p1']) }),
    );
    expect(summary(d)).toEqual(['t3:espera(proyecto-ocupado)', 't1:espera(relacion)']);
  });

  it('al lanzar la primera del grupo, otra del mismo grupo en la misma pasada espera', () => {
    const d = planQueue([task('t3', 'p1', null, rel(1)), task('t1', 'p2', null, rel(2))], free());
    expect(summary(d)).toEqual(['t3:lanzar', 't1:espera(relacion)']);
  });
});

describe('planQueue — tareas aisladas (copia de trabajo propia)', () => {
  it('una aislada corre a la par de otra tarea del mismo proyecto y no retiene su carpeta', () => {
    const decisions = planQueue([task('a', 'p1'), { ...task('b', 'p1'), aislada: true }, { ...task('c', 'p1'), aislada: true }, task('d', 'p1')], free({ freeSlots: 4 }));
    expect(summary(decisions)).toEqual(['a:lanzar', 'b:lanzar', 'c:lanzar', 'd:espera(proyecto-ocupado)']);
  });

  it('arranca aunque la carpeta del proyecto esté ocupada, y la que viene después en la carpeta no queda detrás de ella', () => {
    const decisions = planQueue([{ ...task('a', 'p1'), aislada: true }, task('b', 'p1')], free({ activeProjects: new Set(['p1']) }));
    expect(summary(decisions)).toEqual(['a:lanzar', 'b:espera(proyecto-ocupado)']);
    // Sin cupo, la aislada espera pero no bloquea el FIFO de la carpeta.
    const sinCupo = planQueue([{ ...task('a', 'p1'), aislada: true }, task('b', 'p1')], free({ freeSlots: 0 }));
    expect(summary(sinCupo)).toEqual(['a:espera(capacidad)', 'b:espera(capacidad)']);
  });

  it('sigue respetando capacidad, pausa y el candado de sesión', () => {
    expect(summary(planQueue([{ ...task('a', 'p1'), aislada: true }], free({ paused: 'manual' })))).toEqual(['a:espera(pausada)']);
    expect(summary(planQueue([{ ...task('a', 'p1', 'fake:s1'), aislada: true }], free({ activeSessions: new Set(['fake:s1']) })))).toEqual(['a:espera(sesion-ocupada)']);
  });
});

describe('planQueue — presupuesto del proyecto', () => {
  it('las tareas de un proyecto sin presupuesto esperan y las de otros proyectos siguen', () => {
    const decisions = planQueue([{ ...task('a', 'p1'), sinPresupuesto: true }, task('b', 'p2'), { ...task('c', 'p1'), sinPresupuesto: true }], free());
    expect(summary(decisions)).toEqual(['a:espera(presupuesto-proyecto)', 'b:lanzar', 'c:espera(presupuesto-proyecto)']);
  });
});
