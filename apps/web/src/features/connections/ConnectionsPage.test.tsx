// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentConnection, ConnectionsView, DbEntorno, DbPermiso, ProjectMcpServer } from '@aisd/core';
import { pickOption } from '../../test/controls';
import { installFakeApi, projectTienda, type FakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { ConnectionsPage } from './ConnectionsPage';

afterEach(() => vi.unstubAllGlobals());
let api: FakeApi;

const conexion = (over: Partial<ComponentConnection> = {}): ComponentConnection => ({
  componentId: 'c-api',
  componente: 'api-horno',
  cwd: '/x/api-horno',
  projectId: 'p-horno',
  proyecto: 'Horno',
  guardada: { host: 'db-pruebas', base: 'Pan', appEnv: 'local', manual: false, actualizadaAt: 1_000 },
  detectada: { host: 'db-pruebas', base: 'Pan', appEnv: 'local', driver: 'sqlsrv' },
  difiere: false,
  entorno: 'testing',
  entornoOrigen: 'tabla',
  mcp: 'mcp-pruebas',
  avisos: [],
  ...over,
});

const vista = (over: Partial<ConnectionsView> = {}): ConnectionsView => ({ hosts: [{ id: 'h-1', host: 'db-pruebas', entorno: 'testing', mcp: 'mcp-pruebas', descripcion: 'la de pruebas' }], conexiones: [conexion()], sinClasificar: [], adicionales: [], servidoresCompletos: [], ...over });

async function open(connections: ConnectionsView = vista()) {
  api = installFakeApi({ connections });
  const view = renderWithClient(<ConnectionsPage />);
  await screen.findByRole('region', { name: 'Hosts' });
  return view;
}

describe('Conexiones', () => {
  it('muestra la tabla de hosts y la conexión de cada componente, sin usuario ni clave', async () => {
    await open();
    const hosts = screen.getByRole('region', { name: 'Hosts' });
    expect(within(hosts).getByText('db-pruebas')).toBeInTheDocument();
    expect(within(hosts).getByText('mcp-pruebas')).toBeInTheDocument();
    const proyecto = screen.getByRole('region', { name: 'Proyecto Horno' });
    expect(within(proyecto).getByText('api-horno')).toBeInTheDocument();
    expect(within(proyecto).getByText(/Pan/)).toBeInTheDocument();
  });

  it('una base de consulta se elige por host y se puede quitar', async () => {
    const { user } = await open(vista({ hosts: [{ id: 'h-1', host: 'db-pruebas', entorno: 'testing', mcp: 'mcp-pruebas', descripcion: null }, { id: 'h-2', host: 'db-copia', entorno: 'testing', mcp: 'mcp-pruebas', descripcion: null }, { id: 'h-3', host: 'db-sin-mcp', entorno: 'otro', mcp: null, descripcion: null }] }));
    const proyecto = screen.getByRole('region', { name: 'Proyecto Horno' });
    await user.click(within(proyecto).getByRole('button', { name: 'Agregar una base de consulta a Horno' }));
    const form = within(proyecto).getByRole('form', { name: 'Agregar una base de consulta a Horno' });
    await pickOption(user, 'Host', 'db-copia · Testing');
    await user.type(within(form).getByLabelText('Base'), 'Harina');
    await user.click(within(form).getByRole('button', { name: 'Agregar' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/conexiones/proyectos/p-horno/adicionales')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/conexiones/proyectos/p-horno/adicionales')[0]!.body).toEqual({ adicionales: [{ host: 'db-copia', base: 'Harina' }] });
    await user.click(await within(proyecto).findByRole('button', { name: 'Quitar Harina de db-copia' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/conexiones/proyectos/p-horno/adicionales')).toHaveLength(2));
    expect(api.find('PUT', '/api/v1/conexiones/proyectos/p-horno/adicionales')[1]!.body).toEqual({ adicionales: [] });
  });

  it('avisa si el host de una base de consulta perdió su MCP', async () => {
    await open(vista({ adicionales: [{ projectId: 'p-horno', host: 'db-vieja', base: 'Harina', mcp: null }] }));
    expect(within(screen.getByRole('region', { name: 'Proyecto Horno' })).getByText('Su host no tiene MCP: no llega al agente.')).toBeInTheDocument();
  });

  it('un host detectado se clasifica de un click, con el entorno que sugiere APP_ENV', async () => {
    const { user } = await open(vista({ hosts: [], sinClasificar: [{ host: 'db-nuevo', sugerido: 'produccion', componentes: ['api-horno'] }] }));
    expect(screen.queryByRole('button', { name: 'Clasificar db-nuevo' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Sin clasificar (1)' }));
    await user.click(screen.getByRole('button', { name: 'Clasificar db-nuevo' }));
    const form = screen.getByRole('form', { name: 'Host' });
    expect(within(form).getByLabelText('Host')).toHaveValue('db-nuevo');
    await user.type(within(form).getByLabelText('Contenedor MCP'), 'mcp-produccion');
    await user.click(within(form).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/conexiones/hosts')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/conexiones/hosts')[0]!.body).toEqual({ host: 'db-nuevo', entorno: 'produccion', mcp: 'mcp-produccion', descripcion: null });
    expect(await within(screen.getByRole('region', { name: 'Hosts' })).findByText('mcp-produccion')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sin clasificar (1)' })).toBeNull();
  });

  it('agrega, edita y borra (con confirmación) un host a mano', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: '+ Host' }));
    const form = screen.getByRole('form', { name: 'Host' });
    await user.type(within(form).getByLabelText('Host'), 'db-otra');
    await pickOption(user, 'Entorno', 'Desarrollo');
    await user.click(within(form).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/conexiones/hosts')[0]!.body).toEqual({ host: 'db-otra', entorno: 'desarrollo', mcp: null, descripcion: null }));

    await user.click(await screen.findByRole('button', { name: 'Editar db-pruebas' }));
    const edit = screen.getByRole('form', { name: 'Host' });
    await user.clear(within(edit).getByLabelText('Contenedor MCP'));
    await user.click(within(edit).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/conexiones/hosts/h-1')[0]!.body).toMatchObject({ mcp: null }));

    await user.click(await screen.findByRole('button', { name: 'Borrar db-pruebas' }));
    expect(api.find('DELETE', '/api/v1/conexiones/hosts/h-1')).toHaveLength(0);
    await user.click(screen.getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/conexiones/hosts/h-1')).toHaveLength(1));
  });

  it('un .env que cambió se marca y se puede tomar; una fijada a mano se dice', async () => {
    const { user } = await open(vista({ conexiones: [conexion({ difiere: true, detectada: { host: 'db-otra', base: 'Otra', appEnv: 'local', driver: 'sqlsrv' } })] }));
    expect(screen.getByText(/El \.env dice ahora Otra @ db-otra/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Usar el .env de api-horno' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/conexiones/componentes/c-api')).toHaveLength(1));
  });

  it('se puede fijar a mano', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Editar la conexión de api-horno' }));
    const form = screen.getByRole('form', { name: 'Editar la conexión de api-horno' });
    await user.clear(within(form).getByLabelText('Base'));
    await user.type(within(form).getByLabelText('Base'), 'Harina');
    await user.click(within(form).getByRole('button', { name: 'Fijar' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/conexiones/componentes/c-api')[0]!.body).toEqual({ host: 'db-pruebas', base: 'Harina' }));
    expect(await screen.findByText('fijada a mano')).toBeInTheDocument();
  });

  it('sincronizar se pide por proyecto y dice qué escribió', async () => {
    const { user } = await open();
    await user.click(screen.getByRole('button', { name: 'Sincronizar Horno' }));
    expect(await screen.findByRole('status')).toHaveTextContent('1 .mcp.json actualizado');
    expect(api.find('POST', '/api/v1/conexiones/proyectos/p-horno/sincronizar')).toHaveLength(1);
  });

  it('la lista es simple y el panel configura el proyecto elegido', async () => {
    const otra = conexion({ componentId: 'c-molino', componente: 'api-molino', projectId: 'p-molino', proyecto: 'Molino' });
    const { user } = await open(vista({ conexiones: [conexion(), otra] }));
    const lista = screen.getByRole('region', { name: 'Proyectos' });
    expect(within(lista).queryByRole('button', { name: /Sincronizar/ })).toBeNull();
    expect(within(lista).getByRole('button', { name: /Horno/ })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByRole('region', { name: 'Proyecto Horno' })).toBeInTheDocument();
    await user.click(within(lista).getByRole('button', { name: /Molino/ }));
    expect(window.location.hash).toContain('p=p-molino');
  });

  it('abre el proyecto de la URL', async () => {
    const otra = conexion({ componentId: 'c-molino', componente: 'api-molino', projectId: 'p-molino', proyecto: 'Molino' });
    api = installFakeApi({ connections: vista({ conexiones: [conexion(), otra] }) });
    renderWithClient(<ConnectionsPage seleccion="p-molino" />);
    expect(await screen.findByRole('region', { name: 'Proyecto Molino' })).toBeInTheDocument();
  });

  it('los proyectos sin base se ven solo si se pide, con sus componentes; el buscador filtra', async () => {
    const sinBase = conexion({ componentId: 'c-front', componente: 'front-solo', projectId: 'p-solo', proyecto: 'Solo', guardada: null, detectada: null, entorno: null, entornoOrigen: null, mcp: null });
    const { user } = await open(vista({ conexiones: [conexion(), sinBase] }));
    const lista = screen.getByRole('region', { name: 'Proyectos' });
    expect(within(lista).queryByRole('button', { name: /Solo/ })).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Ver también los proyectos sin base' }));
    expect(within(lista).getByRole('button', { name: /Solo/ })).toBeInTheDocument();
    await user.type(screen.getByRole('searchbox', { name: 'Buscar conexiones' }), 'nada que coincida');
    expect(screen.getByText('Ninguna conexión coincide.')).toBeInTheDocument();
  });

  it('un proyecto con solo un servidor completo aparece sin pedirlo', async () => {
    const sinBase = conexion({ guardada: null, detectada: null, entorno: null, entornoOrigen: null, mcp: null });
    await open(vista({ conexiones: [sinBase], servidoresCompletos: [{ projectId: 'p-horno', host: 'db-pruebas', mcp: 'mcp-pruebas' }] }));
    expect(within(screen.getByRole('region', { name: 'Proyectos' })).getByText('servidor completo')).toBeInTheDocument();
  });

  it('servidor completo: se agrega por host y se quita', async () => {
    const { user } = await open();
    const proyecto = screen.getByRole('region', { name: 'Proyecto Horno' });
    await user.click(within(proyecto).getByRole('button', { name: 'Agregar un servidor completo a Horno' }));
    const form = within(proyecto).getByRole('form', { name: 'Agregar un servidor completo a Horno' });
    await user.click(within(form).getByRole('button', { name: 'Agregar' }));
    const ruta = '/api/v1/conexiones/proyectos/p-horno/servidores';
    await waitFor(() => expect(api.find('PUT', ruta)[0]!.body).toEqual({ servidores: [{ host: 'db-pruebas' }] }));
    await user.click(await within(proyecto).findByRole('button', { name: 'Quitar el servidor completo db-pruebas' }));
    await waitFor(() => expect(api.find('PUT', ruta)[1]!.body).toEqual({ servidores: [] }));
  });

  const mcp = (permisos: DbPermiso[], entorno: DbEntorno = 'testing'): ProjectMcpServer[] => [{ nombre: 'mssql-testing', contenedor: 'mcp-pruebas', entorno, hosts: [{ host: 'db-pruebas', bases: ['Pan'], consulta: [], completo: false, permisos }] }];

  it('los chips activan y desactivan permisos por host; lectura no se puede apagar', async () => {
    api = installFakeApi({ connections: vista(), projectMcp: mcp(['funciones']) });
    const { user } = renderWithClient(<ConnectionsPage />);
    const chips = await screen.findByRole('group', { name: 'Permisos en db-pruebas' });
    expect(within(chips).queryByRole('button', { name: 'Lectura' })).toBeNull();
    expect(within(chips).getByText('Lectura')).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Funciones' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(chips).getByRole('button', { name: 'Linked servers' })).toHaveAttribute('aria-pressed', 'false');
    const ruta = '/api/v1/conexiones/proyectos/p-horno/permisos';
    await user.click(within(chips).getByRole('button', { name: 'SP' }));
    await waitFor(() => expect(api.find('PUT', ruta)[0]!.body).toEqual({ host: 'db-pruebas', permisos: ['funciones', 'sp'] }));
    expect(await within(chips).findByText(/puede escribir o usar linked servers por dentro/)).toBeInTheDocument();
    await user.click(within(chips).getByRole('button', { name: 'Funciones' }));
    await waitFor(() => expect(api.find('PUT', ruta)[1]!.body).toEqual({ host: 'db-pruebas', permisos: ['sp'] }));
  });

  it('en producción Escritura y Linked servers están bloqueados; SP y Funciones no', async () => {
    api = installFakeApi({ connections: vista(), projectMcp: mcp([], 'produccion') });
    renderWithClient(<ConnectionsPage />);
    const chips = await screen.findByRole('group', { name: 'Permisos en db-pruebas' });
    expect(within(chips).getByRole('button', { name: 'Escritura' })).toBeDisabled();
    expect(within(chips).getByRole('button', { name: 'Linked servers' })).toBeDisabled();
    expect(within(chips).getByRole('button', { name: 'Linked servers' })).toHaveAttribute('title', 'Producción no admite linked servers: el contenedor los ignora.');
    expect(within(chips).getByRole('button', { name: 'SP' })).toBeEnabled();
    expect(within(chips).getByRole('button', { name: 'Funciones' })).toBeEnabled();
  });

  it('agrupa por dominio con grupos plegables y filtra por dominio, entorno y estado', async () => {
    const proyectos = [{ ...projectTienda, id: 'p-horno', nombre: 'Horno', dominio: { id: 'd-a', nombre: 'Panadería', color: '#7fb5ff', orden: 0 } }, { ...projectTienda, id: 'p-molino', nombre: 'Molino', dominio: { id: 'd-b', nombre: 'Campo', color: '#c9a6ff', orden: 1 } }];
    const molino = conexion({ componentId: 'c-molino', componente: 'api-molino', projectId: 'p-molino', proyecto: 'Molino', entorno: 'desarrollo', mcp: null });
    api = installFakeApi({ connections: vista({ conexiones: [conexion(), molino] }), projects: proyectos });
    const { user } = renderWithClient(<ConnectionsPage />);
    const lista = await screen.findByRole('region', { name: 'Proyectos' });
    const panaderia = await within(lista).findByRole('region', { name: 'Panadería' });
    expect(within(panaderia).getByRole('button', { name: /Horno/ })).toBeInTheDocument();
    const campo = within(lista).getByRole('region', { name: 'Campo' });
    await user.click(within(panaderia).getByRole('button', { name: /Panadería/ }));
    expect(within(panaderia).queryByRole('button', { name: /Horno/ })).toBeNull();
    expect(within(campo).getByRole('button', { name: /Molino/ })).toHaveAttribute('aria-current', 'true');
    await user.click(within(panaderia).getByRole('button', { name: /Panadería/ }));
    await pickOption(user, 'Filtrar por dominio', 'Campo');
    expect(within(lista).queryByRole('region', { name: 'Panadería' })).toBeNull();
    await pickOption(user, 'Filtrar por dominio', 'Todos los dominios');
    await pickOption(user, 'Filtrar por entorno', 'Testing');
    expect(within(lista).queryByRole('region', { name: 'Campo' })).toBeNull();
    await pickOption(user, 'Filtrar por entorno', 'Todos los entornos');
    await pickOption(user, 'Filtrar por estado', 'Sin MCP');
    expect(within(lista).queryByRole('region', { name: 'Panadería' })).toBeNull();
    expect(within(lista).getByRole('button', { name: /Molino/ })).toBeInTheDocument();
  });

  it('la tecla / lleva al buscador', async () => {
    const { user } = await open();
    await user.keyboard('/');
    expect(screen.getByRole('searchbox', { name: 'Buscar conexiones' })).toHaveFocus();
  });

  it('el instructivo arranca abierto solo sin hosts', async () => {
    const { container, unmount } = await open(vista({ hosts: [] }));
    expect(container.querySelector('details')).toHaveAttribute('open');
    unmount();
    const segundo = await open();
    expect(segundo.container.querySelector('details')).not.toHaveAttribute('open');
    expect(screen.getByText('Cómo se usa')).toBeInTheDocument();
  });
});

describe('Conexiones en inglés', () => {
  useEnglish();
  it('sale todo traducido', async () => {
    await open(vista({ sinClasificar: [{ host: 'db-nuevo', sugerido: null, componentes: ['api-horno'] }], conexiones: [conexion({ guardada: { host: 'db-pruebas', base: 'Pan', appEnv: null, manual: true, actualizadaAt: 1 } })] }));
    expect(screen.getByRole('heading', { name: 'Connections' })).toBeInTheDocument();
    expect(screen.getByText('pinned by hand')).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
