// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard, makeRun, projectBlog, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { optionsOf, pickOption } from '../../test/controls';
import { BoardPage } from './BoardPage';
import { defaultSettings, type CommitPreview } from '@aisd/core';
import { VIEW_STORAGE_KEY } from './board-view';

let api: FakeApi;
beforeEach(() => {
  window.location.hash = '';
  window.localStorage.clear(); // la vista elegida se recuerda: cada test arranca en el kanban
});
afterEach(() => vi.unstubAllGlobals());

const column = (name: string) => screen.getByRole('region', { name });

async function renderBoard(cards = [makeCard()], overrides = {}) {
  api = installFakeApi({ board: cards, ...overrides });
  const view = renderWithClient(<BoardPage />);
  await screen.findByRole('region', { name: 'Backlog' });
  if (cards.length > 0) await screen.findByRole('article', { name: cards[0]!.titulo });
  return view;
}

describe('BoardPage — filtros e id', () => {
  const tareas = () => [
    makeCard({ titulo: 'Horno nuevo', descripcion: 'pan de campo', estado: 'lista' }),
    makeCard({ titulo: 'Molino', descripcion: 'horno de barro', estado: 'hecha' }),
    makeCard({ titulo: 'Despensa', estado: 'backlog' }),
  ];
  const visibles = () => screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'));

  it('cada tarjeta muestra su id corto', async () => {
    await renderBoard(tareas());
    const tarjeta = screen.getByRole('article', { name: 'Molino' });
    expect(within(tarjeta).getByText(/^#[0-9a-z]{1,6}$/)).toBeInTheDocument();
  });

  it('los filtros están detrás de un botón, se combinan con el buscador y se limpian', async () => {
    const { user } = await renderBoard(tareas());
    const boton = screen.getByRole('button', { name: 'Filtros' });
    expect(boton).toHaveAttribute('aria-expanded', 'false');
    await user.click(boton);
    const filtros = screen.getByRole('group', { name: 'Filtros del tablero' });

    await pickOption(user, 'Filtrar por estado', 'Lista');
    expect(visibles()).toEqual(['Horno nuevo']);
    expect(screen.getByRole('button', { name: 'Filtros (1)' })).toBeInTheDocument();

    await pickOption(user, 'Filtrar por estado', 'Todos los estados');
    await pickOption(user, 'Buscar en', 'Buscar en la descripción');
    await user.type(screen.getByRole('searchbox'), 'horno');
    expect(visibles()).toEqual(['Molino']);
    expect(within(filtros).getByRole('status')).toHaveTextContent('1 tarea visible');

    await user.click(within(filtros).getByRole('button', { name: 'Limpiar filtros' }));
    expect(visibles()).toHaveLength(3);
    expect(screen.getByRole('searchbox')).toHaveValue('');
  });
});

/** Simula un navegador cuyas consultas de medios coinciden solo con las dadas (jsdom no trae `matchMedia`). */
function stubMedia(...coinciden: string[]) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: coinciden.includes(query), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }),
  });
}
afterEach(() => {
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('BoardPage — celular', () => {
  it('el buscador es un ícono: al tocarlo ocupa el ancho, y cerrarlo borra el texto', async () => {
    stubMedia('(max-width: 639px)');
    const { user } = await renderBoard([makeCard({ titulo: 'Horno nuevo' }), makeCard({ titulo: 'Molino' })]);
    expect(screen.queryByRole('searchbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Buscar tareas' }));
    const buscador = screen.getByRole('searchbox');
    expect(buscador).toHaveFocus();
    await user.type(buscador, 'molino');
    expect(screen.getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['Molino']);
    await user.click(screen.getByRole('button', { name: 'Cerrar búsqueda' }));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('«Nueva tarea» conserva su nombre accesible aunque se vea solo el «+»', async () => {
    stubMedia('(max-width: 639px)');
    const { user } = await renderBoard([makeCard()]);
    await user.click(screen.getByRole('button', { name: '+ Nueva tarea' }));
    expect(await screen.findByRole('dialog', { name: 'Nueva tarea' })).toBeInTheDocument();
  });

  it('con el dedo las tarjetas no son arrastrables (el arrastre le ganaba al scroll); con mouse sí', async () => {
    stubMedia('(pointer: coarse)');
    const tactil = await renderBoard([makeCard({ titulo: 'Uno', estado: 'lista' })]);
    expect(screen.getByRole('article', { name: 'Uno' })).toHaveAttribute('draggable', 'false');
    tactil.unmount();
    Reflect.deleteProperty(window, 'matchMedia');
    await renderBoard([makeCard({ titulo: 'Dos', estado: 'lista' })]);
    expect(screen.getByRole('article', { name: 'Dos' })).toHaveAttribute('draggable', 'true');
  });
});

describe('BoardPage — permisos del paso', () => {
  const conPermisos = (titulo: string, permisos: 'automatico' | 'planificar' | 'edicion' | null) => {
    const base = makeCard({ titulo, estado: 'lista' });
    return { ...base, paso: { ...base.paso!, permisos } };
  };

  it('la tarjeta muestra el modo de permisos del paso (sin modo = manual)', async () => {
    await renderBoard([conPermisos('Una', 'automatico'), conPermisos('Dos', 'edicion'), conPermisos('Tres', 'planificar'), conPermisos('Cuatro', null)]);
    const chip = (titulo: string) => within(screen.getByRole('article', { name: titulo })).getByTitle('Permisos del paso').textContent;
    expect([chip('Una'), chip('Dos'), chip('Tres'), chip('Cuatro')]).toEqual(['permisos: automático', 'permisos: edición', 'permisos: planificar', 'permisos: manual']);
  });

  it('el detalle de la tarea muestra los permisos de cada paso', async () => {
    const card = conPermisos('Una', 'edicion');
    const { user } = await renderBoard([card], { details: { [card.id]: { pasos: [{ ...card.paso!, orden: 1, estado: 'pendiente' as const, instrucciones: null }, { ...card.paso!, id: 'p2', orden: 2, permisos: 'automatico' as const, estado: 'pendiente' as const, instrucciones: null }] } } });
    await user.click(within(screen.getByRole('article', { name: 'Una' })).getByRole('button', { name: 'Una' }));
    const pasos = await screen.findByRole('region', { name: 'Pasos' });
    await waitFor(() => expect(within(pasos).getAllByTitle('Permisos del paso').map((e) => e.textContent)).toEqual(['permisos: edición', 'permisos: automático']));
  });

  it('el listado también los muestra', async () => {
    const { user } = await renderBoard([conPermisos('Una', 'automatico')]);
    await user.click(screen.getByRole('button', { name: 'Listado' }));
    expect(within(screen.getByRole('row', { name: 'Una' })).getByTitle('Permisos del paso')).toHaveTextContent('permisos: automático');
  });
});

describe('BoardPage — render', () => {
  it('dibuja las columnas del flujo y ubica cada tarjeta en la de su estado, con contadores', async () => {
    await renderBoard([
      makeCard({ titulo: 'Rota', estado: 'fallida' }),
      makeCard({ titulo: 'En backlog', estado: 'backlog' }),
      makeCard({ titulo: 'Lista 1', estado: 'lista' }),
      makeCard({ titulo: 'Lista 2', estado: 'lista' }),
      makeCard({ titulo: 'Hecha 1', estado: 'hecha' }),
    ]);

    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining(['Backlog', 'Lista', 'Encolada', 'Ejecutando', 'Revisión', 'Hecha', 'Fallida']),
    );
    expect(within(column('Backlog')).getByRole('article', { name: 'En backlog' })).toBeInTheDocument();
    expect(within(column('Lista')).getAllByRole('article')).toHaveLength(2);
    expect(within(column('Lista')).getByRole('heading', { level: 2 })).toHaveTextContent('Lista2');
    expect(within(column('Hecha')).getByRole('article', { name: 'Hecha 1' })).toBeInTheDocument();
    expect(within(column('Encolada')).queryAllByRole('article')).toHaveLength(0);
  });

  it('la columna Fallida solo aparece cuando tiene tareas (casi siempre está vacía)', async () => {
    await renderBoard([makeCard({ titulo: 'Normal', estado: 'lista' })]);
    expect(screen.queryByRole('region', { name: 'Fallida' })).toBeNull();
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining(['Backlog', 'Lista', 'Encolada', 'Ejecutando', 'Revisión', 'Hecha']),
    );
  });

  it('la etiqueta de la tarjeta muestra el proyecto y deja "Dominio · proyecto" en el tooltip', async () => {
    await renderBoard([makeCard({ titulo: 'Con etiqueta' })]);
    const card = screen.getByRole('article', { name: 'Con etiqueta' });
    expect(within(card).getByText('tienda')).toBeInTheDocument();
    expect(within(card).getByTitle('Interno · tienda')).toBeInTheDocument();
  });

  it('muestra agente, modelo y esfuerzo del paso, y avisa si una tarea no tiene agente', async () => {
    await renderBoard([
      makeCard({ titulo: 'Con agente' }),
      makeCard({ titulo: 'Sin agente', paso: null, totalPasos: 0 }),
    ]);
    const withAgent = screen.getByRole('article', { name: 'Con agente' });
    expect(within(withAgent).getByText('claude')).toBeInTheDocument();
    expect(within(withAgent).getByText('sonnet')).toBeInTheDocument();
    expect(within(withAgent).getByText('high')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Sin agente' })).getByText('sin agente')).toBeInTheDocument();
  });

  it('las encoladas muestran su posición en el FIFO', async () => {
    await renderBoard([
      makeCard({ titulo: 'Segunda', estado: 'encolada', enqueuedAt: 200 }),
      makeCard({ titulo: 'Primera', estado: 'encolada', enqueuedAt: 100 }),
    ]);
    expect(within(screen.getByRole('article', { name: 'Primera' })).getByText('#1 en cola')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Segunda' })).getByText('#2 en cola')).toBeInTheDocument();
  });

  it('las encoladas que esperan muestran POR QUÉ, y la que está por arrancar no', async () => {
    const [esperando, libre] = [makeCard({ id: 'W', titulo: 'Espera', estado: 'encolada', enqueuedAt: 1 }), makeCard({ id: 'L', titulo: 'Libre', estado: 'encolada', enqueuedAt: 2 })];
    await renderBoard([esperando, libre], {
      queue: {
        pausada: false, motivoPausa: null, paralelismo: 3, activos: [], usoDiarioMin: 0, presupuestoDiarioMin: 0,
        esperando: [{ taskId: 'W', titulo: 'Espera', proyecto: { id: 'p', nombre: 'tienda' }, agentId: 'claude', posicion: 1, razon: 'sesion-terminal' }],
      },
    });
    expect(await within(screen.getByRole('article', { name: 'Espera' })).findByText(/sesión abierta en terminal/)).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Libre' })).queryByText(/·/)).toBeNull();
  });

  it('una encolada que se ejecutará en copia lo indica', async () => {
    await renderBoard([
      makeCard({ titulo: 'Copia', estado: 'encolada', enqueuedAt: 1, paso: { id: 's', agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: null, sessionRef: 'x', budgetUsd: null, fork: true, permisos: null, tipo: 'agente' as const } }),
    ]);
    expect(within(screen.getByRole('article', { name: 'Copia' })).getByText(/en copia/)).toBeInTheDocument();
  });

  it('un pipeline en marcha muestra en qué paso va; en backlog solo cuántos pasos tiene', async () => {
    const step = (orden: number, estado: 'ok' | 'pendiente') => ({ id: `s${orden}`, orden, agentId: 'claude', rol: 'r', modelo: 'm', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const, vueltas: 0, corrigiendo: false, instrucciones: null, estado });
    await renderBoard([
      makeCard({ titulo: 'En marcha', estado: 'encolada', enqueuedAt: 1, totalPasos: 3, pasos: [step(1, 'ok'), step(2, 'pendiente'), step(3, 'pendiente')] }),
      makeCard({ titulo: 'Planificada', estado: 'backlog', totalPasos: 3, pasos: [step(1, 'pendiente'), step(2, 'pendiente'), step(3, 'pendiente')] }),
      makeCard({ titulo: 'Simple', estado: 'encolada', enqueuedAt: 2 }),
    ]);
    expect(within(screen.getByRole('article', { name: 'En marcha' })).getByText('paso 2/3')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Planificada' })).getByText('3 pasos')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Simple' })).queryByText(/paso \d\/\d|pasos/)).toBeNull();
  });

  it('Revisión muestra el error del último run, y Ejecutando enlaza a la consola', async () => {
    await renderBoard([
      makeCard({ titulo: 'Revisar esto', estado: 'revision', ultimoRun: { id: 'r1', agentId: 'claude', sessionRef: null, estado: 'fallo', costoUsd: 0.5, facturacion: 'api', startedAt: 1, endedAt: 2, error: '2 tests fallando' } }),
      makeCard({ titulo: 'Con suscripción', estado: 'revision', ultimoRun: { id: 'r3', agentId: 'claude', sessionRef: null, estado: 'fallo', costoUsd: 0.5, facturacion: 'suscripcion', startedAt: 1, endedAt: 2, error: 'x' } }),
      makeCard({ titulo: 'Corriendo', estado: 'ejecutando', ultimoRun: { id: 'r2', agentId: 'claude', sessionRef: null, estado: 'corriendo', costoUsd: null, facturacion: null, startedAt: 1, endedAt: null, error: null } }),
    ]);
    expect(within(screen.getByRole('article', { name: 'Revisar esto' })).getByText('2 tests fallando')).toBeInTheDocument();
    // Pagado por uso tal cual; con suscripción es un equivalente («≈») y lo explica.
    expect(within(screen.getByRole('article', { name: 'Revisar esto' })).getByText('$0.50')).toHaveAttribute('title', 'Costo por uso de la API');
    expect(within(screen.getByRole('article', { name: 'Con suscripción' })).getByText('≈$0.50')).toHaveAttribute('title', 'Equivalente en precio de API: con tu suscripción no se cobra aparte');
    expect(within(screen.getByRole('article', { name: 'Corriendo' })).getByRole('button', { name: 'Ver consola →' })).toBeInTheDocument();
  });

  it('un tablero vacío invita a crear la primera tarea', async () => {
    await renderBoard([]);
    expect(await screen.findByText(/Todavía no hay tareas/)).toBeInTheDocument();
  });

  it('si la API falla, lo informa (no deja la pantalla en blanco)', async () => {
    api = installFakeApi({ failures: { 'GET /api/v1/board': { status: 500, message: 'base caída' } } });
    renderWithClient(<BoardPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('base caída');
  });
});

describe('BoardPage — filtros', () => {
  const cards = () => [
    makeCard({ titulo: 'Auditoría Bitácora' }),
    makeCard({ titulo: 'Pagos MP', proyecto: { id: 'p-blog', nombre: 'blog' }, dominio: projectBlog.dominio }),
  ];

  it('filtra por dominio con el buscador y se puede volver a «Todos los dominios»', async () => {
    const { user } = await renderBoard(cards());
    await screen.findByRole('article', { name: 'Auditoría Bitácora' });
    await pickOption(user, 'Filtrar por dominio', 'Personal');
    expect(screen.queryByRole('article', { name: 'Auditoría Bitácora' })).toBeNull();
    expect(screen.getByRole('article', { name: 'Pagos MP' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filtrar por dominio' })).toHaveValue('Personal');

    await pickOption(user, 'Filtrar por dominio', 'Todos los dominios');
    expect(screen.getAllByRole('article')).toHaveLength(2);
  });

  it('filtra por proyecto con el buscador, junto con el dominio, y se limpia con «Todos los proyectos»', async () => {
    const { user } = await renderBoard(cards());
    await pickOption(user, 'Filtrar por proyecto', 'blog');
    expect(screen.queryByRole('article', { name: 'Auditoría Bitácora' })).toBeNull();
    expect(screen.getByRole('article', { name: 'Pagos MP' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filtrar por proyecto' })).toHaveValue('blog');

    // El dominio del proyecto elegido lo conserva: los dos filtros conviven.
    await pickOption(user, 'Filtrar por dominio', 'Personal');
    expect(screen.getByRole('combobox', { name: 'Filtrar por proyecto' })).toHaveValue('blog');
    expect(screen.getAllByRole('article')).toHaveLength(1);

    await pickOption(user, 'Filtrar por proyecto', 'Todos los proyectos');
    expect(screen.getByRole('combobox', { name: 'Filtrar por proyecto' })).toHaveValue('Todos los proyectos');
    expect(screen.getByRole('article', { name: 'Pagos MP' })).toBeInTheDocument();
  });

  it('con un dominio elegido solo ofrece sus proyectos, y pasar a otro dominio suelta el proyecto', async () => {
    const { user } = await renderBoard(cards());
    await pickOption(user, 'Filtrar por dominio', 'Interno');
    expect(await optionsOf(user, 'Filtrar por proyecto')).toEqual(['Todos los proyectos', expect.stringMatching(/^tienda/)]);
    await user.keyboard('{Escape}');

    await pickOption(user, 'Filtrar por proyecto', 'tienda');
    await pickOption(user, 'Filtrar por dominio', 'Personal');
    expect(screen.getByRole('combobox', { name: 'Filtrar por proyecto' })).toHaveValue('Todos los proyectos');
    expect(screen.getByRole('article', { name: 'Pagos MP' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Auditoría Bitácora' })).toBeNull();
  });

  it('busca por texto sin distinguir acentos ni mayúsculas', async () => {
    const { user } = await renderBoard(cards());
    await user.type(screen.getByRole('searchbox'), 'AUDITORIA');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(screen.getByRole('article', { name: 'Auditoría Bitácora' })).toBeInTheDocument();
  });
});

describe('BoardPage — selección y encolado en lote', () => {
  const cards = () => [
    makeCard({ titulo: 'Lista A', estado: 'lista' }),
    makeCard({ titulo: 'Lista B', estado: 'lista' }),
    makeCard({ titulo: 'Backlog C', estado: 'backlog' }),
    makeCard({ titulo: 'Hecha D', estado: 'hecha' }),
  ];

  it('se puede seleccionar todo lo que se puede mover: solo lo que se está ejecutando no muestra el tilde', async () => {
    await renderBoard([...cards(), makeCard({ titulo: 'Corriendo E', estado: 'ejecutando' })]);
    expect(screen.getAllByRole('switch')).toHaveLength(4);
    expect(screen.getByRole('switch', { name: 'Seleccionar: Backlog C' })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'Seleccionar: Hecha D' })).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Seleccionar: Corriendo E' })).toBeNull();
  });

  const moveSelection = async (user: Awaited<ReturnType<typeof renderBoard>>['user'], destino: string) => {
    await user.click(screen.getByRole('button', { name: 'Cambiar estado' }));
    await user.click(screen.getByRole('menuitem', { name: destino }));
  };

  it('el botón de cambiar estado está deshabilitado hasta que hay selección, y cuenta lo elegido', async () => {
    const { user } = await renderBoard(cards());
    expect(screen.getByRole('button', { name: 'Cambiar estado' })).toBeDisabled();

    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista A' }));
    expect(screen.getByRole('button', { name: 'Cambiar estado' })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent('1 seleccionada');

    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista B' }));
    expect(screen.getByRole('status')).toHaveTextContent('2 seleccionadas');
  });

  it('encola la selección en UN pedido, limpia la selección y mueve las tarjetas', async () => {
    const { user } = await renderBoard(cards());
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista A' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista B' }));
    await moveSelection(user, 'Encolada');

    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(1));
    const ids = (api.find('POST', '/api/v1/tasks/enqueue')[0]!.body as { ids: string[] }).ids;
    expect(ids).toHaveLength(2);

    expect(await screen.findByText('2 tareas pasaron a Encolada.')).toBeInTheDocument();
    await waitFor(() => expect(within(column('Encolada')).getAllByRole('article')).toHaveLength(2));
    expect(screen.getByRole('button', { name: 'Cambiar estado' })).toBeDisabled();
  });

  it('mueve varias de Backlog a Lista y de vuelta a Backlog, hacia adelante y hacia atrás', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Uno', estado: 'backlog' }), makeCard({ titulo: 'Dos', estado: 'backlog' })]);
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Uno' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Dos' }));
    await moveSelection(user, 'Lista');
    await waitFor(() => expect(within(column('Lista')).getAllByRole('article')).toHaveLength(2));
    expect(await screen.findByText('2 tareas pasaron a Lista.')).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Uno' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Dos' }));
    await moveSelection(user, 'Backlog');
    await waitFor(() => expect(within(column('Backlog')).getAllByRole('article')).toHaveLength(2));
  });

  it('con una selección mixta dice cuántas pueden ir y avisa las que quedaron igual', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Atrás', estado: 'backlog' }), makeCard({ titulo: 'Terminada', estado: 'hecha' })]);
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Atrás' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Terminada' }));
    await user.click(screen.getByRole('button', { name: 'Cambiar estado' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Backlog (1 de 2)', 'Lista', 'Encolada (1 de 2)']);

    await user.click(screen.getByRole('menuitem', { name: 'Encolada (1 de 2)' }));
    expect(await screen.findByText('1 tarea pasó a Encolada. 1 no puede pasar a ese estado y quedó igual.')).toBeInTheDocument();
    expect(within(column('Hecha')).getByRole('article', { name: 'Terminada' })).toBeInTheDocument();
  });

  it('pide confirmación solo si el lote descarta avance, y al cancelar no mueve nada', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'A revisar', estado: 'revision' }), makeCard({ titulo: 'En lista', estado: 'lista' })]);
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: A revisar' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: En lista' }));
    await moveSelection(user, 'Backlog');

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('1 tarea pierde el avance');
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(api.calls.some((c) => c.path.endsWith('/transition'))).toBe(false);

    await moveSelection(user, 'Backlog');
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Sí, continuar' }));
    await waitFor(() => expect(within(column('Backlog')).getAllByRole('article')).toHaveLength(2));
  });

  it('Revisión pasa a Hecha sin confirmar', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'A revisar', estado: 'revision' })]);
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: A revisar' }));
    await moveSelection(user, 'Hecha');
    await waitFor(() => expect(within(column('Hecha')).getByRole('article', { name: 'A revisar' })).toBeInTheDocument());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Relacionar ignora lo que no tiene trabajo por encolar', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Atrás', estado: 'backlog' }), makeCard({ titulo: 'Terminada', estado: 'hecha' })]);
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Atrás' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Terminada' }));
    expect(screen.getByRole('button', { name: 'Relacionar' })).toBeDisabled();
  });

  it('un fallo parcial se informa por tarea, sin ocultar lo que sí se encoló', async () => {
    const list = cards();
    const { user } = await renderBoard(list, {
      enqueueResults: { [list[1]!.id]: { id: list[1]!.id, ok: false, error: 'La tarea no tiene agente configurado' } },
    });
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista A' }));
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista B' }));
    await moveSelection(user, 'Encolada');

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('1 pasó a Encolada, 1 con error');
    expect(alert).toHaveTextContent('Lista B: La tarea no tiene agente configurado');
  });

  it('el aviso se puede cerrar', async () => {
    const { user } = await renderBoard(cards());
    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Lista A' }));
    await moveSelection(user, 'Encolada');
    await screen.findByText('1 tarea pasó a Encolada.');
    await user.click(screen.getByRole('button', { name: 'Cerrar aviso' }));
    expect(screen.queryByText('1 tarea pasó a Encolada.')).toBeNull();
  });
});

describe('BoardPage — menú de acciones de la tarjeta', () => {
  it('Editar está a la vista (lápiz con nombre propio), no solo dentro del «⋯», y no aparece si no se puede editar', async () => {
    const { user } = await renderBoard([
      makeCard({ titulo: 'Mi tarea', estado: 'lista' }),
      makeCard({ titulo: 'Encolada', estado: 'encolada', enqueuedAt: 1 }),
    ]);
    expect(screen.queryByRole('button', { name: 'Editar Encolada' })).toBeNull();
    await user.click(within(screen.getByRole('article', { name: 'Mi tarea' })).getByRole('button', { name: 'Editar Mi tarea' }));
    expect(await screen.findByRole('dialog', { name: 'Editar tarea' })).toBeInTheDocument();
  });

  it('en el listado la fila también tiene el lápiz', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Mi tarea', estado: 'backlog' })]);
    await user.click(screen.getByRole('button', { name: 'Listado' }));
    await user.click(within(screen.getByRole('row', { name: 'Mi tarea' })).getByRole('button', { name: 'Editar Mi tarea' }));
    expect(await screen.findByRole('dialog', { name: 'Editar tarea' })).toBeInTheDocument();
  });

  it('ofrece Editar y las transiciones válidas del estado, y las ejecuta', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Mi tarea', estado: 'lista' })]);
    await user.click(screen.getByRole('button', { name: 'Acciones de Mi tarea' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Editar', 'Volver al backlog', 'Encolar']);

    // Encolar desde el menú usa el MISMO flujo que el lote (puede preguntar por las relacionadas).
    await user.click(screen.getByRole('menuitem', { name: 'Encolar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(1));
    await waitFor(() => expect(within(column('Encolada')).getByRole('article', { name: 'Mi tarea' })).toBeInTheDocument());
  });

  it('una tarea encolada no se puede editar; una ejecutando no tiene menú', async () => {
    const { user } = await renderBoard([
      makeCard({ titulo: 'Encolada', estado: 'encolada', enqueuedAt: 1 }),
      makeCard({ titulo: 'Corriendo', estado: 'ejecutando' }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Acciones de Encolada' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Desencolar', 'Volver al backlog']);
    expect(screen.queryByRole('button', { name: 'Acciones de Corriendo' })).toBeNull();
  });

  it('"Empezar de nuevo" pide confirmación: cancelar no hace nada, confirmar sí', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Fallida X', estado: 'fallida' })]);

    await user.click(screen.getByRole('button', { name: 'Acciones de Fallida X' }));
    await user.click(screen.getByRole('menuitem', { name: 'Empezar de nuevo' }));
    expect(screen.getByRole('dialog', { name: 'Empezar de nuevo' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(api.find('POST', '/api/v1/tasks/')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Acciones de Fallida X' }));
    await user.click(screen.getByRole('menuitem', { name: 'Empezar de nuevo' }));
    await user.click(screen.getByRole('button', { name: 'Sí, continuar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/')[0]).toMatchObject({ body: { to: 'lista' } }));
  });

  it('un rechazo del servidor al cambiar de estado se muestra con el nombre de la tarea', async () => {
    const { user } = await renderBoard([makeCard({ id: 'X', titulo: 'Rebelde', estado: 'hecha' })], {
      failures: { 'POST /api/v1/tasks/X/transition': { status: 409, message: 'cambió de estado' } },
    });
    await user.click(screen.getByRole('button', { name: 'Acciones de Rebelde' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reabrir' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rebelde: cambió de estado');
  });

  it('si encolar una tarea falla, el error se informa por tarea (vía resultados del lote)', async () => {
    const { user } = await renderBoard([makeCard({ id: 'X', titulo: 'Rebelde', estado: 'lista' })], {
      enqueueResults: { X: { id: 'X', ok: false, error: 'La tarea no tiene agente configurado' } },
    });
    await user.click(screen.getByRole('button', { name: 'Acciones de Rebelde' }));
    await user.click(screen.getByRole('menuitem', { name: 'Encolar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rebelde: La tarea no tiene agente configurado');
  });
});

describe('BoardPage — arrastrar entre columnas', () => {
  const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: '' });
  const drag = (titulo: string) => fireEvent.dragStart(screen.getByRole('article', { name: titulo }), { dataTransfer: dataTransfer() });
  const dropIn = (columna: string) => {
    fireEvent.dragOver(column(columna), { dataTransfer: dataTransfer() });
    fireEvent.drop(column(columna), { dataTransfer: dataTransfer() });
  };

  it('arrastrar de Lista a Encolada encola la tarea (mismo flujo que el menú)', async () => {
    await renderBoard([makeCard({ titulo: 'Arrastrable', estado: 'lista' })]);
    drag('Arrastrable');
    dropIn('Encolada');
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(1));
    await waitFor(() => expect(within(column('Encolada')).getByRole('article', { name: 'Arrastrable' })).toBeInTheDocument());
  });

  it('mientras se arrastra, solo las columnas válidas aceptan; soltar en una inválida no hace nada', async () => {
    await renderBoard([makeCard({ titulo: 'Arrastrable', estado: 'lista' })]);
    drag('Arrastrable');
    expect(column('Backlog')).toHaveAttribute('data-droppable');
    expect(column('Encolada')).toHaveAttribute('data-droppable');
    expect(column('Hecha')).not.toHaveAttribute('data-droppable');

    dropIn('Hecha');
    expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(0);
    expect(api.calls.filter((c) => c.path.includes('/transition'))).toHaveLength(0);
    expect(within(column('Lista')).getByRole('article', { name: 'Arrastrable' })).toBeInTheDocument();
  });

  it('soltar en una columna destructiva pide la MISMA confirmación que el menú', async () => {
    const { user } = await renderBoard([makeCard({ id: 'R', titulo: 'En revisión', estado: 'revision' })]);
    drag('En revisión');
    dropIn('Lista'); // revision → lista = "Empezar de nuevo": descarta avance
    expect(await screen.findByRole('dialog')).toHaveTextContent(/Se descarta el avance/);
    await user.click(screen.getByRole('button', { name: 'Sí, continuar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/R/transition')).toHaveLength(1));
  });

  it('una tarjeta ejecutando no es arrastrable', async () => {
    await renderBoard([makeCard({ titulo: 'Corriendo', estado: 'ejecutando' })]);
    expect(screen.getByRole('article', { name: 'Corriendo' })).not.toHaveAttribute('draggable', 'true');
  });
});

describe('BoardPage — relaciones', () => {
  it('Relacionar ordena las seleccionadas (↑/↓) y manda el PUT; las tarjetas muestran ⛓ orden/total', async () => {
    const { user } = await renderBoard([
      makeCard({ id: 'T1', titulo: 'tarea 1', estado: 'lista' }),
      makeCard({ id: 'T3', titulo: 'tarea 3', estado: 'lista' }),
      makeCard({ id: 'T5', titulo: 'tarea 5', estado: 'lista' }),
    ]);
    expect(screen.getByRole('button', { name: 'Relacionar' })).toBeDisabled(); // sin selección

    for (const t of ['tarea 1', 'tarea 3', 'tarea 5']) await user.click(screen.getByRole('switch', { name: `Seleccionar: ${t}` }));
    await user.click(screen.getByRole('button', { name: 'Relacionar' }));

    const dialog = screen.getByRole('dialog', { name: 'Relacionar tareas' });
    await user.click(within(dialog).getByRole('button', { name: 'Subir tarea 3' })); // 3 → primera: orden 3,1,5
    await user.click(within(dialog).getByRole('button', { name: 'Relacionar en este orden' }));

    await waitFor(() => expect(api.find('PUT', '/api/v1/tasks/relations')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/tasks/relations')[0]!.body).toEqual({ ids: ['T3', 'T1', 'T5'] });

    const card = await within(column('Lista')).findByRole('article', { name: 'tarea 3' });
    expect(within(card).getByText('⛓ 1/3')).toBeInTheDocument();
  });

  it('al encolar UNA relacionada pregunta por el grupo: "Encolar el grupo" manda todas EN SU ORDEN', async () => {
    const rel = (orden: number) => ({ relacion: { id: 'g', orden, total: 3 } });
    const { user } = await renderBoard([
      makeCard({ id: 'T1', titulo: 'tarea 1', estado: 'lista', ...rel(2) }),
      makeCard({ id: 'T3', titulo: 'tarea 3', estado: 'lista', ...rel(1) }),
      makeCard({ id: 'T5', titulo: 'tarea 5', estado: 'lista', ...rel(3) }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Acciones de tarea 1' }));
    await user.click(screen.getByRole('menuitem', { name: 'Encolar' }));

    const dialog = await screen.findByRole('dialog', { name: 'Tarea relacionada' });
    expect(dialog).toHaveTextContent('otras 2 tareas');
    await user.click(within(dialog).getByRole('button', { name: 'Encolar el grupo' }));

    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/tasks/enqueue')[0]!.body).toEqual({ ids: ['T3', 'T1', 'T5'] });
  });

  it('"Solo esta" encola únicamente la elegida; sin otras pendientes no pregunta nada', async () => {
    const rel = (orden: number) => ({ relacion: { id: 'g', orden, total: 2 } });
    const { user } = await renderBoard([
      makeCard({ id: 'T1', titulo: 'tarea 1', estado: 'lista', ...rel(1) }),
      makeCard({ id: 'T2', titulo: 'tarea 2', estado: 'lista', ...rel(2) }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Acciones de tarea 1' }));
    await user.click(screen.getByRole('menuitem', { name: 'Encolar' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Solo esta' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/tasks/enqueue')[0]!.body).toEqual({ ids: ['T1'] });

    // La otra quedó encolada-able pero la primera ya no está pendiente… encolar la segunda: su única
    // compañera NO está en lista/revision/fallida (quedó encolada), así que va directo, sin diálogo.
    await user.click(screen.getByRole('button', { name: 'Acciones de tarea 2' }));
    await user.click(screen.getByRole('menuitem', { name: 'Encolar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/enqueue')).toHaveLength(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('la tarjeta programada muestra su hora, y el drawer permite quitar la relación', async () => {
    const mañana = Date.now() + 86_400_000;
    const { user } = await renderBoard([
      makeCard({ id: 'P', titulo: 'Nocturna', estado: 'lista', programadaAt: mañana, relacion: { id: 'g', orden: 1, total: 2 } }),
    ]);
    expect(within(screen.getByRole('article', { name: 'Nocturna' })).getByText(/🕒 mañana/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Nocturna' }));
    await user.click(await screen.findByRole('button', { name: 'Quitar de la relación' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/tasks/P/relation')).toHaveLength(1));
  });
});

describe('BoardPage — archivado', () => {
  it('una hecha ofrece "Archivar" en el menú: desaparece del tablero y avisa', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Terminada', estado: 'hecha' }), makeCard({ titulo: 'Pendiente', estado: 'lista' })]);
    await user.click(screen.getByRole('button', { name: 'Acciones de Terminada' }));
    await user.click(screen.getByRole('menuitem', { name: 'Archivar' }));

    await waitFor(() => expect(screen.queryByRole('article', { name: 'Terminada' })).toBeNull());
    expect(screen.getByRole('status')).toHaveTextContent('1 tarea archivada. Quedan en el módulo Archivo.');
    // una no-hecha no ofrece archivar
    await user.click(screen.getByRole('button', { name: 'Acciones de Pendiente' }));
    expect(screen.queryByRole('menuitem', { name: 'Archivar' })).toBeNull();
  });

  it('"Archivar todo" en la columna Hecha archiva todas las hechas de una vez', async () => {
    const { user } = await renderBoard([
      makeCard({ titulo: 'Hecha A', estado: 'hecha' }),
      makeCard({ titulo: 'Hecha B', estado: 'hecha' }),
      makeCard({ titulo: 'Lista C', estado: 'lista' }),
    ]);
    await user.click(within(column('Hecha')).getByRole('button', { name: 'Archivar todo' }));
    await waitFor(() => expect(within(column('Hecha')).queryAllByRole('article')).toHaveLength(0));
    expect(screen.getByRole('status')).toHaveTextContent('2 tareas archivadas');
    expect(screen.getByRole('article', { name: 'Lista C' })).toBeInTheDocument();
    expect(api.find('POST', '/api/v1/tasks/archive-done')).toHaveLength(1);
  });

  it('sin tareas hechas la columna no muestra el botón', async () => {
    await renderBoard([makeCard({ titulo: 'Solo lista', estado: 'lista' })]);
    expect(within(column('Hecha')).queryByRole('button', { name: 'Archivar todo' })).toBeNull();
  });
});

describe('BoardPage — detalle (drawer)', () => {
  it('con prompt mejorado, el detalle muestra ambos textos y cuál recibe el agente', async () => {
    const card = makeCard({ id: 'PM', titulo: 'Mejorada', estado: 'lista', descripcion: 'texto crudo', promptMejorado: 'Objetivo: arreglarlo' });
    const { user } = await renderBoard([card]);
    await user.click(within(screen.getByRole('article', { name: 'Mejorada' })).getByRole('button', { name: 'Mejorada' }));

    const drawer = await screen.findByRole('dialog', { name: 'Mejorada' });
    expect(within(drawer).getByRole('region', { name: 'Descripción' })).toHaveTextContent('texto crudo');
    const mejorado = within(drawer).getByRole('region', { name: 'Prompt mejorado' });
    expect(mejorado).toHaveTextContent('es lo que recibe el agente');
    expect(mejorado).toHaveTextContent('Objetivo: arreglarlo');
  });

  it('muestra descripción, pasos y ejecuciones, y "Ver consola" navega a la consola de ese run', async () => {
    const card = makeCard({ id: 'D1', titulo: 'Detallada', descripcion: 'Hacer cosas\ncon saltos', estado: 'hecha' });
    const { user } = await renderBoard([card], {
      details: {
        D1: {
          pasos: [{ id: 's', taskId: 'D1', orden: 1, agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: 'high', sessionRef: null, budgetUsd: 0.5, estado: 'ok' }],
          runs: [makeRun({ id: 'run-77', taskId: 'D1', costoUsd: 0.12 })],
        },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Detallada' }));

    const dialog = await screen.findByRole('dialog', { name: 'Detallada' });
    expect(within(dialog).getByText(/Hacer cosas/)).toBeInTheDocument();
    expect(await within(dialog).findByText('implementar')).toBeInTheDocument();
    expect(within(dialog).getByText('tope $0.50')).toBeInTheDocument();
    expect(within(dialog).getByText('≈$0.12 · 4s')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Ver consola →' }));
    expect(window.location.hash).toBe('#/ejecuciones?run=run-77');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('el error de un run fallido aparece en el detalle', async () => {
    const { user } = await renderBoard([makeCard({ id: 'E1', titulo: 'Con error', estado: 'fallida' })], {
      details: { E1: { pasos: [], runs: [makeRun({ id: 'r', taskId: 'E1', estado: 'fallo', error: 'se rompió todo' })] } },
    });
    await user.click(screen.getByRole('button', { name: 'Con error' }));
    expect(await screen.findByText('se rompió todo')).toBeInTheDocument();
    expect(screen.getByText(/Sin agente configurado/)).toBeInTheDocument();
  });

  describe('revisión de cambios', () => {
    const diff = ['# ===== repositorio: /x/projects/Interno/tienda =====', 'diff --git a/src/a.ts b/src/a.ts', '@@ -1 +1 @@', '-viejo', '+nuevo <img src=x onerror=alert(1)>', ''].join('\n');
    const reviewRun = (over: { instrucciones?: string | null; orden?: number } = {}) => ({
      run: { id: `r${over.orden ?? 1}`, estado: 'ok' as const, agentId: 'claude', modelo: 'sonnet', startedAt: 1, endedAt: 2, resumen: 'Cambié el botón.' },
      paso: { orden: over.orden ?? 1, rol: 'implementar', instrucciones: over.instrucciones ?? null },
      cambios: { repos: [{ raiz: '/x/projects/Interno/tienda', archivos: [{ estado: 'M', ruta: 'src/a.ts' }], lineas: 4 }], rutaDiff: '/data/runs/r1/diff.patch' },
      diff,
      truncado: false,
    });
    const enRevision = () => makeCard({ id: 'R1', titulo: 'Para revisar', estado: 'revision', revisarCambios: true });

    it('muestra el diff de cada run por archivo y como texto, con los cambios pedidos antes', async () => {
      const { container, user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun(), reviewRun({ orden: 2, instrucciones: 'Que diga Guardar.' })] } } });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      expect(await within(section).findByText('Paso 1 · implementar')).toBeInTheDocument();
      expect(within(section).getByText('Paso 2 · cambios pedidos')).toBeInTheDocument();
      expect(within(section).getByText('Que diga Guardar.')).toBeInTheDocument();
      expect(within(section).getAllByText('src/a.ts')).toHaveLength(2);
      expect(within(section).getAllByText('+nuevo <img src=x onerror=alert(1)>')).toHaveLength(2); // texto, no HTML
      expect(container.ownerDocument.querySelector('img')).toBeNull();
      // Aprobar vive en la revisión: el pie no repite «Marcar como hecha».
      expect(screen.queryByRole('button', { name: 'Marcar como hecha' })).toBeNull();
    });

    it('con todos los pasos terminados no ofrece «Reanudar» (no queda nada que ejecutar); con pendientes sí', async () => {
      const ok = { id: 's1', orden: 1, agentId: 'claude', rol: 'implementar', modelo: 'sonnet', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const, vueltas: 0, corrigiendo: false, instrucciones: null, estado: 'ok' as const };
      const { user } = await renderBoard([makeCard({ id: 'R1', titulo: 'Terminada', estado: 'revision', pasos: [ok] }), makeCard({ id: 'R2', titulo: 'A medias', estado: 'revision', pasos: [ok, { ...ok, id: 's2', orden: 2, estado: 'fallo' }] })]);
      await user.click(screen.getByRole('button', { name: 'Terminada' }));
      await screen.findByRole('region', { name: 'Revisión de cambios' });
      expect(screen.queryByRole('button', { name: 'Reanudar (conserva lo hecho)' })).toBeNull();
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'A medias' }));
      expect(await screen.findByRole('button', { name: 'Reanudar (conserva lo hecho)' })).toBeInTheDocument();
    });

    it('«Pedir cambios» manda el comentario y cierra el detalle; vacío no se puede mandar', async () => {
      const { user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun()] } } });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      const enviar = within(section).getByRole('button', { name: 'Pedir cambios' });
      expect(enviar).toBeDisabled();
      await user.type(within(section).getByLabelText('Qué cambiar'), 'Faltan los tests del caso vacío.');
      await user.click(enviar);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.calls).toContainEqual({ method: 'POST', path: '/api/v1/tasks/R1/cambios', body: { comentario: 'Faltan los tests del caso vacío.' } });
      expect(await within(column('Encolada')).findByRole('article', { name: 'Para revisar' })).toBeInTheDocument();
    });

    it('«Recordarlo para este proyecto» manda el pedido con la marca; sin tocarlo no viaja', async () => {
      const { user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun()] } } });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      await user.type(within(section).getByLabelText('Qué cambiar'), 'El botón dice «Guardar».');
      await user.click(within(section).getByRole('switch', { name: 'Recordarlo para este proyecto' }));
      await user.click(within(section).getByRole('button', { name: 'Pedir cambios' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.calls).toContainEqual({ method: 'POST', path: '/api/v1/tasks/R1/cambios', body: { comentario: 'El botón dice «Guardar».', recordar: true } });
    });

    it('si el servidor rechaza el pedido, el error queda a la vista y el comentario no se pierde', async () => {
      const { user } = await renderBoard([enRevision()], { failures: { 'POST /api/v1/tasks/R1/cambios': { status: 400, message: 'El agente "claude" del paso 1 no está disponible.' } } });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      expect(await within(section).findByText('Ningún run de esta ejecución cambió archivos.')).toBeInTheDocument();
      await user.type(within(section).getByLabelText('Qué cambiar'), 'otra cosa');
      await user.click(within(section).getByRole('button', { name: 'Pedir cambios' }));
      expect(await within(section).findByRole('alert')).toHaveTextContent('no está disponible');
      expect(within(section).getByLabelText('Qué cambiar')).toHaveValue('otra cosa');
    });

    it('«Aprobar y marcar como hecha» la pasa a Hecha', async () => {
      const { user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun()] } } });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      await user.click(within(section).getByRole('button', { name: 'Aprobar y marcar como hecha' }));
      expect(api.calls).toContainEqual({ method: 'POST', path: '/api/v1/tasks/R1/transition', body: { to: 'hecha' } });
      expect(await within(column('Hecha')).findByRole('article', { name: 'Para revisar' })).toBeInTheDocument();
    });

    const preview = (over: Partial<CommitPreview['repos'][number]> = {}, modo: CommitPreview['modo'] = 'al-aprobar'): CommitPreview => ({
      modo,
      repos: [
        {
          raiz: '/x/projects/Interno/tienda',
          rama: 'hephaestus/para-revisar-r1',
          ramaExiste: false,
          ramaDeLaTarea: false,
          mensaje: 'Para revisar\n\nCambié el botón.',
          autor: 'Persona <persona@example.com>',
          archivos: [
            { ruta: 'src/a.ts', estado: 'M' },
            { ruta: 'src/b.ts', estado: 'A' },
          ],
          ...over,
        },
      ],
      commits: [],
    });
    const withGit = (modo: string) => ({ settings: { ...defaultSettings(), gitCommit: modo } });

    it('al aprobar con git: el diálogo trae rama, mensaje y archivos editables, y commitea solo lo elegido', async () => {
      const { user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun()] } }, commitPreviews: { R1: preview() }, ...withGit('al-aprobar') });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      expect(within(section).getByRole('button', { name: 'Aprobar sin commit' })).toBeInTheDocument();
      await user.click(await within(section).findByRole('button', { name: 'Aprobar y commitear…' }));

      const dialog = await screen.findByRole('dialog', { name: 'Aprobar y commitear en una rama' });
      const rama = await within(dialog).findByLabelText('Rama');
      expect(rama).toHaveValue('hephaestus/para-revisar-r1');
      expect(within(dialog).getByLabelText('Mensaje')).toHaveValue('Para revisar\n\nCambié el botón.');
      expect(within(dialog).getByText('Autor: Persona <persona@example.com>')).toBeInTheDocument();
      await user.clear(rama);
      await user.type(rama, 'feature/boton');
      await user.click(within(dialog).getByRole('checkbox', { name: /src\/b\.ts/ }));
      expect(within(dialog).getByText('Archivos (1 de 2)')).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Commitear y aprobar' }));

      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(api.calls).toContainEqual({
        method: 'POST',
        path: '/api/v1/tasks/R1/commit',
        body: { repos: [{ raiz: '/x/projects/Interno/tienda', rama: 'feature/boton', mensaje: 'Para revisar\n\nCambié el botón.', rutas: ['src/a.ts'] }], aprobar: true },
      });
      expect(await within(column('Hecha')).findByRole('article', { name: 'Para revisar' })).toBeInTheDocument();
    });

    it('no deja confirmar con una rama ajena que ya existe, sin identidad de git, ni sin archivos', async () => {
      const { user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun()] } }, commitPreviews: { R1: preview({ ramaExiste: true }, 'manual') }, ...withGit('manual') });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      const section = await screen.findByRole('region', { name: 'Revisión de cambios' });
      await user.click(await within(section).findByRole('button', { name: 'Commit en rama…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Commit en una rama' });
      const confirmar = within(dialog).getByRole('button', { name: 'Commitear' });
      expect(await within(dialog).findByText(/Esa rama ya existe y no es de esta tarea/)).toBeInTheDocument();
      expect(confirmar).toBeDisabled();
      await user.type(within(dialog).getByLabelText('Rama'), '-2');
      expect(confirmar).toBeEnabled();
      for (const ruta of [/src\/a\.ts/, /src\/b\.ts/]) await user.click(within(dialog).getByRole('checkbox', { name: ruta }));
      expect(confirmar).toBeDisabled();
      expect(within(dialog).getByText('Sin archivos elegidos: este repositorio no se commitea.')).toBeInTheDocument();
    });

    it('sin identidad de git lo avisa y no deja confirmar', async () => {
      const { user } = await renderBoard([enRevision()], { reviews: { R1: { runs: [reviewRun()] } }, commitPreviews: { R1: preview({ autor: null }, 'manual') }, ...withGit('manual') });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      await user.click(await screen.findByRole('button', { name: 'Commit en rama…' }));
      const dialog = await screen.findByRole('dialog', { name: 'Commit en una rama' });
      expect(await within(dialog).findByText(/git no tiene nombre o email/)).toBeInTheDocument();
      expect(within(dialog).getByRole('button', { name: 'Commitear' })).toBeDisabled();
    });

    it('con git apagado no hay botones de commit, y el detalle lista los commits ya hechos', async () => {
      const { user } = await renderBoard([enRevision(), makeCard({ id: 'H1', titulo: 'Ya hecha', estado: 'hecha' })], {
        reviews: { R1: { runs: [reviewRun()] } },
        details: { H1: { commits: [{ id: 'k1', taskId: 'H1', raiz: '/x/projects/Interno/tienda', rama: 'hephaestus/ya-hecha', commit: 'abcdef1234567890'.padEnd(40, '0'), archivos: ['a', 'b'], createdAt: 1 }] } },
        ...withGit(''),
      });
      await user.click(screen.getByRole('button', { name: 'Para revisar' }));
      await screen.findByRole('region', { name: 'Revisión de cambios' });
      expect(screen.queryByRole('button', { name: /commit/i })).toBeNull();
      await user.keyboard('{Escape}');
      await user.click(screen.getByRole('button', { name: 'Ya hecha' }));
      const commits = await screen.findByRole('region', { name: 'Commits' });
      expect(within(commits).getByText('abcdef12')).toBeInTheDocument();
      expect(within(commits).getByText('hephaestus/ya-hecha')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Commit en rama…' })).toBeNull(); // apagado
    });

    it('en Hecha con git activo, el pie ofrece «Commit en rama…» y abre el diálogo', async () => {
      const { user } = await renderBoard([makeCard({ id: 'H1', titulo: 'Ya hecha', estado: 'hecha' })], { commitPreviews: { H1: preview({}, 'manual') }, ...withGit('manual') });
      await user.click(screen.getByRole('button', { name: 'Ya hecha' }));
      await user.click(await screen.findByRole('button', { name: 'Commit en rama…' }));
      expect(await screen.findByRole('dialog', { name: 'Commit en una rama' })).toBeInTheDocument();
    });

    it('fuera de Revisión no hay sección de revisión', async () => {
      const { user } = await renderBoard([makeCard({ titulo: 'En lista', estado: 'lista', revisarCambios: true })]);
      await user.click(screen.getByRole('button', { name: 'En lista' }));
      await screen.findByRole('dialog');
      expect(screen.queryByRole('region', { name: 'Revisión de cambios' })).toBeNull();
    });
  });

  it('Escape cierra el detalle', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Cerrable' })]);
    await user.click(screen.getByRole('button', { name: 'Cerrable' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('BoardPage — vista de lista', () => {
  const cards = () => [
    makeCard({ titulo: 'Horno', estado: 'hecha', updatedAt: 300, ultimoRun: { id: 'r-horno', agentId: 'claude', sessionRef: null, estado: 'ok', costoUsd: 0.25, facturacion: 'api', startedAt: 1_000, endedAt: 66_000, error: null } }),
    makeCard({ titulo: 'Despensa', estado: 'lista', updatedAt: 100 }),
    makeCard({ titulo: 'Taller', estado: 'backlog', updatedAt: 200, proyecto: { id: 'p-blog', nombre: 'blog' }, dominio: projectBlog.dominio }),
  ];
  const titles = () => within(screen.getByRole('region', { name: 'Lista de tareas' })).getAllByRole('row').map((r) => r.getAttribute('aria-label')).filter((label) => label !== null);

  it('el selector de vista cambia a la lista (en el orden de las columnas) y lo recuerda', async () => {
    const { user } = await renderBoard(cards());
    expect(screen.getByRole('button', { name: 'Tablero' })).toHaveAttribute('aria-pressed', 'true');

    await user.click(screen.getByRole('button', { name: 'Listado' }));
    expect(screen.getByRole('button', { name: 'Listado' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('region', { name: 'Tablero kanban' })).toBeNull();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(titles()).toEqual(['Despensa', 'Horno', 'Taller']);
    expect(window.localStorage.getItem(VIEW_STORAGE_KEY)).toBe('lista');

    const row = screen.getByRole('row', { name: 'Horno' });
    expect(within(row).getByText('Hecha')).toBeInTheDocument();
    expect(within(row).getByText(/1m 05s · \$0\.25/)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Ver consola →' })).toBeInTheDocument();
  });

  it('separa por dominio y proyecto, sin columna de proyecto; los grupos se pliegan y se recuerdan', async () => {
    window.localStorage.removeItem('aisd.tablero.listaPlegados');
    const { user } = await renderBoard(cards());
    await user.click(screen.getByRole('button', { name: 'Listado' }));
    const lista = screen.getByRole('region', { name: 'Lista de tareas' });
    expect(within(lista).queryByRole('columnheader', { name: /^Proyecto/ })).toBeNull();
    expect(within(lista).getByRole('button', { name: /tienda/ })).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(lista).getByRole('button', { name: /tienda/ }));
    expect(screen.queryByRole('row', { name: 'Horno' })).toBeNull();
    expect(screen.getByRole('row', { name: 'Taller' })).toBeInTheDocument();
    expect(window.localStorage.getItem('aisd.tablero.listaPlegados')).toContain('p:p-tienda');
    await user.click(within(lista).getByRole('button', { name: new RegExp(projectBlog.dominio!.nombre) }));
    expect(screen.queryByRole('row', { name: 'Taller' })).toBeNull();
    window.localStorage.removeItem('aisd.tablero.listaPlegados');
  });

  it('muestra la descripción junto al título', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Horno', descripcion: 'Revisar la temperatura' })]);
    await user.click(screen.getByRole('button', { name: 'Listado' }));
    expect(within(screen.getByRole('row', { name: 'Horno' })).getByText('Revisar la temperatura')).toBeInTheDocument();
  });

  it('arranca en la vista guardada', async () => {
    window.localStorage.setItem(VIEW_STORAGE_KEY, 'lista');
    api = installFakeApi({ board: cards() });
    renderWithClient(<BoardPage />);
    expect(await screen.findByRole('row', { name: 'Despensa' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Tablero kanban' })).toBeNull();
  });

  it('ordena al hacer clic en las cabeceras', async () => {
    const { user } = await renderBoard(cards());
    await user.click(screen.getByRole('button', { name: 'Listado' }));

    await user.click(screen.getByRole('button', { name: /^Actualizado/ }));
    expect(titles()).toEqual(['Horno', 'Despensa', 'Taller']);
    expect(screen.getByRole('columnheader', { name: /^Actualizado/ })).toHaveAttribute('aria-sort', 'descending');

    await user.click(screen.getByRole('button', { name: /^Estado/ }));
    await user.click(screen.getByRole('button', { name: /^Estado/ }));
    expect(titles()).toEqual(['Horno', 'Despensa', 'Taller']);
  });

  it('respeta los filtros, abre el detalle, tiene el menú de acciones y permite seleccionar', async () => {
    const { user } = await renderBoard(cards());
    await user.click(screen.getByRole('button', { name: 'Listado' }));
    await pickOption(user, 'Filtrar por dominio', 'Interno');
    expect(titles()).toEqual(['Despensa', 'Horno']);

    await user.click(screen.getByRole('switch', { name: 'Seleccionar: Despensa' }));
    expect(screen.getByRole('status')).toHaveTextContent('1 seleccionada');
    expect(screen.getByRole('button', { name: 'Cambiar estado' })).toBeEnabled();

    await user.click(screen.getByRole('button', { name: 'Acciones de Despensa' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Editar', 'Volver al backlog', 'Encolar']);
    await user.click(screen.getByRole('menuitem', { name: 'Volver al backlog' }));
    await waitFor(() => expect(api.calls.some((c) => c.method === 'POST' && c.path.endsWith('/transition') && (c.body as { to?: string } | undefined)?.to === 'backlog')).toBe(true));

    await user.click(within(screen.getByRole('row', { name: 'Horno' })).getByRole('button', { name: 'Horno' }));
    expect(await screen.findByRole('dialog', { name: 'Horno' })).toBeInTheDocument();
  });

  it('con filtros sin coincidencias lo dice', async () => {
    const { user } = await renderBoard(cards());
    await user.click(screen.getByRole('button', { name: 'Listado' }));
    await user.type(screen.getByRole('searchbox'), 'zzz');
    expect(screen.getByText('Ninguna tarea coincide con los filtros.')).toBeInTheDocument();
  });
});

describe('BoardPage — desde un proyecto', () => {
  it('con ?proyecto= arranca filtrado por ese proyecto', async () => {
    installFakeApi({
      board: [makeCard({ titulo: 'Del horno', proyecto: { id: 'p-tienda', nombre: 'tienda' } }), makeCard({ titulo: 'Del blog', proyecto: { id: 'p-blog', nombre: 'blog' } })],
    });
    renderWithClient(<BoardPage proyecto="p-tienda" />);
    expect(await screen.findByRole('article', { name: 'Del horno' })).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Del blog' })).toBeNull();
  });

  it('«Nueva tarea» preselecciona el proyecto filtrado en el tablero', async () => {
    installFakeApi({ board: [makeCard({ titulo: 'Del horno', proyecto: { id: 'p-tienda', nombre: 'tienda' } })] });
    renderWithClient(<BoardPage proyecto="p-tienda" />);
    await screen.findByRole('article', { name: 'Del horno' });
    fireEvent.click(screen.getByRole('button', { name: /Nueva tarea/ }));
    await waitFor(() => expect(screen.getByLabelText('Proyecto')).toHaveValue('tienda'));
  });
});
