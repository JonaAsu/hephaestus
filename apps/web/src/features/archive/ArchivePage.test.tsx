// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard, type FakeApi } from '../../test/fake-api';
import { optionsOf, pickOption } from '../../test/controls';
import { renderWithClient } from '../../test/render';
import { ArchivePage } from './ArchivePage';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

const archived = (titulo: string, extra = {}) => makeCard({ titulo, estado: 'hecha', ...extra });

async function renderArchive(items = [archived('Deploy viejo')], overrides = {}) {
  api = installFakeApi({ archived: items, ...overrides });
  const view = renderWithClient(<ArchivePage />);
  if (items.length > 0) await screen.findByRole('article', { name: items[0]!.titulo });
  return view;
}

describe('ArchivePage', () => {
  it('lista las archivadas con proyecto, cuándo se archivaron y el total', async () => {
    await renderArchive([archived('Deploy viejo', { descripcion: 'subir a prod' }), archived('Refactor')]);
    expect(screen.getAllByText(/2 archivadas/)).toHaveLength(2); // el total del encabezado y el de la sección
    const card = screen.getByRole('article', { name: 'Deploy viejo' });
    expect(within(card).getByText('subir a prod')).toBeInTheDocument();
    expect(within(card).getByText(/archivada/)).toBeInTheDocument();
    // El proyecto lo dice el encabezado de su sección (agrupado por defecto), con cuántas tiene.
    const section = screen.getByRole('region', { name: 'Proyecto tienda' });
    expect(within(section).getByText('tienda')).toBeInTheDocument();
    expect(within(section).getByText(/2 archivadas/)).toBeInTheDocument();
    expect(within(section).getByRole('article', { name: 'Deploy viejo' })).toBeInTheDocument();
  });

  it('separa por proyecto como el tablero y se puede desagrupar (entonces cada tarea muestra su proyecto)', async () => {
    const blog = { proyecto: { id: 'p-blog', nombre: 'blog' } };
    const { user } = await renderArchive([archived('T1'), archived('B1', blog), archived('T2'), archived('B2', blog)]);
    const tienda = screen.getByRole('region', { name: 'Proyecto tienda' });
    const blogSection = screen.getByRole('region', { name: 'Proyecto blog' });
    expect(within(tienda).getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['T1', 'T2']);
    expect(within(blogSection).getAllByRole('article').map((a) => a.getAttribute('aria-label'))).toEqual(['B1', 'B2']);

    await user.click(screen.getByRole('switch', { name: 'Agrupar por proyecto' }));
    expect(screen.queryByRole('region', { name: /^Proyecto / })).toBeNull();
    expect(within(screen.getByRole('article', { name: 'B1' })).getByText('blog')).toBeInTheDocument();
  });

  it('filtra por dominio con un selector, como el tablero: lo pide al servidor y vuelve a todos', async () => {
    const trabajo = { dominio: { id: 'd-personal', nombre: 'Personal', color: '#c9a6ff' }, proyecto: { id: 'p-api', nombre: 'api' } };
    const { user } = await renderArchive([archived('Interna'), archived('Laboral', trabajo)]);
    expect(screen.queryByRole('group', { name: 'Filtrar por dominio' })).toBeNull();
    expect(await optionsOf(user, 'Filtrar por dominio')).toEqual(['Todos los dominios', 'Interno', 'Personal']);
    await user.keyboard('{Escape}');

    await pickOption(user, 'Filtrar por dominio', 'Personal');
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Interna' })).toBeNull());
    expect(screen.getByRole('article', { name: 'Laboral' })).toBeInTheDocument();
    expect(api.find('GET', '/api/v1/archive').at(-1)!.path).toContain('dominioId=d-personal');

    await pickOption(user, 'Filtrar por dominio', 'Todos los dominios');
    await waitFor(() => expect(screen.getByRole('article', { name: 'Interna' })).toBeInTheDocument());
  });

  it('cambiar de dominio suelta el proyecto elegido (podía ser de otro dominio)', async () => {
    const trabajo = { dominio: { id: 'd-personal', nombre: 'Personal', color: '#c9a6ff' }, proyecto: { id: 'p-api', nombre: 'api' } };
    const { user } = await renderArchive([archived('Interna'), archived('Laboral', trabajo)]);
    await user.click(screen.getByRole('combobox', { name: 'Filtrar por proyecto' }));
    await user.click(screen.getByRole('option', { name: /^tienda/ }));
    await waitFor(() => expect(api.find('GET', '/api/v1/archive').at(-1)!.path).toContain('projectId=p-tienda'));
    await pickOption(user, 'Filtrar por dominio', 'Personal');
    await waitFor(() => expect(screen.getByRole('article', { name: 'Laboral' })).toBeInTheDocument());
    expect(api.find('GET', '/api/v1/archive').at(-1)!.path).not.toContain('projectId=p-tienda');
  });

  it('el selector de proyecto ofrece solo los que tienen archivadas, con su dominio y cuántas', async () => {
    const { user } = await renderArchive([archived('T1'), archived('T2')]);
    await user.click(screen.getByRole('combobox', { name: 'Filtrar por proyecto' }));
    const options = within(screen.getByRole('listbox', { name: 'Filtrar por proyecto' })).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(['Todos los proyectos', 'tiendaInterno · 2']);
  });

  it('«Ver consola →» abre la respuesta del último run, como en el tablero; sin runs no hay enlace', async () => {
    const run = { id: 'run-77', estado: 'ok' as const, costoUsd: 0.1, startedAt: 1, endedAt: 2, error: null };
    const { user } = await renderArchive([archived('Con respuesta', { ultimoRun: run }), archived('Sin ejecuciones')]);
    expect(within(screen.getByRole('article', { name: 'Sin ejecuciones' })).queryByRole('button', { name: /Ver consola/ })).toBeNull();
    await user.click(within(screen.getByRole('article', { name: 'Con respuesta' })).getByRole('button', { name: /Ver consola.*de Con respuesta/ }));
    expect(window.location.hash).toBe('#/ejecuciones?run=run-77');
  });

  it('busca por texto contra el servidor (no filtra en memoria)', async () => {
    const { user } = await renderArchive([archived('Deploy viejo'), archived('Refactor')]);
    await user.type(screen.getByRole('searchbox', { name: 'Buscar en el archivo' }), 'refac');
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Deploy viejo' })).toBeNull());
    expect(screen.getByRole('article', { name: 'Refactor' })).toBeInTheDocument();
    const last = api.find('GET', '/api/v1/archive').at(-1)!;
    expect(last.path).toContain('texto=refac');
  });

  it('filtra por proyecto con el buscador de proyectos', async () => {
    const { user } = await renderArchive([
      archived('De tienda'),
      archived('De blog', { proyecto: { id: 'p-blog', nombre: 'blog' } }),
    ]);
    await user.click(screen.getByRole('combobox', { name: 'Filtrar por proyecto' }));
    await user.click(screen.getByRole('option', { name: /^blog/ }));
    await waitFor(() => expect(screen.queryByRole('article', { name: 'De tienda' })).toBeNull());
    expect(screen.getByRole('article', { name: 'De blog' })).toBeInTheDocument();
  });

  it('Desarchivar la saca de la lista (vuelve al tablero)', async () => {
    const items = [archived('Volver')];
    const { user } = await renderArchive(items);
    await user.click(screen.getByRole('button', { name: 'Desarchivar' }));
    await waitFor(() => expect(api.find('POST', `/api/v1/tasks/${items[0]!.id}/unarchive`)).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Volver' })).toBeNull());
    expect(screen.getByText(/0 archivadas/)).toBeInTheDocument();
  });

  it('pagina: muestra "Cargar más" cuando hay más que el límite y pide más al servidor', async () => {
    const muchos = Array.from({ length: 60 }, (_, i) => archived(`Tarea archivada ${i + 1}`));
    const { user } = await renderArchive(muchos);
    expect(screen.getAllByRole('article')).toHaveLength(50);

    await user.click(screen.getByRole('button', { name: /Cargar más \(50 de 60\)/ }));
    await waitFor(() => expect(screen.getAllByRole('article')).toHaveLength(60));
    expect(screen.queryByRole('button', { name: /Cargar más/ })).toBeNull();
  });

  it('vacío lo explica, y distingue "sin archivadas" de "el filtro no matchea"', async () => {
    api = installFakeApi({ archived: [] });
    const { user } = renderWithClient(<ArchivePage />);
    expect(await screen.findByText(/No hay tareas archivadas/)).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Buscar en el archivo' }), 'zzz');
    expect(await screen.findByText(/Nada en el archivo coincide/)).toBeInTheDocument();
  });
});

describe('ArchivePage — desde un proyecto', () => {
  it('con ?proyecto= arranca filtrada por ese proyecto', async () => {
    api = installFakeApi({ archived: [archived('Deploy viejo')] });
    renderWithClient(<ArchivePage proyecto="p-tienda" />);
    await waitFor(() => expect(api.calls.some((c) => c.path.startsWith('/api/v1/archive') && c.path.includes('projectId=p-tienda'))).toBe(true));
  });
});
