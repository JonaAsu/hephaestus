import { describe, expect, it } from 'vitest';
import type { BoardCard, TaskEstado } from '@aisd/core';
import { TASK_ESTADOS, USER_TASK_TRANSITIONS } from '@aisd/core/states';
import {
  COLUMNS,
  cardActions,
  bulkTargets,
  filterCards,
  groupByEstado,
  isEditable,
  pipelineProgress,
  dropAction,
  dropTargets,
  extraFilterCount,
  isRelatable,
  isSelectable,
  NO_FILTER,
  DEFAULT_LIST_SORT,
  groupForList,
  nextListSort,
  projectsOfDomain,
  plansOf,
  pruneSelection,
  queuePositions,
  sortForList,
  taskRef,
  withDomain,
} from './board-model';
import { projectBlog, projectTienda } from '../../test/fake-api';

let counter = 0;
const card = (overrides: Partial<BoardCard> = {}): BoardCard => ({
  id: `t${++counter}`,
  titulo: 'Tarea',
  descripcion: '',
  promptMejorado: null,
  estado: 'backlog',
  orden: 0,
  enqueuedAt: null,
  programadaAt: null,
  relacion: null,
  createdAt: 1,
  updatedAt: 1,
  componentIds: [],
  revisarCambios: false,
  usarMapa: false,
  pedirSugerencias: false,
  aislar: false,
  plan: null,
  criterios: '',
  repetirCadaDias: null,
  proyecto: { id: 'p1', nombre: 'tienda' },
  dominio: { id: 'd1', nombre: 'Interno', color: '#7fb5ff' },
  paso: { id: 's1', agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const },
  pasos: [],
  totalPasos: 1,
  ultimoRun: null,
  ...overrides,
});

describe('COLUMNS', () => {
  it('cubre todos los estados exactamente una vez, en el orden del flujo', () => {
    expect(COLUMNS.map((c) => c.estado)).toEqual(['backlog', 'lista', 'encolada', 'ejecutando', 'revision', 'hecha', 'fallida']);
    expect([...COLUMNS.map((c) => c.estado)].sort()).toEqual([...TASK_ESTADOS].sort());
  });
});

describe('filtros extra y id corto', () => {
  const paso = (agentId: string) => ({ id: `s-${agentId}`, agentId, rol: 'implementar', modelo: 'sonnet', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const });
  const tareas = () => [
    card({ id: '01a1b171-d8c9-7987-a708-b5f426e54acb', titulo: 'Horno nuevo', descripcion: 'pan de campo', estado: 'lista' }),
    card({ id: '01a1b171-d8ce-7f57-8c91-02b24d185b87', titulo: 'Molino', descripcion: 'horno de barro', estado: 'hecha', paso: paso('codex'), pasos: [{ ...paso('claude'), orden: 1, estado: 'ok', instrucciones: null, vueltas: 0, corrigiendo: false }, { ...paso('codex'), orden: 2, estado: 'ok', instrucciones: null, vueltas: 0, corrigiendo: false }] }),
    card({ id: '01a1b172-0000-7000-8000-00000000c0de', titulo: 'Despensa', descripcion: '', estado: 'lista', paso: paso('codex'), pasos: [{ ...paso('codex'), orden: 1, estado: 'pendiente', instrucciones: null, vueltas: 0, corrigiendo: false }] }),
  ];
  const ids = (filter: Partial<typeof NO_FILTER>) => filterCards(tareas(), { ...NO_FILTER, ...filter }).map((c) => c.titulo);

  it('el id corto son los últimos 6 del UUID: los primeros se repiten entre tareas creadas juntas', () => {
    expect(taskRef('01a1b171-d8c9-7987-a708-b5f426e54acb')).toBe('e54acb');
    expect(taskRef('01a1b171-d8ce-7f57-8c91-02b24d185b87')).toBe('185b87');
  });

  it('por estado', () => {
    expect(ids({ estado: 'lista' })).toEqual(['Horno nuevo', 'Despensa']);
    expect(ids({ estado: 'fallida' })).toEqual([]);
  });

  it('por agente: cuenta cualquiera de sus pasos, no solo el actual', () => {
    expect(ids({ agente: 'codex' })).toEqual(['Molino', 'Despensa']);
    expect(ids({ agente: 'claude' })).toEqual(['Horno nuevo', 'Molino']);
  });

  it('el texto busca solo en el campo elegido', () => {
    expect(ids({ texto: 'horno' })).toEqual(['Horno nuevo', 'Molino']);
    expect(ids({ texto: 'horno', campo: 'titulo' })).toEqual(['Horno nuevo']);
    expect(ids({ texto: 'horno', campo: 'descripcion' })).toEqual(['Molino']);
  });

  it('por id: corto o completo, con o sin numeral', () => {
    expect(ids({ texto: '#185b87', campo: 'id' })).toEqual(['Molino']);
    expect(ids({ texto: '185B87', campo: 'id' })).toEqual(['Molino']);
    expect(ids({ texto: '01a1b172-0000', campo: 'id' })).toEqual(['Despensa']);
    expect(ids({ texto: '#c0de' })).toEqual(['Despensa']); // «todo» también busca el id
    expect(ids({ texto: 'horno', campo: 'id' })).toEqual([]);
  });

  it('se combinan entre sí', () => {
    expect(ids({ estado: 'lista', agente: 'codex', texto: 'desp', campo: 'titulo' })).toEqual(['Despensa']);
  });

  it('cuenta los filtros extra puestos', () => {
    expect(extraFilterCount(NO_FILTER)).toBe(0);
    expect(extraFilterCount({ ...NO_FILTER, estado: 'lista', agente: 'codex', campo: 'id', texto: 'x' })).toBe(3);
  });
});

describe('filterCards', () => {
  const cards = [
    card({ id: 'a', titulo: 'Auditoría de Bitácora', proyecto: { id: 'p1', nombre: 'tienda' } }),
    card({ id: 'b', titulo: 'Pagos', dominio: { id: 'd2', nombre: 'Clientes', color: '#fc6' }, proyecto: { id: 'p2', nombre: 'api-pagos' } }),
    card({ id: 'c', titulo: 'Sin dominio', dominio: null, paso: null }),
  ];

  it('sin filtro devuelve todo', () => {
    expect(filterCards(cards, NO_FILTER)).toHaveLength(3);
  });

  it('filtra por dominio (y excluye las que no tienen)', () => {
    expect(filterCards(cards, { ...NO_FILTER, dominio: 'Clientes', texto: '' }).map((c) => c.id)).toEqual(['b']);
    expect(filterCards(cards, { ...NO_FILTER, dominio: 'Interno', texto: '' }).map((c) => c.id)).toEqual(['a']);
  });

  it('busca ignorando mayúsculas y acentos, en título, proyecto, dominio, agente y modelo', () => {
    expect(filterCards(cards, { ...NO_FILTER, dominio: null, texto: 'auditoria' }).map((c) => c.id)).toEqual(['a']);
    expect(filterCards(cards, { ...NO_FILTER, dominio: null, texto: 'PAGOS' }).map((c) => c.id)).toEqual(['b']);
    expect(filterCards(cards, { ...NO_FILTER, dominio: null, texto: 'sonnet' }).map((c) => c.id)).toEqual(['a', 'b']);
    expect(filterCards(cards, { ...NO_FILTER, dominio: null, texto: 'clientes' }).map((c) => c.id)).toEqual(['b']);
  });

  it('combina dominio y texto, y un texto sin coincidencias da vacío', () => {
    expect(filterCards(cards, { ...NO_FILTER, dominio: 'Interno', texto: 'pagos' })).toEqual([]);
    expect(filterCards(cards, { ...NO_FILTER, dominio: null, texto: 'zzz' })).toEqual([]);
  });

  it('el texto de solo espacios no filtra', () => {
    expect(filterCards(cards, { ...NO_FILTER, dominio: null, texto: '   ' })).toHaveLength(3);
  });
});

describe('filtro por proyecto', () => {
  const cards = [
    card({ id: 'a', proyecto: { id: 'p-tienda', nombre: 'tienda' } }),
    card({ id: 'b', proyecto: { id: 'p-blog', nombre: 'blog' }, dominio: { id: 'd-personal', nombre: 'Personal', color: '#c9a6ff' } }),
  ];
  const projects = [projectTienda, projectBlog];

  it('filtra por id de proyecto y se combina con el dominio', () => {
    expect(filterCards(cards, { ...NO_FILTER, proyecto: 'p-blog' }).map((c) => c.id)).toEqual(['b']);
    expect(filterCards(cards, { ...NO_FILTER, dominio: 'Personal', proyecto: 'p-blog' }).map((c) => c.id)).toEqual(['b']);
  });

  it('el dominio elegido acota los proyectos que se ofrecen', () => {
    expect(projectsOfDomain(projects, 'Personal').map((p) => p.id)).toEqual(['p-blog']);
    expect(projectsOfDomain(projects, null)).toHaveLength(2);
  });

  it('cambiar a un dominio de otro proyecto suelta el proyecto; al mismo dominio o a «Todas» lo conserva', () => {
    const conBlog = { ...NO_FILTER, proyecto: 'p-blog' };
    expect(withDomain(conBlog, 'Interno', projects)).toEqual({ ...NO_FILTER, dominio: 'Interno', proyecto: null });
    expect(withDomain(conBlog, 'Personal', projects)).toEqual({ ...NO_FILTER, dominio: 'Personal', proyecto: 'p-blog' });
    expect(withDomain({ ...conBlog, dominio: 'Personal' }, null, projects)).toEqual(conBlog);
  });
});

describe('groupForList', () => {
  const dominio = (nombre: string) => ({ id: nombre, nombre, color: '#fff' });
  const tarjeta = (id: string, proyecto: string, nombreDominio: string | null) => card({ id, proyecto: { id: proyecto, nombre: proyecto }, dominio: nombreDominio === null ? null : dominio(nombreDominio) });

  it('agrupa por dominio en su orden y por proyecto alfabético, con lo que no tiene dominio al final', () => {
    const grupos = groupForList([tarjeta('1', 'zeta', 'Campo'), tarjeta('2', 'suelto', null), tarjeta('3', 'alfa', 'Campo'), tarjeta('4', 'horno', 'Pan')], ['Pan', 'Campo']);
    expect(grupos.map((g) => [g.dominio?.nombre ?? null, g.total, g.proyectos.map((p) => p.nombre)])).toEqual([
      ['Pan', 1, ['horno']],
      ['Campo', 2, ['alfa', 'zeta']],
      [null, 1, ['suelto']],
    ]);
  });

  it('respeta el orden que traen las tarjetas dentro de cada proyecto', () => {
    const [grupo] = groupForList([tarjeta('b', 'horno', 'Pan'), tarjeta('a', 'horno', 'Pan')], ['Pan']);
    expect(grupo!.proyectos[0]!.cards.map((c) => c.id)).toEqual(['b', 'a']);
  });

  it('un dominio que no está en el orden va después de los conocidos y antes de los sin dominio', () => {
    const grupos = groupForList([tarjeta('1', 'x', null), tarjeta('2', 'y', 'Nuevo'), tarjeta('3', 'z', 'Pan')], ['Pan']);
    expect(grupos.map((g) => g.dominio?.nombre ?? null)).toEqual(['Pan', 'Nuevo', null]);
  });
});

describe('sortForList', () => {
  const cards = [
    card({ id: 'h', estado: 'hecha', titulo: 'Horno', updatedAt: 30, proyecto: { id: 'p2', nombre: 'blog' } }),
    card({ id: 'l', estado: 'lista', titulo: 'Despensa', updatedAt: 10 }),
    card({ id: 'b', estado: 'backlog', titulo: 'Taller', updatedAt: 20 }),
  ];
  const ids = (list: BoardCard[]) => list.map((c) => c.id);

  it('por defecto sigue el orden de las columnas del kanban', () => {
    expect(ids(sortForList(cards, DEFAULT_LIST_SORT))).toEqual(['b', 'l', 'h']);
    expect(ids(sortForList(cards, { key: 'estado', dir: 'desc' }))).toEqual(['h', 'l', 'b']);
  });

  it('ordena por proyecto, título y actualizado', () => {
    expect(ids(sortForList(cards, { key: 'titulo', dir: 'asc' }))).toEqual(['l', 'h', 'b']);
    expect(ids(sortForList(cards, { key: 'actualizado', dir: 'desc' }))).toEqual(['h', 'b', 'l']);
  });

  it('el primer clic en «Actualizado» pone lo reciente arriba; el segundo invierte', () => {
    expect(nextListSort(DEFAULT_LIST_SORT, 'actualizado')).toEqual({ key: 'actualizado', dir: 'desc' });
    expect(nextListSort(DEFAULT_LIST_SORT, 'titulo')).toEqual({ key: 'titulo', dir: 'asc' });
    expect(nextListSort(DEFAULT_LIST_SORT, 'estado')).toEqual({ key: 'estado', dir: 'desc' });
  });
});

describe('groupByEstado', () => {
  it('siempre devuelve todas las columnas, aunque estén vacías', () => {
    const groups = groupByEstado([]);
    expect(Object.keys(groups).sort()).toEqual([...TASK_ESTADOS].sort());
    expect(Object.values(groups).every((g) => g.length === 0)).toBe(true);
  });

  it('Encolada se ordena FIFO por enqueuedAt (no por el orden del kanban)', () => {
    const groups = groupByEstado([
      card({ id: 'tarde', estado: 'encolada', enqueuedAt: 300, orden: 0 }),
      card({ id: 'primera', estado: 'encolada', enqueuedAt: 100, orden: 9 }),
      card({ id: 'media', estado: 'encolada', enqueuedAt: 200, orden: 5 }),
    ]);
    expect(groups.encolada.map((c) => c.id)).toEqual(['primera', 'media', 'tarde']);
  });

  it('Hecha/Fallida/Revisión muestran lo más reciente primero', () => {
    const groups = groupByEstado([
      card({ id: 'vieja', estado: 'hecha', updatedAt: 10 }),
      card({ id: 'nueva', estado: 'hecha', updatedAt: 99 }),
      card({ id: 'r1', estado: 'revision', updatedAt: 5 }),
      card({ id: 'r2', estado: 'revision', updatedAt: 6 }),
    ]);
    expect(groups.hecha.map((c) => c.id)).toEqual(['nueva', 'vieja']);
    expect(groups.revision.map((c) => c.id)).toEqual(['r2', 'r1']);
  });

  it('Backlog/Lista respetan el orden manual y desempatan por creación', () => {
    const groups = groupByEstado([
      card({ id: 'c', estado: 'lista', orden: 2, createdAt: 1 }),
      card({ id: 'a', estado: 'lista', orden: 1, createdAt: 9 }),
      card({ id: 'b', estado: 'lista', orden: 1, createdAt: 5 }),
    ]);
    expect(groups.lista.map((c) => c.id)).toEqual(['b', 'a', 'c']);
  });

  it('Ejecutando: la que arrancó primero arriba', () => {
    const run = (startedAt: number) => ({ agentId: 'claude', sessionRef: null, id: 'r', estado: 'corriendo' as const, costoUsd: null, facturacion: null, startedAt, endedAt: null, error: null });
    const groups = groupByEstado([card({ id: 'b', estado: 'ejecutando', ultimoRun: run(50) }), card({ id: 'a', estado: 'ejecutando', ultimoRun: run(10) })]);
    expect(groups.ejecutando.map((c) => c.id)).toEqual(['a', 'b']);
  });

  it('no muta la lista original', () => {
    const input = [card({ estado: 'hecha', updatedAt: 1 }), card({ estado: 'hecha', updatedAt: 2 })];
    const copy = [...input];
    groupByEstado(input);
    expect(input).toEqual(copy);
  });
});

describe('queuePositions', () => {
  it('numera las encoladas del 1 en adelante según el FIFO', () => {
    const positions = queuePositions([
      card({ id: 'b', estado: 'encolada', enqueuedAt: 20 }),
      card({ id: 'a', estado: 'encolada', enqueuedAt: 10 }),
      card({ id: 'x', estado: 'lista' }),
    ]);
    expect([...positions.entries()]).toEqual([['a', 1], ['b', 2]]);
  });
});

describe('selección', () => {
  it.each([
    ['backlog', true],
    ['lista', true],
    ['encolada', true],
    ['ejecutando', false],
    ['revision', true],
    ['fallida', true],
    ['hecha', true],
  ] as const)('%s seleccionable = %s', (estado, expected) => {
    expect(isSelectable({ estado })).toBe(expected);
  });

  it('relacionar solo admite trabajo por encolar', () => {
    expect((['backlog', 'lista', 'revision', 'fallida'] as const).every((estado) => isRelatable({ estado }))).toBe(true);
    expect((['encolada', 'ejecutando', 'hecha'] as const).some((estado) => isRelatable({ estado }))).toBe(false);
  });

  it('bulkTargets: cada destino cuenta solo las que pueden ir, en el orden de las columnas', () => {
    const cards = [card({ id: 'a', estado: 'backlog' }), card({ id: 'b', estado: 'lista' }), card({ id: 'c', estado: 'revision' }), card({ id: 'x', estado: 'hecha' })];
    expect(bulkTargets(cards, new Set(['a', 'b', 'c', 'borrada']))).toEqual([
      { to: 'backlog', ids: ['b', 'c'], descartan: 1 },
      { to: 'lista', ids: ['a', 'c'], descartan: 1 },
      { to: 'encolada', ids: ['a', 'b', 'c'], descartan: 0 },
      { to: 'hecha', ids: ['c'], descartan: 0 },
      { to: 'fallida', ids: ['c'], descartan: 0 },
    ]);
  });

  it('bulkTargets sin selección no ofrece nada, y nunca lleva a ejecutando', () => {
    const cards = [card({ id: 'a', estado: 'lista' })];
    expect(bulkTargets(cards, new Set())).toEqual([]);
    expect(bulkTargets(cards, new Set(['a'])).map((t) => t.to)).not.toContain('ejecutando');
  });

  it('pruneSelection descarta ids inexistentes o que cambiaron de estado', () => {
    const cards = [card({ id: 'a', estado: 'lista' }), card({ id: 'b', estado: 'ejecutando' })];
    expect([...pruneSelection(cards, new Set(['a', 'b', 'z']))]).toEqual(['a']);
  });
});

describe('cardActions', () => {
  it('ofrece exactamente las transiciones que el servidor permite al usuario, ni más ni menos', () => {
    for (const estado of TASK_ESTADOS) {
      expect(cardActions(estado).map((a) => a.to).sort(), estado).toEqual([...USER_TASK_TRANSITIONS[estado]].sort());
    }
  });

  it('una tarea ejecutando no ofrece acciones de estado (se cancela desde la consola)', () => {
    expect(cardActions('ejecutando')).toEqual([]);
  });

  it('las acciones que descartan avance piden confirmación; el resto no', () => {
    const needConfirm = (estado: TaskEstado) => cardActions(estado).filter((a) => a.confirmar).map((a) => a.etiqueta);
    expect(needConfirm('revision')).toEqual(['Empezar de nuevo', 'Volver al backlog']);
    expect(needConfirm('fallida')).toEqual(['Empezar de nuevo', 'Volver al backlog']);
    expect(needConfirm('lista')).toEqual([]);
    expect(needConfirm('hecha')).toEqual([]);
  });

  it('desde Revisión, "Reanudar" y "Empezar de nuevo" son opciones distintas', () => {
    const labels = cardActions('revision').map((a) => `${a.to}:${a.etiqueta}`);
    expect(labels).toContain('encolada:Reanudar (conserva lo hecho)');
    expect(labels).toContain('lista:Empezar de nuevo');
  });
});

describe('isEditable', () => {
  it.each([
    ['backlog', true],
    ['lista', true],
    ['encolada', false],
    ['ejecutando', false],
    ['revision', true],
    ['hecha', true],
    ['fallida', true],
  ] as const)('%s editable = %s', (estado, expected) => {
    expect(isEditable(estado)).toBe(expected);
  });
});

describe('pipelineProgress', () => {
  const step = (orden: number, estado: BoardCard['pasos'][number]['estado']) => ({ id: `s${orden}`, orden, agentId: 'claude', rol: 'r', modelo: 'm', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const, vueltas: 0, corrigiendo: false, instrucciones: null, estado });

  it('una tarea de un solo paso no muestra progreso', () => {
    expect(pipelineProgress(card({ totalPasos: 1, pasos: [step(1, 'pendiente')] }))).toBeNull();
    expect(pipelineProgress(card({ totalPasos: 0, pasos: [] }))).toBeNull();
  });

  it('el paso actual es el siguiente al último que terminó bien', () => {
    const pasos = [step(1, 'ok'), step(2, 'pendiente'), step(3, 'pendiente')];
    expect(pipelineProgress(card({ totalPasos: 3, pasos }))).toEqual({ actual: 2, total: 3 });
    expect(pipelineProgress(card({ totalPasos: 3, pasos: [step(1, 'pendiente'), step(2, 'pendiente'), step(3, 'pendiente')] }))).toEqual({ actual: 1, total: 3 });
  });

  it('con todos los pasos ok el progreso no se pasa del total', () => {
    expect(pipelineProgress(card({ totalPasos: 2, pasos: [step(1, 'ok'), step(2, 'ok')] }))).toEqual({ actual: 2, total: 2 });
  });

  it('un paso fallado cuenta como el actual (es donde se reanuda)', () => {
    expect(pipelineProgress(card({ totalPasos: 2, pasos: [step(1, 'ok'), step(2, 'fallo')] }))).toEqual({ actual: 2, total: 2 });
  });
});

describe('arrastre entre columnas (dropAction / dropTargets)', () => {
  it('permite EXACTAMENTE las mismas transiciones que el menú, para todo estado', () => {
    for (const from of TASK_ESTADOS) {
      expect(dropTargets(from).sort(), from).toEqual(cardActions(from).map((a) => a.to).sort());
      for (const to of TASK_ESTADOS) {
        const action = dropAction(from, to);
        if (action !== null) expect(cardActions(from)).toContainEqual(action);
      }
    }
  });

  it('soltar en la misma columna o en una transición prohibida no es una acción', () => {
    expect(dropAction('lista', 'lista')).toBeNull();
    expect(dropAction('backlog', 'hecha')).toBeNull();
    expect(dropAction('ejecutando', 'lista')).toBeNull();
  });

  it('las acciones destructivas conservan su confirmación también al arrastrar', () => {
    expect(dropAction('revision', 'lista')?.confirmar).toMatch(/descarta/);
  });
});

describe('filtro por plan', () => {
  it('filtra las tareas de un plan, las cuenta como filtro extra y lista los planes con tarjetas', () => {
    const de = (id: string, nombre: string) => ({ id, nombre, fase: 'F1 · Masa', clave: 'F1-T1', orden: 1 });
    const cards = [card({ id: 'a', plan: de('p2', 'Pan') }), card({ id: 'b' }), card({ id: 'c', plan: de('p1', 'Facturas') }), card({ id: 'd', plan: de('p2', 'Pan') })];
    expect(filterCards(cards, { ...NO_FILTER, plan: 'p2' }).map((c) => c.id)).toEqual(['a', 'd']);
    expect(filterCards(cards, { ...NO_FILTER, texto: 'facturas' }).map((c) => c.id)).toEqual(['c']);
    expect(extraFilterCount({ ...NO_FILTER, plan: 'p2' })).toBe(1);
    expect(plansOf(cards).map((p) => p.id)).toEqual(['p1', 'p2']);
  });
});
