// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard, makeHistoryItem, makeSession, projectTienda, type FakeApi } from '../../test/fake-api';
import { pickOption } from '../../test/controls';
import { renderWithClient } from '../../test/render';
import { ProjectsPage } from './ProjectsPage';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

async function openTab(pestana: string, overrides = {}) {
  api = installFakeApi(overrides);
  const view = renderWithClient(<ProjectsPage seleccion="p-tienda" pestana={pestana} />);
  const panel = await screen.findByRole('tabpanel');
  return { ...view, panel };
}

const tienda = { id: 'p-tienda', nombre: 'tienda' };

describe('Proyectos — Resumen', () => {
  it('muestra tareas por estado, ejecuciones, consumo de 30 días y la última ejecución; las alertas llevan a Componentes', async () => {
    const missing = structuredClone(projectTienda);
    missing.componentes[0]!.cwd = '/Volumes/missing/api';
    const { user, panel } = await openTab('resumen', {
      projects: [missing],
      board: [makeCard({ proyecto: tienda, estado: 'lista' }), makeCard({ proyecto: tienda, estado: 'hecha' })],
      history: { 'p-tienda': [makeHistoryItem({ tarea: { titulo: 'Último horno' }, run: { costoUsd: 0.5, startedAt: Date.now() - 3_600_000 } }), makeHistoryItem({ run: { estado: 'fallo', startedAt: Date.now() - 7_200_000 } })] },
    });
    expect(await within(panel).findByText('Tareas en el tablero')).toBeInTheDocument();
    expect(within(panel).getByText('Último horno')).toBeInTheDocument();
    expect(within(panel).getByText(/50% ok · 1 sin éxito/)).toBeInTheDocument();
    // Los dos runs fueron con suscripción: su valor es un equivalente, no plata pagada.
    expect(await within(panel.querySelector('dl')!).findByText('≈$0.75')).toBeInTheDocument();
    expect(within(panel).getByRole('link', { name: 'Abrir en el tablero →' })).toHaveAttribute('href', '#/tablero?proyecto=p-tienda');
    const alerts = within(panel).getByRole('list', { name: 'Alertas' });
    expect(alerts).toHaveTextContent(/no existe/);
    await user.click(within(alerts).getByRole('button', { name: 'Ir a Componentes' }));
    expect(window.location.hash).toContain('tab=componentes');
  });
});

describe('Proyectos — Tareas', () => {
  it('lista solo las del proyecto, por estado, y las archivadas se piden al abrirlas', async () => {
    const { user, panel } = await openTab('tareas', {
      board: [makeCard({ titulo: 'Horno', proyecto: tienda, estado: 'lista' }), makeCard({ titulo: 'Del blog', proyecto: { id: 'p-blog', nombre: 'blog' } })],
    });
    expect(await within(panel).findByRole('button', { name: /Horno/ })).toBeInTheDocument();
    expect(within(panel).queryByText('Del blog')).toBeNull();
    expect(within(panel).getByRole('region', { name: 'Lista' })).toBeInTheDocument();
    expect(api.find('GET', '/api/v1/archive')).toHaveLength(0);
    await user.click(within(panel).getByText('Archivadas'));
    await waitFor(() => expect(api.calls.some((c) => c.path.startsWith('/api/v1/archive') && c.path.includes('projectId=p-tienda'))).toBe(true));
  });
});

describe('Proyectos — Componentes con URL de app', () => {
  it('se edita en la fila y manda la URL (y la quita con vacío)', async () => {
    const miapi = structuredClone(projectTienda);
    miapi.componentes = [{ id: 'c-api', projectId: 'p-tienda', nombre: 'api-tienda', tipo: 'api', cwd: '/x/api', url: 'http://localhost:8313', verificacion: null }];
    const { user, panel } = await openTab('componentes', { projects: [miapi] });
    expect(within(panel).getByText('http://localhost:8313')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Detalle de api-tienda' }));
    await user.click(within(panel).getByRole('button', { name: 'Editar componente api-tienda' }));
    const form = within(panel).getByRole('form', { name: 'Editar componente api-tienda' });
    const urlField = within(form).getByLabelText('URL de la app (opcional)');
    await user.clear(urlField);
    await user.type(urlField, 'http://localhost:9000');
    await user.click(within(form).getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/components/c-api')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/components/c-api')[0]!.body).toMatchObject({ url: 'http://localhost:9000' });
  });
});

describe('Proyectos — Explorador de archivos en Componentes', () => {
  const openFiles = async () => {
    const { user, panel } = await openTab('componentes');
    await user.click(within(panel).getByRole('button', { name: 'Detalle de api-tienda' }));
    return { user, panel, dialog: await within(panel).findByRole('region', { name: 'Archivos de api-tienda' }) };
  };

  it('arranca cerrada, sin leer la carpeta; la cabecera solo pliega y las acciones van adentro', async () => {
    const { user, panel } = await openTab('componentes');
    const toggle = within(panel).getByRole('button', { name: 'Detalle de api-tienda' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle.closest('h3')!.querySelectorAll('button')).toHaveLength(1);
    expect(within(panel).queryByRole('button', { name: 'Editar componente api-tienda' })).toBeNull();
    expect(within(panel).queryByRole('region', { name: 'Archivos de api-tienda' })).toBeNull();
    expect(api.calls.some((c) => c.path.includes('/archivos'))).toBe(false);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await within(panel).findByRole('button', { name: 'Editar componente api-tienda' })).toBeInTheDocument();
    expect(await within(panel).findByRole('region', { name: 'Archivos de api-tienda' })).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.includes('/archivos'))).toBe(true);

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(panel).queryByRole('button', { name: 'Editar componente api-tienda' })).toBeNull();
  });

  it('una carpeta que no existe lo avisa en vez de intentar explorarla', async () => {
    const proyecto = structuredClone(projectTienda);
    proyecto.componentes = [{ ...proyecto.componentes[0]!, cwd: '/x/missing/api' }];
    const { user, panel } = await openTab('componentes', { projects: [proyecto] });
    await user.click(within(panel).getByRole('button', { name: `Detalle de ${proyecto.componentes[0]!.nombre}` }));
    expect(within(panel).queryByRole('region', { name: /Archivos de/ })).toBeNull();
    expect(within(panel).getAllByText(/La carpeta no existe ahora mismo/).length).toBeGreaterThan(0);
    expect(api.calls.some((c) => c.path.includes('/archivos'))).toBe(false);
  });

  it('las carpetas se despliegan en el lugar, sin reemplazar la lista, y un .md se abre formateado, con su fuente', async () => {
    const { user, dialog } = await openFiles();
    expect(await within(dialog).findByText('Elegí un archivo para verlo.')).toBeInTheDocument();

    const carpeta = await within(dialog).findByRole('button', { name: /docs\// });
    expect(carpeta.closest('li')).toHaveAttribute('aria-expanded', 'false');
    await user.click(carpeta);
    const guia = await within(dialog).findByRole('button', { name: /guia\.md/ });
    expect(carpeta.closest('li')).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByRole('button', { name: /README\.md/ })).toBeInTheDocument(); // la raíz sigue a la vista

    await user.click(guia);
    expect(await within(dialog).findByText('Título de docs/guia.md')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.includes('/archivo?ruta=docs%2Fguia.md'))).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Ver fuente' }));
    expect(within(dialog).getByText(/# Título de docs\/guia\.md/)).toBeInTheDocument();

    await user.click(carpeta);
    expect(within(dialog).queryByRole('button', { name: /guia\.md/ })).toBeNull();
    expect(carpeta.closest('li')).toHaveAttribute('aria-expanded', 'false');
  });

  it('el explorador se pliega dejando el contenido, y se recuerda', async () => {
    window.localStorage.removeItem('aisd.proyectos.exploradorPlegado');
    const { user, dialog } = await openFiles();
    await user.click(within(dialog).getByRole('button', { name: 'Ocultar el explorador' }));
    expect(within(dialog).getByRole('button', { name: 'Mostrar el explorador' })).toBeInTheDocument();
    expect(dialog.className).toContain('md:grid-cols-[1.75rem_minmax(0,1fr)]');
    expect(within(dialog).getByRole('region', { hidden: true, name: 'Lista de archivos' }).className).toContain('md:hidden');
    expect(window.localStorage.getItem('aisd.proyectos.exploradorPlegado')).toBe('true');
    await user.click(within(dialog).getByRole('button', { name: 'Mostrar el explorador' }));
    expect(dialog.className).toContain('md:grid-cols-[20rem_minmax(0,1fr)]');
    expect(window.localStorage.getItem('aisd.proyectos.exploradorPlegado')).toBe('false');
  });

  it('la rama actual está a la vista desde el principio, sin abrir Git', async () => {
    const { dialog } = await openFiles();
    expect(await within(dialog).findByText('develop')).toBeInTheDocument();
    expect(within(dialog).getByText('↑2')).toBeInTheDocument();
    expect(within(dialog).getByRole('tab', { name: 'Git' })).toBeEnabled();
    expect(within(dialog).queryByText('Sin repositorio git')).toBeNull();
  });

  it('«Git» lista las ramas: la actual marcada, las locales y las remotas', async () => {
    const { user, dialog } = await openFiles();
    await user.click(await within(dialog).findByRole('tab', { name: 'Git' }));
    const ramas = await within(dialog).findByRole('list', { name: 'Ramas' });
    expect(within(dialog).getByText('Ramas (3)')).toBeInTheDocument();
    const filas = within(ramas).getAllByRole('listitem');
    expect(filas.map((fila) => fila.querySelector('span:nth-child(2)')?.textContent)).toEqual(['develop', 'feature/pan', 'origin/hotfix']);
    expect(within(filas[0]!).getByText('actual')).toBeInTheDocument();
    expect(within(filas[1]!).queryByText('actual')).toBeNull();
    expect(within(filas[2]!).getByText('remota')).toBeInTheDocument();
  });

  it('sin git la pestaña queda inhabilitada, lo dice, y no se puede abrir', async () => {
    api = installFakeApi({ gitRepo: false });
    const { user } = renderWithClient(<ProjectsPage seleccion="p-tienda" pestana="componentes" />);
    const panel = await screen.findByRole('tabpanel');
    await user.click(within(panel).getByRole('button', { name: 'Detalle de api-tienda' }));
    const dialog = await within(panel).findByRole('region', { name: 'Archivos de api-tienda' });
    expect(await within(dialog).findByText('Sin repositorio git')).toBeInTheDocument();
    const git = within(dialog).getByRole('tab', { name: 'Git' });
    expect(git).toBeDisabled();
    expect(git).toHaveAttribute('title', 'Esta carpeta no está en un repositorio git.');
    await user.click(git);
    expect(within(dialog).getByRole('tab', { name: 'Carpetas' })).toHaveAttribute('aria-selected', 'true');
    expect(within(dialog).queryByText('Ramas', { exact: false })).toBeNull();
  });

  it('si la carpeta resulta no tener git con la pestaña Git abierta, vuelve a Carpetas', async () => {
    api = installFakeApi({ gitRepo: false });
    const { user } = renderWithClient(<ProjectsPage seleccion="p-tienda" pestana="componentes" />);
    const panel = await screen.findByRole('tabpanel');
    await user.click(within(panel).getByRole('button', { name: 'Detalle de api-tienda' }));
    const dialog = await within(panel).findByRole('region', { name: 'Archivos de api-tienda' });
    await within(dialog).findByText('Sin repositorio git');
    expect(within(dialog).getByRole('tab', { name: 'Carpetas' })).toHaveAttribute('aria-selected', 'true');
  });

  it('«Git» muestra cambios y commits, y cada uno abre su diff', async () => {
    const { user, dialog } = await openFiles();
    await user.click(await within(dialog).findByRole('tab', { name: 'Git' }));
    expect(within(dialog).getByText('Sin commitear (2)')).toBeInTheDocument();
    expect(within(dialog).getByText('1 cambio no se muestra: parece un secreto')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /src\/horno\.ts/ }));
    expect(await within(dialog).findByText('+nuevo')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.includes('/git/cambio?ruta=src%2Fhorno.ts'))).toBe(true);

    await user.click(within(dialog).getByRole('button', { name: /feat: pan nuevo/ }));
    expect(await within(dialog).findByText('commit.ts')).toBeInTheDocument();
    expect(api.calls.some((c) => c.path.endsWith('/git/commit/abc1234def'))).toBe(true);
  });

  it('un binario lo avisa en vez de mostrarlo y un archivo de texto va sin formatear', async () => {
    const { user, dialog } = await openFiles();
    await user.click(await within(dialog).findByRole('button', { name: /logo\.png/ }));
    expect(await within(dialog).findByText('Archivo binario: no se puede mostrar.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Ver fuente' })).toBeNull();
  });

  it('«Documentación» lista los documentos de todo el componente', async () => {
    const { user, dialog } = await openFiles();
    await user.click(within(dialog).getByRole('tab', { name: 'Documentación' }));
    expect(await within(dialog).findByText('2 documentos')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'docs/guia.md' }));
    expect(await within(dialog).findByText('Título de docs/guia.md')).toBeInTheDocument();
  });
});

describe('Proyectos — Mapa del código en Componentes', () => {
  const dosComponentes = () => {
    const miproyecto = structuredClone(projectTienda);
    miproyecto.componentes = [
      { id: 'c-api', projectId: 'p-tienda', nombre: 'api-tienda', tipo: 'api', cwd: '/x/api', url: null, verificacion: null },
      { id: 'c-front', projectId: 'p-tienda', nombre: 'front-tienda', tipo: 'front', cwd: '/x/front', url: null, verificacion: null },
    ] as typeof miproyecto.componentes;
    return miproyecto;
  };

  it('muestra «sin mapa», genera el de un componente y pasa a «al día»', async () => {
    const { user, panel } = await openTab('componentes', { projects: [dosComponentes()] });
    expect(await within(panel).findAllByText('sin mapa')).toHaveLength(2);

    await user.click(within(panel).getByRole('button', { name: 'Detalle de api-tienda' }));
    await user.click(within(panel).getByRole('button', { name: 'Generar el mapa de api-tienda' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/projects/p-tienda/mapa')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/projects/p-tienda/mapa')[0]!.body).toEqual({ componentId: 'c-api' });
    expect(await screen.findByRole('status')).toHaveTextContent('Mapa de api-tienda generado.');
    expect(await within(panel).findByText(/mapa al día · 12 archivos/)).toBeInTheDocument();
    expect(within(panel).getAllByText('sin mapa')).toHaveLength(1); // el otro componente sigue sin mapa
    expect(within(panel).getByRole('button', { name: 'Generar el mapa de api-tienda' })).toHaveTextContent('Actualizar mapa');
  });

  it('«Ver mapa» solo aparece con mapa y muestra el resumen y el completo, con la ruta del archivo', async () => {
    const { user, panel } = await openTab('componentes', { projects: [dosComponentes()] });
    expect(await within(panel).findAllByText('sin mapa')).toHaveLength(2);
    expect(within(panel).queryByRole('button', { name: /Ver el mapa de/ })).toBeNull();

    await user.click(within(panel).getByRole('button', { name: 'Detalle de api-tienda' }));
    await user.click(within(panel).getByRole('button', { name: 'Generar el mapa de api-tienda' }));
    await user.click(await within(panel).findByRole('button', { name: 'Ver el mapa de api-tienda' }));
    expect(within(panel).queryByRole('button', { name: 'Ver el mapa de front-tienda' })).toBeNull();

    const dialog = await screen.findByRole('dialog', { name: 'Mapa de api-tienda' });
    expect(await within(dialog).findByText(/12 archivos/)).toBeInTheDocument();
    expect(within(dialog).getByText('src/: 3 archivos')).toBeInTheDocument(); // el resumen, como Markdown
    await user.click(within(dialog).getByRole('tab', { name: 'Mapa completo' }));
    expect(within(dialog).getByText(/src\/main\.ts — 10 líneas/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Copiar ruta del archivo' })).toHaveAttribute('title', '/datos/mapas/c-api.md');
    expect(within(dialog).getByRole('button', { name: 'Descargar .md' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cerrar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mapa de api-tienda' })).toBeNull());
  });

  it('un mapa de un commit anterior se ve «desactualizado»', async () => {
    const { panel } = await openTab('componentes', {
      projects: [dosComponentes()],
      projectMaps: {
        'p-tienda': [
          { componentId: 'c-api', map: { id: 'm1', commit: 'viejo', archivos: 7, descritos: 5, generadaAt: Date.now() }, commitActual: 'nuevo', vigente: false },
          { componentId: 'c-front', map: null, commitActual: null, vigente: false },
        ],
      },
    });
    expect(await within(panel).findByText(/mapa desactualizado · 7 archivos · .* · 5 descriptos/)).toBeInTheDocument();
  });

  it('si el mapa quedó pero el modelo no pudo describir todo, lo avisa y muestra cuántos archivos tienen descripción', async () => {
    const { user, panel } = await openTab('componentes', { projects: [dosComponentes()], mapDescribed: true, mapAvisos: ['api-tienda: No se pudieron describir todos los archivos: el motor no respondió.'] });
    await user.click(await within(panel).findByRole('button', { name: 'Detalle de api-tienda' }));
    await user.click(await within(panel).findByRole('button', { name: 'Generar el mapa de api-tienda' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Mapa de api-tienda generado, pero: api-tienda: No se pudieron describir todos los archivos');
    expect(await within(panel).findByText(/mapa al día · 12 archivos · .* · 9 descriptos/)).toBeInTheDocument();
  });

  it('si el escaneo falla muestra el motivo y no marca el mapa', async () => {
    const { user, panel } = await openTab('componentes', { projects: [dosComponentes()], mapErrors: { 'c-front': 'No se pudo escanear «front-tienda»: la carpeta /x/front no existe o no está dentro de un repositorio git.' } });
    await user.click(await within(panel).findByRole('button', { name: 'Detalle de front-tienda' }));
    await user.click(await within(panel).findByRole('button', { name: 'Generar el mapa de front-tienda' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo escanear «front-tienda»');
    expect(within(panel).getAllByText('sin mapa')).toHaveLength(2);
  });
});

describe('Proyectos — Sesiones', () => {
  it('lista las vinculadas y desvincula una activa', async () => {
    const { user, panel } = await openTab('sesiones', {
      sessions: [makeSession({ sessionRef: 's1', titulo: 'Sesión del horno', vinculos: [{ bindingId: 'b1', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] })],
    });
    expect(await within(panel).findByText('Sesión del horno')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Desvincular la sesión Sesión del horno' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/bindings/b1')).toHaveLength(1));
    expect(await screen.findByRole('status')).toHaveTextContent('Sesión desvinculada.');
  });
});

describe('Proyectos — Conexiones', () => {
  it('muestra lo que el proyecto recibe por MCP y lleva a configurarlo', async () => {
    const { panel } = await openTab('sesiones', {
      projectMcp: [{ nombre: 'mssql-testing', contenedor: 'mcp-pruebas', entorno: 'testing', hosts: [{ host: 'db-pruebas', bases: ['Pan'], consulta: ['Harina'], completo: true, permisos: ['sp', 'linked'] }] }],
    });
    const seccion = within(panel).getByRole('region', { name: 'Conexiones' });
    expect(await within(seccion).findByText('mssql-testing')).toBeInTheDocument();
    expect(within(seccion).getByText('db-pruebas')).toBeInTheDocument();
    expect(within(seccion).getByText('Pan')).toBeInTheDocument();
    expect(within(seccion).getByText('consulta: Harina')).toBeInTheDocument();
    expect(within(seccion).getByText('servidor completo')).toBeInTheDocument();
    expect(within(seccion).getByText('Lectura')).toBeInTheDocument();
    expect(within(seccion).getByText('SP')).toBeInTheDocument();
    expect(within(seccion).getByText('Linked servers')).toBeInTheDocument();
    expect(within(seccion).getByRole('link', { name: 'Configurar en Conexiones →' })).toHaveAttribute('href', '#/conexiones?p=p-tienda');
  });

  it('dice si no recibe ninguno', async () => {
    const { panel } = await openTab('sesiones');
    expect(await within(panel).findByText('Este proyecto no recibe ningún MCP.')).toBeInTheDocument();
  });
});

describe('Proyectos — Políticas', () => {
  it('muestra las propias del proyecto y agrega una con la lista de herramientas', async () => {
    const { user, panel } = await openTab('politicas', {
      policies: [
        { id: 'pol1', agentId: null, projectId: 'p-tienda', autoApprove: ['Read'] },
        { id: 'pol2', agentId: null, projectId: null, autoApprove: ['Glob'] },
      ],
    });
    expect(await within(panel).findByText('Read')).toBeInTheDocument();
    expect(within(panel).queryByText('Glob')).toBeNull(); // la global no es de este proyecto
    await pickOption(user, 'Agente de la política', 'Claude Code');
    await user.type(within(panel).getByLabelText('Herramientas (separadas por coma)'), 'Edit, Bash(npm test:*)');
    await user.click(within(panel).getByRole('button', { name: 'Agregar' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/policies')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/policies')[0]!.body).toEqual({ projectId: 'p-tienda', agentId: 'claude', autoApprove: ['Edit', 'Bash(npm test:*)'] });
  });
});

describe('Proyectos — Consumo en el Resumen', () => {
  it('dibuja una barra por día y la tabla por agente; cambiar el rango vuelve a pedir', async () => {
    const { user, panel } = await openTab('resumen', {
      history: {
        'p-tienda': [
          makeHistoryItem({ run: { agentId: 'claude', costoUsd: 0.25, facturacion: 'suscripcion', startedAt: Date.now() - 3_600_000 } }),
          makeHistoryItem({ run: { agentId: 'opencode', costoUsd: 0.1, facturacion: 'api', startedAt: Date.now() - 3_600_000 } }),
        ],
      },
    });
    const bars = await within(panel).findByRole('list', { name: 'Ejecuciones por día' });
    expect(within(bars).getAllByRole('listitem').length).toBeGreaterThanOrEqual(30);
    expect(within(panel).getByRole('region', { name: 'Por agente' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: '7 días' }));
    await waitFor(() => expect(api.find('GET', '/api/v1/projects/p-tienda/consumo').length).toBeGreaterThanOrEqual(2));
    // Cada agente con lo suyo: el de suscripción como equivalente, el de clave como pagado.
    const porAgente = within(panel).getByRole('region', { name: 'Por agente' });
    const fila = (agente: string) => within(porAgente).getByText(agente).closest('tr')!.textContent;
    expect(fila('claude')).toContain('≈$0.25');
    expect(fila('opencode')).toContain('$0.10');
    expect(fila('opencode')).not.toContain('≈');
    // Las tarjetas y el gráfico hablan del mismo período.
    expect(within(panel).getByText('Valor en USD · 7 días')).toBeInTheDocument();
    expect(within(panel).getByText('$0.10 + ≈$0.25')).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Valor en USD' }));
    const valor = within(panel).getByRole('list', { name: 'Valor por día (USD: pagado + equivalente)' });
    expect(within(valor).getAllByRole('listitem').some((d) => d.getAttribute('aria-label')?.endsWith('$0.10 + ≈$0.25'))).toBe(true);
  });

  it('un enlace viejo a Consumo abre el Resumen, y cambiar el período cambia las tarjetas', async () => {
    const hace = (dias: number) => Date.now() - dias * 86_400_000;
    window.location.hash = '#/proyectos?p=p-tienda&tab=consumo';
    const { user, panel } = await openTab('consumo', {
      history: { 'p-tienda': [makeHistoryItem({ run: { tokensIn: 1_000, tokensOut: 100, startedAt: hace(1) } }), makeHistoryItem({ run: { tokensIn: 5_000, tokensOut: 500, startedAt: hace(20) } })] },
    });
    expect(await within(panel).findByText('Tokens · 30 días')).toBeInTheDocument();
    const tarjetas = within(panel.querySelector('dl')!);
    expect(await tarjetas.findByText('6.0 k → 600')).toBeInTheDocument();
    expect(within(panel).getByRole('list', { name: 'Ejecuciones por día' })).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: '7 días' }));
    expect(await within(panel).findByText('Tokens · 7 días')).toBeInTheDocument();
    expect(await tarjetas.findByText('1.0 k → 100')).toBeInTheDocument();
  });
});
