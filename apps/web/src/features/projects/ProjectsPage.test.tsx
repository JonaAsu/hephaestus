// @vitest-environment jsdom
import { pickOption } from '../../test/controls';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocation } from '../../app/router';
import { installFakeApi, makeCard, makeHistoryItem, projectTienda, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { ProjectsPage } from './ProjectsPage';

let api: FakeApi;
beforeEach(() => {
  window.location.hash = '#/proyectos';
});
afterEach(() => vi.unstubAllGlobals());

/** Como en la app: el proyecto y la pestaña salen de la URL. */
function Routed() {
  const { params } = useLocation();
  return <ProjectsPage seleccion={params.get('p')} pestana={params.get('tab')} />;
}

async function renderPage(overrides = {}) {
  api = installFakeApi(overrides);
  const view = renderWithClient(<Routed />);
  await screen.findByRole('region', { name: 'Interno' });
  return view;
}

const domain = (name: string) => screen.getByRole('region', { name });
const row = (name: string) => screen.getByRole('button', { name: new RegExp(`^${name}\\b`) });
const detail = (name: string) => screen.getAllByRole('region', { name }).find((r) => r.tagName === 'SECTION' && r.querySelector('[role=tablist]') !== null)!;

describe('Proyectos — lista y detalle', () => {
  it('lista dominios y proyectos; sin elegir, el detalle muestra el primero con sus pestañas', async () => {
    await renderPage();
    expect(screen.getByText(/se guardan en/)).toHaveTextContent('seeds.json');
    expect(within(domain('Interno')).getByRole('button', { name: /^tienda/ })).toBeInTheDocument();
    expect(within(domain('Personal')).getByRole('button', { name: /^blog/ })).toBeInTheDocument();
    const tabs = within(detail('tienda')).getAllByRole('tab').map((tab) => tab.textContent);
    expect(tabs).toEqual(['Resumen', 'Tareas',
      'Sesiones y políticas', 'Componentes']);
    expect(row('tienda')).toHaveAttribute('aria-current', 'true');
  });

  it('los tokens del resumen usan el mismo formato que Informes y la consola', async () => {
    await renderPage({ history: { 'p-tienda': [makeHistoryItem({ run: { tokensIn: 12_345, tokensOut: 2_500, startedAt: Date.now() - 3_600_000 } })] } });
    await waitFor(() => expect(within(detail('tienda').querySelector('dl')!).getByText('12 k → 2.5 k')).toBeInTheDocument());
  });

  it('elegir un proyecto y una pestaña queda en la URL (se puede enlazar y volver)', async () => {
    const { user } = await renderPage();
    await user.click(row('blog'));
    expect(window.location.hash).toBe('#/proyectos?p=p-blog');
    await user.click(within(detail('blog')).getByRole('tab', { name: 'Componentes' }));
    expect(window.location.hash).toBe('#/proyectos?p=p-blog&tab=componentes');
    expect(within(detail('blog')).getByRole('tab', { name: 'Componentes' })).toHaveAttribute('aria-selected', 'true');
    // En el celular el detalle reemplaza a la lista: el enlace para volver lleva a la lista (sin proyecto en la URL).
    expect(within(detail('blog')).getByRole('link', { name: '← Proyectos' })).toHaveAttribute('href', '#/proyectos');
  });

  it('el buscador filtra (sin acentos, también por carpeta) y «/» lo enfoca; ↓ recorre los proyectos', async () => {
    const { user } = await renderPage();
    await user.click(document.body);
    await user.keyboard('/');
    const search = screen.getByRole('searchbox', { name: 'Buscar proyectos' });
    expect(search).toHaveFocus();
    await user.type(search, 'BLOG');
    expect(screen.queryByRole('region', { name: 'Interno' })).toBeNull();
    await user.clear(search);
    await user.keyboard('{ArrowDown}');
    expect(window.location.hash).toBe('#/proyectos?p=p-tienda');
  });

  it('el buscador de dominio filtra y los dominios se pliegan', async () => {
    const { user } = await renderPage();
    await pickOption(user, 'Filtrar por dominio', 'Personal');
    expect(screen.queryByRole('region', { name: 'Interno' })).toBeNull();
    await pickOption(user, 'Filtrar por dominio', 'Todos los dominios');
    await user.click(within(domain('Interno')).getByRole('button', { name: /Interno/, expanded: true }));
    expect(within(domain('Interno')).queryByRole('button', { name: /^tienda/ })).toBeNull();
  });

  it('marca con ⚠ los proyectos sin componentes o con carpetas que no existen', async () => {
    const { projectTienda } = await import('../../test/fake-api');
    const missing = structuredClone(projectTienda);
    missing.componentes[0]!.cwd = '/Volumes/missing/api';
    await renderPage({ projects: [missing] });
    expect(within(row('tienda')).getByRole('img', { name: /no existe en esta máquina/ })).toBeInTheDocument();
  });

  it('los accesos llevan al tablero, a las sesiones y al archivo filtrados por el proyecto', async () => {
    await renderPage({ board: [makeCard({ proyecto: { id: 'p-tienda', nombre: 'tienda' }, estado: 'lista' })] });
    const related = within(detail('tienda')).getByRole('navigation', { name: 'Relacionado con tienda' });
    expect(within(related).getByRole('link', { name: '1 tarea en el tablero →' })).toHaveAttribute('href', '#/tablero?proyecto=p-tienda');
    expect(within(related).getByRole('link', { name: /sesiones? vinculadas? →/ })).toHaveAttribute('href', '#/sesiones?proyecto=p-tienda');
    expect(within(related).getByRole('link', { name: 'Archivo →' })).toHaveAttribute('href', '#/archivo?proyecto=p-tienda');
  });
});

describe('Proyectos — edición en el lugar', () => {
  it('el nombre y la descripción se editan sin diálogo: Enter guarda, Escape descarta', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Editar: Nombre del proyecto' }));
    const input = screen.getByRole('textbox', { name: 'Nombre del proyecto' });
    await user.type(input, '-x{Escape}');
    expect(api.find('PATCH', '/api/v1/projects/p-tienda')).toHaveLength(0);

    await user.click(screen.getByRole('button', { name: 'Editar: Nombre del proyecto' }));
    await user.clear(screen.getByRole('textbox', { name: 'Nombre del proyecto' }));
    await user.type(screen.getByRole('textbox', { name: 'Nombre del proyecto' }), 'tienda-2{Enter}');
    await waitFor(() => expect(api.find('PATCH', '/api/v1/projects/p-tienda')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/projects/p-tienda')[0]!.body).toEqual({ nombre: 'tienda-2' });
    expect(await screen.findByRole('status')).toHaveTextContent('Proyecto guardado.');
  });

  it('un nombre vacío no se guarda', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: 'Editar: Nombre del proyecto' }));
    await user.clear(screen.getByRole('textbox', { name: 'Nombre del proyecto' }));
    await user.keyboard('{Enter}');
    expect(api.find('PATCH', '/api/v1/projects/p-tienda')).toHaveLength(0);
  });

  it('mover de dominio desde el encabezado manda domainId', async () => {
    const { user } = await renderPage();
    await pickOption(user, 'Dominio del proyecto', 'Personal');
    await waitFor(() => expect(api.find('PATCH', '/api/v1/projects/p-tienda')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/projects/p-tienda')[0]!.body).toEqual({ domainId: 'd-personal' });
    expect(await screen.findByRole('status')).toHaveTextContent('Proyecto movido a Personal.');
  });

  it('un error al guardar se muestra y queda hasta cerrarlo', async () => {
    const { user } = await renderPage({ failures: { 'PATCH /api/v1/projects/p-tienda': { status: 409, message: '"Interno" ya tiene un proyecto "blog".' } } });
    await user.click(screen.getByRole('button', { name: 'Editar: Nombre del proyecto' }));
    await user.clear(screen.getByRole('textbox', { name: 'Nombre del proyecto' }));
    await user.type(screen.getByRole('textbox', { name: 'Nombre del proyecto' }), 'blog{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('ya tiene un proyecto');
  });
});

describe('Proyectos — componentes', () => {
  it('se editan en la misma fila (Escape cancela) y se agregan con el diálogo', async () => {
    const { user } = await renderPage();
    await user.click(within(detail('tienda')).getByRole('tab', { name: 'Componentes' }));
    await user.click(screen.getByRole('button', { name: 'Detalle de api-tienda' }));
    await user.click(screen.getByRole('button', { name: 'Editar componente api-tienda' }));
    const form = screen.getByRole('form', { name: 'Editar componente api-tienda' });
    await user.clear(within(form).getByLabelText(/Carpeta/));
    await user.type(within(form).getByLabelText(/Carpeta/), '/Users/x/otra');
    await user.click(within(form).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/components/c-api')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/components/c-api')[0]!.body).toMatchObject({ cwd: '/Users/x/otra', tipo: 'api', nombre: 'api-tienda' });

    await user.click(within(detail('tienda')).getByRole('button', { name: '+ Componente' }));
    const dialog = screen.getByRole('dialog', { name: 'Nuevo componente en tienda' });
    const crear = within(dialog).getByRole('button', { name: 'Crear' });
    await user.type(within(dialog).getByLabelText('Nombre'), 'front-tienda');
    expect(crear).toBeDisabled(); // falta la carpeta
    await pickOption(user, 'Tipo', 'Front');
    await user.type(within(dialog).getByLabelText(/Carpeta/), '/Users/x/front');
    await user.click(crear);
    await waitFor(() => expect(api.find('POST', '/api/v1/projects/p-tienda/components')).toHaveLength(1));
  });

  it('la lista de proyectos se pliega como el menú y lo recuerda', async () => {
    window.localStorage.removeItem('aisd.proyectos.listaPlegada');
    api = installFakeApi();
    const { user } = renderWithClient(<ProjectsPage seleccion="p-tienda" pestana="resumen" />);
    await user.click(await screen.findByRole('button', { name: 'Ocultar la lista de proyectos' }));
    const mostrar = screen.getByRole('button', { name: 'Mostrar la lista de proyectos' });
    expect(window.localStorage.getItem('aisd.proyectos.listaPlegada')).toBe('true');
    await user.click(mostrar);
    expect(screen.getByRole('button', { name: 'Ocultar la lista de proyectos' })).toBeInTheDocument();
    expect(window.localStorage.getItem('aisd.proyectos.listaPlegada')).toBe('false');
  });

  it('borrar un componente aclara que la carpeta en disco no se toca', async () => {
    const { user } = await renderPage();
    await user.click(within(detail('tienda')).getByRole('tab', { name: 'Componentes' }));
    await user.click(screen.getByRole('button', { name: 'Detalle de api-tienda' }));
    await user.click(screen.getByRole('button', { name: 'Borrar componente api-tienda' }));
    expect(screen.getByRole('dialog', { name: 'Borrar componente' })).toHaveTextContent('La carpeta en disco no se toca');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Borrar' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/components/c-api')).toHaveLength(1));
  });
});

describe('Proyectos — altas y bajas', () => {
  it('crea un dominio con su color y un proyecto desde el menú del dominio; el nuevo queda elegido en Componentes', async () => {
    const { user } = await renderPage();
    await user.click(screen.getByRole('button', { name: '+ Dominio' }));
    const dialog = screen.getByRole('dialog', { name: 'Nuevo dominio' });
    await user.type(within(dialog).getByLabelText('Nombre'), 'Taller');
    fireEvent.change(within(dialog).getByLabelText('Color (hex)'), { target: { value: '#112233' } });
    await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/domains')[0]?.body).toEqual({ nombre: 'Taller', color: '#112233' }));

    await user.click(within(domain('Interno')).getByRole('button', { name: 'Acciones del dominio Interno' }));
    await user.click(screen.getByRole('menuitem', { name: '+ Proyecto' }));
    const nuevo = screen.getByRole('dialog', { name: 'Nuevo proyecto en Interno' });
    await user.type(within(nuevo).getByLabelText('Nombre'), 'nuevo');
    await user.click(within(nuevo).getByRole('button', { name: 'Crear' }));
    await waitFor(() => expect(window.location.hash).toMatch(/^#\/proyectos\?p=p-nuevo-\d+&tab=componentes$/));
    expect(await screen.findByRole('status')).toHaveTextContent(/agregale un componente/);
  });

  it('desde el encabezado: con varios dominios se elige en cuál nace el proyecto', async () => {
    const { user } = await renderPage();
    expect(screen.queryByRole('button', { name: '+ Proyecto' })).toBeNull(); // con 2 dominios es un selector, no un botón
    await pickOption(user, 'Nuevo proyecto en un dominio', 'Personal');
    const nuevo = await screen.findByRole('dialog', { name: 'Nuevo proyecto en Personal' });
    await user.type(within(nuevo).getByLabelText('Nombre'), 'agenda');
    await user.click(within(nuevo).getByRole('button', { name: 'Crear' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/projects')[0]?.body).toMatchObject({ nombre: 'agenda' }));
  });

  it('desde el encabezado: con un solo dominio «+ Proyecto» es un botón directo', async () => {
    api = installFakeApi({ projects: [structuredClone(projectTienda)] });
    const { user } = renderWithClient(<Routed />);
    await screen.findByRole('region', { name: 'Interno' });
    expect(screen.queryByRole('combobox', { name: 'Nuevo proyecto en un dominio' })).toBeNull();
    await user.click(screen.getByRole('button', { name: '+ Proyecto' }));
    expect(await screen.findByRole('dialog', { name: 'Nuevo proyecto en Interno' })).toBeInTheDocument();
  });

  it('borrar un proyecto dice el alcance exacto y recién al confirmar borra; con tareas activas no se puede', async () => {
    const { user } = await renderPage({
      board: [makeCard({ proyecto: { id: 'p-tienda', nombre: 'tienda' }, estado: 'lista' }), makeCard({ proyecto: { id: 'p-blog', nombre: 'blog' }, estado: 'ejecutando' })],
    });
    await user.click(screen.getByRole('button', { name: 'Más acciones de tienda' }));
    await user.click(screen.getByRole('menuitem', { name: 'Borrar proyecto' }));
    const dialog = screen.getByRole('dialog', { name: 'Borrar proyecto' });
    expect(dialog).toHaveTextContent('1 tarea (con sus ejecuciones)');
    expect(dialog).toHaveTextContent('No se puede deshacer');
    await user.click(within(dialog).getByRole('button', { name: 'Borrar' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/projects/p-tienda')).toHaveLength(1));
    expect(await screen.findByRole('status')).toHaveTextContent('Proyecto borrado, junto con 1 tarea.');

    await user.click(row('blog'));
    await user.click(screen.getByRole('button', { name: 'Más acciones de blog' }));
    expect(screen.getByRole('menuitem', { name: /tiene tareas en cola/ })).toBeDisabled();
  });

  it('un dominio solo se borra vacío', async () => {
    const { user } = await renderPage({ emptyDomains: [{ id: 'd-vacio', nombre: 'Vacío', color: '#ffffff', orden: 5 }] });
    await user.click(within(domain('Interno')).getByRole('button', { name: 'Acciones del dominio Interno' }));
    expect(screen.getByRole('menuitem', { name: /primero mové o borrá/ })).toBeDisabled();
    await user.keyboard('{Escape}');
    await user.click(within(domain('Vacío')).getByRole('button', { name: 'Acciones del dominio Vacío' }));
    await user.click(screen.getByRole('menuitem', { name: 'Borrar' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Borrar dominio' })).getByRole('button', { name: 'Borrar' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/domains/d-vacio')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Vacío' })).toBeNull());
  });
});

describe('Proyectos — primeros pasos', () => {
  it('sin dominios propone crear el primero; con dominios y sin proyectos, el primer proyecto', async () => {
    api = installFakeApi({ projects: [] });
    const { user, unmount } = renderWithClient(<Routed />);
    expect(await screen.findByRole('button', { name: '+ Crear el primer dominio' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '+ Crear el primer dominio' }));
    expect(screen.getByRole('dialog', { name: 'Nuevo dominio' })).toBeInTheDocument();
    unmount();

    installFakeApi({ projects: [], emptyDomains: [{ id: 'd-vacio', nombre: 'Vacío', color: '#ffffff', orden: 0 }] });
    renderWithClient(<Routed />);
    expect(await screen.findByRole('button', { name: '+ Crear el primer proyecto' })).toBeInTheDocument();
  });
});
