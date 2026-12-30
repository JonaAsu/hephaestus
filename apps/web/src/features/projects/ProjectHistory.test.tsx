// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectHistoryItem } from '@aisd/core';
import { installFakeApi, makeCard, makeHistoryItem, projectTienda, type FakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { groupByDay, sortByActivity } from './project-history-model';
import { useLocation } from '../../app/router';
import { pickOption } from '../../test/controls';
import { estadoLabel } from '../board/board-model';
import { ProjectsPage } from './ProjectsPage';

let api: FakeApi;
beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => vi.unstubAllGlobals());

const NOW = new Date(2026, 9, 29, 15, 0).getTime();
const HOUR = 3_600_000;
const horno = { ...projectTienda, id: 'p-horno', nombre: 'horno' };

function Routed() {
  const { params } = useLocation();
  return <ProjectsPage seleccion={params.get('p')} pestana={params.get('tab')} />;
}

async function renderPage(overrides = {}, hash = '#/proyectos') {
  window.location.hash = hash;
  api = installFakeApi(overrides);
  const view = renderWithClient(<Routed />);
  await screen.findByRole('region', { name: 'Interno' });
  return view;
}

/** Una tarjeta del tablero por cada tarea del historial, como en la realidad. */
const cardsFor = (items: ProjectHistoryItem[]) =>
  items.map((i) =>
    makeCard({
      id: i.tarea.id,
      titulo: i.tarea.titulo,
      proyecto: { id: 'p-tienda', nombre: 'tienda' },
      estado: 'hecha',
      ultimoRun: { id: i.run.id, agentId: i.run.agentId, sessionRef: i.run.sessionRef, estado: i.run.estado, costoUsd: null, facturacion: null, startedAt: i.run.startedAt, endedAt: i.run.endedAt, error: i.run.error },
    }),
  );

/** Las tareas de tienda, abiertas por URL. */
async function openTasks(items: ProjectHistoryItem[] = [], overrides = {}) {
  const view = await renderPage({ history: { 'p-tienda': items }, board: cardsFor(items), ...overrides }, '#/proyectos?p=p-tienda&tab=tareas');
  const panel = await screen.findByRole('tabpanel', { name: /^(Tareas|Tasks)/ });
  return { ...view, panel };
}

describe('project-history-model', () => {
  it('sortByActivity: lo ejecutado más recientemente primero; lo que nunca corrió, al final por nombre', () => {
    const projects = [{ id: 'a', nombre: 'zeta' }, { id: 'b', nombre: 'alfa' }, { id: 'c', nombre: 'beta' }, { id: 'd', nombre: 'gamma' }];
    const activity = new Map([['c', { ultimaAt: 100 }], ['d', { ultimaAt: 300 }]]);
    expect(sortByActivity(projects, activity).map((p) => p.nombre)).toEqual(['gamma', 'beta', 'alfa', 'zeta']);
  });

  it('groupByDay: Hoy, Ayer y luego la fecha, conservando el orden (más nuevo primero)', () => {
    const items = [
      makeHistoryItem({ run: { startedAt: NOW - HOUR } }),
      makeHistoryItem({ run: { startedAt: NOW - 2 * HOUR } }),
      makeHistoryItem({ run: { startedAt: NOW - 26 * HOUR } }),
      makeHistoryItem({ run: { startedAt: NOW - 5 * 24 * HOUR } }),
    ];
    const groups = groupByDay(items, NOW);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ['Hoy', 2],
      ['Ayer', 1],
      [expect.stringMatching(/24 de octubre/), 1],
    ]);
  });
});

describe('Proyectos — actividad e historial', () => {
  it('dentro de cada dominio ordena por la ejecución más reciente y dice cuándo fue', async () => {
    await renderPage({
      projects: [projectTienda, horno],
      history: { 'p-horno': [makeHistoryItem({ run: { startedAt: Date.now() - HOUR } }), makeHistoryItem()] },
    });
    const interno = within(screen.getByRole('region', { name: 'Interno' }));
    await waitFor(() => expect(interno.getAllByRole('button', { name: /^(horno|tienda)/ }).map((b) => b.textContent)).toEqual([expect.stringMatching(/^horno/), expect.stringMatching(/^tienda/)]));
    expect(interno.getByRole('button', { name: /^horno/ })).toHaveTextContent('ejecutado hace 1 h');
    expect(interno.getByRole('button', { name: /^tienda/ })).toHaveTextContent('sin ejecuciones');
    // El detalle del primero (horno) dice cuántas hubo.
    expect(within(screen.getByRole('navigation', { name: 'Relacionado con horno' })).getByText(/última ejecución hace 1 h · 2 ejecuciones/)).toBeInTheDocument();
  });

  it('cada tarea se abre y muestra su historial: respuesta, prompt, agente y sesión; solo pide el suyo al abrirla', async () => {
    const horno = makeHistoryItem({ tarea: { titulo: 'Arreglar el horno' }, respuesta: '**Listo**: cambié la junta.', prompt: 'Tarea: Arreglar el horno\n\nCambiá la junta.', run: { sessionRef: 'sesion-del-horno-1234' } });
    const gas = makeHistoryItem({ tarea: { titulo: 'Medir el gas' }, respuesta: null, run: { agentId: 'codex', estado: 'fallo', error: 'tiempo excedido' }, paso: { orden: 2, total: 3, rol: 'revisar' } });
    const vieja = makeHistoryItem({ tarea: { titulo: 'Vieja' }, promptExacto: false, prompt: 'Arreglá la puerta', run: { compactada: true } });
    const { user, panel } = await openTasks([horno, gas, vieja]);

    const toggle = await within(panel).findByRole('button', { name: /Arreglar el horno/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveTextContent('claude'); // la cabecera dice quién
    expect(toggle).toHaveTextContent('sesión sesion-d'); // y en qué sesión
    expect(within(panel).getByRole('button', { name: /Medir el gas/ })).toHaveTextContent('codex');
    expect(within(panel).queryByRole('article')).toBeNull();
    expect(api.find('GET', '/api/v1/projects/p-tienda/historial')).toHaveLength(0);

    await user.click(toggle);
    const ok = await within(panel).findByRole('article', { name: 'Ejecución de claude' });
    expect(within(ok).getByText('Listo').tagName).toBe('STRONG'); // la respuesta se dibuja como Markdown
    expect(within(ok).getByText('Prompt que recibió el agente')).toBeInTheDocument();
    expect(within(ok).getByText(/Cambiá la junta\./)).toBeInTheDocument();
    expect(within(ok).getByRole('link', { name: /sesión sesion-d/ })).toHaveAttribute('href', '#/sesiones?s=sesion-del-horno-1234');
    expect(within(panel).getAllByRole('article')).toHaveLength(1); // solo el de esa tarea
    expect(api.find('GET', '/api/v1/projects/p-tienda/historial').at(-1)!.path).toContain(`taskId=${horno.tarea.id}`);

    await user.click(within(panel).getByRole('button', { name: /Medir el gas/ }));
    const failed = await within(panel).findByRole('article', { name: 'Ejecución de codex' });
    expect(within(failed).getByText('tiempo excedido')).toBeInTheDocument();
    expect(within(failed).getByText(/paso 2 de 3 · revisar/)).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: /Vieja/ }));
    await waitFor(() => expect(within(panel).getAllByRole('article')).toHaveLength(3));
    expect(within(panel).getByText(/el prompt exacto no se guardaba/)).toBeInTheDocument();
    expect(within(panel).getByText(/ya se borró por retención/)).toBeInTheDocument();

    await user.click(toggle);
    expect(within(panel).getAllByRole('article')).toHaveLength(2);
  });

  it('una sesión vinculada se nombra por su título', async () => {
    const item = makeHistoryItem({ tarea: { titulo: 'Con sesión' }, run: { sessionRef: 'ref-larga-0001' } });
    const { panel } = await openTasks([item], { projectSessions: { 'p-tienda': [{ id: 'b1', agentId: 'claude', sessionRef: 'ref-larga-0001', cwd: '/x', titulo: 'Panadería', activo: true, updatedAt: 1 }] } });
    await waitFor(() => expect(within(panel).getByRole('button', { name: /Con sesión/ })).toHaveTextContent('sesión Panadería'));
  });

  it('una tarea sin ejecuciones lo dice al abrirla, y una sin agente también', async () => {
    const { user, panel } = await openTasks([], { board: [makeCard({ titulo: 'Sin correr', proyecto: { id: 'p-tienda', nombre: 'tienda' }, estado: 'lista', paso: null })] });
    const toggle = await within(panel).findByRole('button', { name: /Sin correr/ });
    expect(toggle).toHaveTextContent('sin agente');
    await user.click(toggle);
    expect(await within(panel).findByText('Esta tarea todavía no se ejecutó.')).toBeInTheDocument();
  });

  it('buscar o filtrar pasa a las ejecuciones que coinciden, en el servidor y también de archivadas; al limpiar vuelven las tareas', async () => {
    const items = [makeHistoryItem({ tarea: { titulo: 'Arreglar el horno' } }), makeHistoryItem({ tarea: { titulo: 'Otra' }, prompt: 'Contá la harina', respuesta: 'Hay diez kilos.' }), makeHistoryItem({ tarea: { titulo: 'Horno viejo', archivada: true } })];
    const { user, panel } = await openTasks(items.slice(0, 2), { history: { 'p-tienda': items } });
    await within(panel).findByRole('button', { name: /Otra/ });
    expect(within(panel).queryByRole('article')).toBeNull();

    const search = within(panel).getByRole('searchbox', { name: 'Buscar en el historial' });
    await user.type(search, 'horno');
    await waitFor(() => expect(within(panel).queryByRole('article', { name: 'Otra' })).toBeNull());
    const viejo = await within(panel).findByRole('article', { name: 'Horno viejo' });
    expect(within(viejo).getByText('archivada')).toBeInTheDocument();
    expect(within(panel).getByRole('article', { name: 'Arreglar el horno' })).toBeInTheDocument();
    expect(within(panel).queryByRole('button', { name: /^Otra/ })).toBeNull();
    expect(api.find('GET', '/api/v1/projects/p-tienda/historial').at(-1)!.path).toContain('texto=horno');

    await user.clear(search);
    expect(await within(panel).findByRole('button', { name: /Otra/ })).toBeInTheDocument();

    await pickOption(user, 'Estado de la ejecución', estadoLabel('fallo'));
    await waitFor(() => expect(api.find('GET', '/api/v1/projects/p-tienda/historial').at(-1)!.path).toMatch(/estado=/));
    expect(await within(panel).findByText('Nada en el historial coincide con esa búsqueda.')).toBeInTheDocument();
    await pickOption(user, 'Estado de la ejecución', 'Todos los estados');
    await user.click(within(panel).getByRole('button', { name: '7 días' }));
    await waitFor(() => expect(api.find('GET', '/api/v1/projects/p-tienda/historial').at(-1)!.path).toMatch(/desde=\d+/));
  });

  it('«Ver consola →» abre la consola en un panel sin salir de Proyectos', async () => {
    const item = makeHistoryItem({ tarea: { titulo: 'Arreglar el horno' } });
    const { user, panel } = await openTasks([item]);
    await user.click(await within(panel).findByRole('button', { name: /^Arreglar el horno/ }));
    await user.click(await within(panel).findByRole('button', { name: /Ver consola.*Arreglar el horno/ }));
    const drawer = await screen.findByRole('dialog', { name: 'Consola de la ejecución' });
    expect(window.location.hash).toBe('#/proyectos?p=p-tienda&tab=tareas'); // no se fue de la pantalla
    await user.click(within(drawer).getByRole('button', { name: 'Abrir en Ejecuciones →' }));
    expect(window.location.hash).toBe(`#/ejecuciones?run=${item.run.id}`);
  });

  it('una respuesta larga se recorta hasta pedirla completa y la vista compacta solo deja dos líneas', async () => {
    const { user, panel } = await openTasks([makeHistoryItem({ tarea: { titulo: 'Larga' }, respuesta: 'x'.repeat(2_000) })]);
    await user.click(await within(panel).findByRole('button', { name: /^Larga/ }));
    await user.click(await within(panel).findByRole('button', { name: 'Ver la respuesta completa' }));
    expect(within(panel).getByRole('button', { name: 'Ver menos' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Vista compacta' }));
    expect(within(panel).queryByText('Respuesta final')).toBeNull();
  });

  it('una tarea con muchas ejecuciones pagina con «Cargar más» pidiendo solo la página siguiente', async () => {
    const tarea = { id: 'ht-muchas', titulo: 'Muchas' };
    const many = Array.from({ length: 25 }, () => makeHistoryItem({ tarea }));
    const { user, panel } = await openTasks(many.slice(0, 1), { history: { 'p-tienda': many } });
    await user.click(await within(panel).findByRole('button', { name: /^Muchas/ }));
    expect(await within(panel).findAllByRole('article')).toHaveLength(20);
    await user.click(within(panel).getByRole('button', { name: 'Cargar más (20 de 25)' }));
    await waitFor(() => expect(within(panel).getAllByRole('article')).toHaveLength(25));
    const last = api.find('GET', '/api/v1/projects/p-tienda/historial').at(-1)!.path;
    expect(last).toContain('offset=20');
    expect(last).toContain('limit=20');
    expect(last).toContain('taskId=ht-muchas');
  });

  it('las archivadas se piden al abrir su sección y también se pliegan con su historial', async () => {
    const item = makeHistoryItem({ tarea: { id: 'ta-1', titulo: 'Guardada', archivada: true } });
    const { user, panel } = await openTasks([], { history: { 'p-tienda': [item] }, archived: [makeCard({ id: 'ta-1', titulo: 'Guardada', proyecto: { id: 'p-tienda', nombre: 'tienda' }, estado: 'hecha' })] });
    await within(panel).findByText('No hay tareas en el tablero.');
    expect(api.calls.some((c) => c.path.startsWith('/api/v1/archive'))).toBe(false);
    await user.click(within(panel).getByText('Archivadas'));
    await user.click(await within(panel).findByRole('button', { name: /Guardada/ }));
    expect(await within(panel).findByRole('article', { name: 'Ejecución de claude' })).toBeInTheDocument();
  });
});

describe('Proyectos — Sesiones y políticas', () => {
  it('las dos conviven en la misma pestaña; un enlace viejo a Políticas lleva ahí', async () => {
    await renderPage({}, '#/proyectos?p=p-tienda&tab=politicas');
    const panel = await screen.findByRole('tabpanel', { name: 'Sesiones y políticas' });
    expect(within(panel).getByRole('region', { name: 'Sesiones' })).toBeInTheDocument();
    expect(within(panel).getByRole('region', { name: 'Políticas' })).toBeInTheDocument();
    expect(await within(panel).findByRole('form', { name: 'Nueva política del proyecto' })).toBeInTheDocument();
    expect(within(screen.getByRole('tablist')).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Resumen', 'Tareas',
      'Sesiones y políticas', 'Componentes']);
  });

  it('las lecciones del proyecto se listan, se agregan y se borran', async () => {
    const { user } = await renderPage({ lessons: { 'p-tienda': [{ id: 'l-0', texto: 'Los tests van junto al archivo.', origen: 'revision', taskId: 't1', createdAt: 1 }] } }, '#/proyectos?p=p-tienda&tab=sesiones');
    const region = await screen.findByRole('region', { name: 'Lecciones' });
    expect(await within(region).findByText('Los tests van junto al archivo.')).toBeInTheDocument();
    expect(within(region).getByText(/de una revisión/)).toBeInTheDocument();

    await user.type(within(region).getByRole('textbox', { name: 'Nueva lección' }), 'Los botones dicen «Guardar».');
    await user.click(within(region).getByRole('button', { name: 'Agregar lección' }));
    expect(await within(region).findByText('Los botones dicen «Guardar».')).toBeInTheDocument();
    expect(api.calls).toContainEqual({ method: 'POST', path: '/api/v1/projects/p-tienda/lecciones', body: { texto: 'Los botones dicen «Guardar».' } });

    await user.click(within(region).getByRole('button', { name: 'Borrar la lección: Los tests van junto al archivo.' }));
    await waitFor(() => expect(within(region).queryByText('Los tests van junto al archivo.')).toBeNull());
  });
});

describe('Proyectos — tareas e historial en inglés', () => {
  useEnglish();
  it('todo el historial y la actividad salen en inglés', async () => {
    const items = [makeHistoryItem({ tarea: { titulo: 'Horno' }, run: { compactada: true, sessionRef: 'sesion-1234567' } }), makeHistoryItem({ tarea: { titulo: 'Otra' }, promptExacto: false, respuesta: null, run: { estado: 'corriendo', endedAt: null } })];
    const { user, panel } = await openTasks(items);
    expect(screen.getByText(/last run .* · 2 runs/)).toBeInTheDocument();
    await user.click(await within(panel).findByRole('button', { name: /^Horno/ }));
    await user.click(within(panel).getByRole('button', { name: /^Otra/ }));
    await waitFor(() => expect(within(panel).getAllByRole('article', { name: 'Run by claude' })).toHaveLength(2));
    expect(within(panel).getAllByText('Final answer')).toHaveLength(2);
    expect(within(panel).getByText(/Task request \(the exact prompt was not stored/)).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: /session sesion-/ })).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});

describe('Proyectos — cambios de una ejecución', () => {
  it('muestra los cambios y el diff sin ir a la consola; en una compactada o en curso no los pide', async () => {
    const conCambios = makeHistoryItem({ tarea: { titulo: 'Con cambios' } });
    const compactada = makeHistoryItem({ tarea: { titulo: 'Compactada' }, run: { compactada: true } });
    const enCurso = makeHistoryItem({ tarea: { titulo: 'En curso' }, run: { estado: 'corriendo', endedAt: null } });
    const { user, panel } = await openTasks([conCambios, compactada, enCurso], {
      changes: {
        [conCambios.run.id]: {
          cambios: { repos: [{ raiz: '/x', lineas: 3, archivos: [{ ruta: 'horno.ts', estado: 'M' }] }], sinRepo: [], rutaDiff: null },
          diff: 'diff --git a/horno.ts b/horno.ts\n--- a/horno.ts\n+++ b/horno.ts\n@@ -1 +1 @@\n-viejo\n+nuevo\n',
          truncado: false,
        },
      },
    });
    await user.click(await within(panel).findByRole('button', { name: /^Con cambios/ }));
    const cambios = await within(panel).findByRole('region', { name: 'Cambios del run' });
    expect(cambios).toHaveTextContent('horno.ts');
    expect(within(cambios).getByText('Ver diff').closest('details')!.open).toBe(true); // abierto: es lo que se vino a ver
    expect(within(cambios).getByText('+nuevo')).toBeInTheDocument();

    await user.click(within(panel).getByRole('button', { name: /^Compactada/ }));
    await user.click(within(panel).getByRole('button', { name: /^En curso/ }));
    await waitFor(() => expect(within(panel).getAllByRole('article')).toHaveLength(3));
    const pedidos = api.calls.filter((c) => c.path.includes('/changes'));
    expect(pedidos.some((c) => c.path.includes(compactada.run.id))).toBe(false);
    expect(pedidos.some((c) => c.path.includes(enCurso.run.id))).toBe(false);
  });

  it('si no hay cambios registrados lo explica en vez de no mostrar nada', async () => {
    const vieja = makeHistoryItem({ tarea: { titulo: 'Sin repo' } });
    const { user, panel } = await openTasks([vieja], { changes: { [vieja.run.id]: { cambios: { repos: [], rutaDiff: null }, diff: null, truncado: false } } });
    await user.click(await within(panel).findByRole('button', { name: /^Sin repo/ }));
    expect(await within(panel).findByText(/la carpeta todavía no era un repositorio git/)).toBeInTheDocument();
  });

  it('la respuesta no muestra el bloque de sugerencias: van aparte, para crearlas', async () => {
    const item = makeHistoryItem({ tarea: { titulo: 'Con pasos' }, respuesta: 'Listo el pan.\n\n```sugerencias\n[{"titulo":"Medir el gas","descripcion":"Falta."}]\n```' });
    const { user, panel } = await openTasks([item]);
    await user.click(await within(panel).findByRole('button', { name: /^Con pasos/ }));
    const sugerencias = await within(panel).findByRole('region', { name: 'Pasos siguientes sugeridos' });
    expect(within(sugerencias).getByText('Medir el gas')).toBeInTheDocument();
    expect(within(panel).getByText('Listo el pan.')).toBeInTheDocument();
    expect(within(panel).queryByText(/```sugerencias/)).toBeNull();
  });

  it('si la tarea tiene apagados los pasos siguientes, no se ofrecen aunque la respuesta los traiga (y el bloque no se muestra)', async () => {
    const item = makeHistoryItem({ tarea: { titulo: 'Sin pasos', pedirSugerencias: false }, respuesta: 'Listo el pan.\n\n```sugerencias\n[{"titulo":"Medir el gas","descripcion":"Falta."}]\n```' });
    const { user, panel } = await openTasks([item]);
    await user.click(await within(panel).findByRole('button', { name: /^Sin pasos/ }));
    expect(await within(panel).findByText('Listo el pan.')).toBeInTheDocument();
    expect(within(panel).queryByRole('region', { name: 'Pasos siguientes sugeridos' })).toBeNull();
    expect(within(panel).queryByText(/```sugerencias/)).toBeNull();
  });

  it('dentro de cada estado, lo último primero', async () => {
    const vieja = makeHistoryItem({ tarea: { titulo: 'Vieja' }, run: { startedAt: 1_000 } });
    const nueva = makeHistoryItem({ tarea: { titulo: 'Nueva' }, run: { startedAt: 9_000 } });
    const { panel } = await openTasks([vieja, nueva]);
    const hechas = await within(panel).findByRole('region', { name: 'Hecha' });
    expect(within(hechas).getAllByRole('button').map((b) => b.textContent)).toEqual([expect.stringContaining('Nueva'), expect.stringContaining('Vieja')]);
  });
});
