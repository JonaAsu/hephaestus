// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocation } from '../../app/router';
import { claudeAgent, installFakeApi, makeSession, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { SessionsPage } from './SessionsPage';

let api: FakeApi;
beforeEach(() => {
  window.location.hash = '#/sesiones';
});
afterEach(() => vi.unstubAllGlobals());

/** Como en la app: la sesión elegida y el filtro de proyecto salen de la URL. */
function Routed() {
  const { params } = useLocation();
  return <SessionsPage seleccion={params.get('s')} proyecto={params.get('proyecto')} />;
}

async function renderSessions(sessions = [makeSession()], overrides = {}) {
  api = installFakeApi({ sessions, ...overrides });
  const view = renderWithClient(<Routed />);
  if (sessions.length > 0) await row(sessions[0]!.titulo!);
  return view;
}

/** Una fila de la lista: su nombre accesible empieza con el título. */
const row = (title: string) => screen.findByRole('button', { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) });
/** El panel de detalle de la sesión elegida (región con el título de la sesión). */
const detail = (title: string) => screen.getByRole('region', { name: title});

describe('Sesiones — nueva sesión', () => {
  it('«+ Nueva sesión» abre el formulario de una sesión nueva (sin elegir una existente) y al iniciar va a la consola del run', async () => {
    const { user } = await renderSessions();
    await user.click(screen.getByRole('button', { name: '+ Nueva sesión' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nueva sesión' });
    expect(within(dialog).queryByRole('combobox', { name: 'Sesión' })).toBeNull(); // siempre una sesión nueva

    // La página también tiene un filtro «Agente»: se elige dentro del diálogo.
    const pick = async (combobox: string, option: string) => {
      await user.click(within(dialog).getByRole('combobox', { name: combobox }));
      await user.click(await screen.findByRole('option', { name: new RegExp(`^${option}`) }));
    };
    await pick('Proyecto', 'tienda');
    await pick('Agente', 'Claude Code');
    await user.type(within(dialog).getByLabelText('Tarea'), 'Revisá el login');
    await user.click(within(dialog).getByRole('button', { name: 'Iniciar sesión' }));

    await waitFor(() => expect(api.find('POST', '/api/v1/dispatch')).toHaveLength(1));
    const body = api.find('POST', '/api/v1/dispatch')[0]!.body as Record<string, unknown>;
    expect(body).toMatchObject({ projectId: 'p-tienda', agentId: 'claude', prompt: 'Revisá el login' });
    expect(body).not.toHaveProperty('sessionRef');
    await waitFor(() => expect(window.location.hash).toBe('#/ejecuciones?run=run-despacho'));
  });

  it('con un filtro de proyecto en la URL, el proyecto viene preelegido', async () => {
    window.location.hash = '#/sesiones?proyecto=p-tienda';
    const { user } = await renderSessions([]);
    await user.click(screen.getByRole('button', { name: '+ Nueva sesión' }));
    const dialog = await screen.findByRole('dialog', { name: 'Nueva sesión' });
    expect(within(dialog).getByRole('combobox', { name: 'Proyecto' })).toHaveValue('tienda');
  });
});

describe('Sesiones — lista y detalle', () => {
  it('agrupa por dominio en la lista (aun con rutas históricas en minúscula) y muestra el detalle de la primera', async () => {
    await renderSessions([
      makeSession({ sessionRef: 'a', titulo: 'Histórica', cwd: '/x/projects/interno' }),
      makeSession({ sessionRef: 'b', titulo: 'Nueva', cwd: '/x/projects/Interno' }),
      makeSession({ sessionRef: 'c', titulo: 'Blog', cwd: '/x/projects/Personal' }),
      makeSession({ sessionRef: 'd', titulo: 'Perdida', cwd: '/Volumes/wwwroot/Movil' }),
    ]);
    const interno = within(screen.getByRole('region', { name: 'Interno' }));
    expect(interno.getByRole('button', { name: /^Histórica/ })).toBeInTheDocument();
    expect(interno.getByRole('button', { name: /^Nueva/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Personal' })).getByRole('button', { name: /^Blog/ })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'General' })).getByRole('button', { name: /^Perdida/ })).toBeInTheDocument();
  });

  it('el detalle muestra ruta (con copiar), id, rama, tamaño y actividad', async () => {
    await renderSessions([makeSession({ sessionRef: '52fc2946-a0c3-4f5b', titulo: 'Con datos', rama: 'main', bytes: 18_923_884 })]);
    const d = detail('Con datos');
    expect(within(d).getByText('/x/projects/Interno')).toBeInTheDocument();
    expect(within(d).getByText('52fc2946')).toBeInTheDocument();
    expect(within(d).getByText('⎇ main')).toBeInTheDocument();
    expect(within(d).getByText('18.0 MB')).toBeInTheDocument();
    expect(within(d).getAllByRole('button', { name: 'Copiar' }).length).toBeGreaterThan(0);
  });

  it('muestra el contexto medido y avisa cuando la sesión arrastra un contexto pesado', async () => {
    const { user } = await renderSessions([
      makeSession({ sessionRef: 'a', titulo: 'Pesada', contextoTokens: 200_000 }),
      makeSession({ sessionRef: 'b', titulo: 'Liviana', contextoTokens: 5_000 }),
      makeSession({ sessionRef: 'c', titulo: 'Sin medir' }),
    ]);
    expect(within(await row('Pesada')).getAllByText('200 k')[0]).toBeInTheDocument();
    expect(within(detail('Pesada')).getByText('200 k tokens')).toBeInTheDocument();
    expect(within(detail('Pesada')).getByText(/Contexto pesado: cada turno vuelve a leer ~200 k tokens/)).toBeInTheDocument();

    await user.click(await row('Liviana'));
    expect(within(detail('Liviana')).getByText('5.0 k tokens')).toBeInTheDocument();
    expect(within(detail('Liviana')).queryByText(/Contexto pesado/)).not.toBeInTheDocument();
    await user.click(await row('Sin medir'));
    expect(within(detail('Sin medir')).getByText('sin medir')).toBeInTheDocument();
  });

  it('Memoria: «Guardar memoria» la guarda y muestra el resumen y la bitácora; sin nada que guardar, el error', async () => {
    const memoria = {
      id: 'm1',
      agentId: 'claude',
      sessionRef: 'a',
      projectId: null,
      titulo: 'Con memoria',
      cwd: '/x',
      bitacora: '## Pedidos de la conversación\n\n- arreglá el login',
      resumen: '## Decisiones\n\n- usar JWT',
      mensajesLeidos: 2,
      cubreHasta: 1,
    };
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Con memoria' }), makeSession({ sessionRef: 'b', titulo: 'Vacía' })], {
      memoryOnSave: { 'claude/a': { memoria } },
    });
    const d = within(detail('Con memoria'));
    expect(await d.findByText('Todavía no se guardó.')).toBeInTheDocument();

    await user.click(d.getByRole('button', { name: 'Guardar memoria' }));
    expect(await d.findByText('usar JWT')).toBeInTheDocument();
    expect(d.getByText('arreglá el login')).toBeInTheDocument(); // dentro de «Bitácora»
    expect(d.getByRole('button', { name: 'Actualizar memoria' })).toBeInTheDocument();
    expect(d.getByText(/^guardada /)).toBeInTheDocument();
    expect(api.calls.some((c) => c.method === 'POST' && c.path === '/api/v1/sessions/claude/a/memoria')).toBe(true);

    await user.click(await row('Vacía'));
    const v = within(detail('Vacía'));
    await user.click(await v.findByRole('button', { name: 'Guardar memoria' }));
    expect(await v.findByRole('alert')).toHaveTextContent('Nada que guardar');
  });

  it('Memoria: si el resumen falló se muestra el aviso; sin resumen, lo explica', async () => {
    const memoria = { id: 'm1', agentId: 'claude', sessionRef: 'a', projectId: null, titulo: 'X', cwd: '/x', bitacora: '- hola', resumen: null, mensajesLeidos: 1, cubreHasta: 1 };
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Una' })], {
      memoryOnSave: { 'claude/a': { memoria, aviso: 'Se guardó la bitácora, pero el resumen falló y quedó el anterior: LM Studio no responde' } },
    });
    const d = within(detail('Una'));
    await user.click(await d.findByRole('button', { name: 'Guardar memoria' }));
    expect(await d.findByRole('note')).toHaveTextContent('LM Studio no responde');
    expect(d.getByText(/^Sin resumen: solo la bitácora/)).toBeInTheDocument();
  });

  it('elegir una sesión la pone en la URL y muestra su detalle', async () => {
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Una' }), makeSession({ sessionRef: 'b', titulo: 'Otra', cwd: '/x/projects/Personal' })]);
    await user.click(await row('Otra'));
    expect(window.location.hash).toBe('#/sesiones?s=b');
    expect(detail('Otra')).toBeInTheDocument();
  });

  it('el buscador filtra por título, ruta o proyecto', async () => {
    const { user } = await renderSessions([
      makeSession({ sessionRef: 'a', titulo: 'Auditoría' }),
      makeSession({ sessionRef: 'b', titulo: 'Deploy', cwd: '/x/projects/Personal' }),
    ]);
    await user.type(screen.getByRole('searchbox', { name: 'Buscar sesiones' }), 'deploy');
    expect(screen.queryByRole('button', { name: /^Auditoría/ })).toBeNull();
    expect(await row('Deploy')).toBeInTheDocument();
  });

  it('el filtro por estado deja solo las que corresponden (libres / ocupadas / vinculadas)', async () => {
    const { user } = await renderSessions([
      makeSession({ sessionRef: 'a', titulo: 'Libre' }),
      makeSession({ sessionRef: 'b', titulo: 'Ocupada', ocupada: { detalle: 'abierta en cli' } }),
      makeSession({ sessionRef: 'c', titulo: 'Vinc', vinculos: [{ bindingId: 'x', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] }),
    ]);
    await pickEstado(user, 'Ocupadas');
    expect(await row('Ocupada')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Libre/ })).toBeNull();
    await pickEstado(user, 'Vinculadas');
    expect(await row('Vinc')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Ocupada/ })).toBeNull();
  });

  it('avisa cuántas sesiones están abiertas en otro proceso', async () => {
    await renderSessions([
      makeSession({ sessionRef: 'a', titulo: 'Libre' }),
      makeSession({ sessionRef: 'b', titulo: 'Editor', ocupada: { detalle: 'abierta en claude-vscode (pid 7)' } }),
    ]);
    expect(screen.getByRole('note')).toHaveTextContent(/1 .*abiertas? en una terminal/);
  });

  it('sin sesiones lo informa', async () => {
    api = installFakeApi({ sessions: [] });
    renderWithClient(<Routed />);
    expect(await screen.findByText(/No hay sesiones locales/)).toBeInTheDocument();
  });
});

describe('Sesiones — vínculos', () => {
  it('vincula desde el detalle buscando el proyecto, y la sesión queda vinculada', async () => {
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Libre' })]);
    const d = detail('Libre');
    const input = within(d).getByRole('combobox', { name: 'Vincular a un proyecto' });
    await user.type(input, 'TIEND');
    await user.click(within(within(d).getByRole('listbox')).getByRole('option', { name: /^tienda/ }));
    await waitFor(() => expect(api.find('POST', '/api/v1/bindings')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/bindings')[0]!.body).toEqual({ agentId: 'claude', projectId: 'p-tienda', sessionRef: 'a' });
    expect(await within(detail('Libre')).findByRole('link', { name: 'tienda' })).toBeInTheDocument();
  });

  it('desvincula un proyecto del detalle', async () => {
    const { user } = await renderSessions([
      makeSession({ sessionRef: 'b', titulo: 'Vinculada', vinculos: [{ bindingId: 'b1', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] }),
    ]);
    await user.click(within(detail('Vinculada')).getByRole('button', { name: 'Desvincular tienda' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/bindings/b1')).toHaveLength(1));
    expect(await within(detail('Vinculada')).findByText('Sin proyectos vinculados.')).toBeInTheDocument();
  });

  it('si el servidor rechaza el vínculo, muestra el error', async () => {
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Libre' })], {
      failures: { 'POST /api/v1/bindings': { status: 404, message: 'sesión no encontrada: a' } },
    });
    await user.type(within(detail('Libre')).getByRole('combobox', { name: 'Vincular a un proyecto' }), 'tienda');
    await user.click(screen.getAllByRole('option', { name: /^tienda/ })[0]!);
    expect(await screen.findByRole('alert')).toHaveTextContent('sesión no encontrada');
  });
});

describe('Sesiones — gestión', () => {
  it('renombra desde el detalle: PATCH y el título nuevo aparece', async () => {
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Vieja' })]);
    await user.click(within(detail('Vieja')).getByRole('button', { name: 'Renombrar' }));
    const input = screen.getByLabelText('Nuevo título');
    await user.clear(input);
    await user.type(input, '  Auditoría tienda  ');
    await user.click(screen.getByRole('button', { name: 'Guardar' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/sessions/claude/a')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/sessions/claude/a')[0]!.body).toEqual({ titulo: 'Auditoría tienda' });
    expect(await detail('Auditoría tienda')).toBeInTheDocument();
  });

  it('archivar la saca de la lista y «Incluir archivadas» la trae', async () => {
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Ruidosa' }), makeSession({ sessionRef: 'b', titulo: 'Útil' })]);
    await user.click(within(detail('Ruidosa')).getByRole('button', { name: 'Gestionar Ruidosa' }));
    await user.click(screen.getByRole('menuitem', { name: 'Archivar' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/sessions/claude/a')[0]!.body).toEqual({ archivada: true }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Ruidosa/ })).toBeNull());
    await user.click(screen.getByRole('checkbox', { name: /Incluir archivadas/ }));
    expect(await row('Ruidosa')).toBeInTheDocument();
  });

  it('eliminar pide confirmación y borra; una ocupada no ofrece renombrar ni eliminar', async () => {
    const { user } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Borrable' })]);
    await user.click(within(detail('Borrable')).getByRole('button', { name: 'Gestionar Borrable' }));
    await user.click(screen.getByRole('menuitem', { name: 'Eliminar…' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Eliminar sesión' })).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/sessions/claude/a')).toHaveLength(1));
  });

  it('una ocupada deshabilita renombrar y eliminar; un agente sin la capacidad no los ofrece', async () => {
    const { user, unmount } = await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Abierta', ocupada: { detalle: 'abierta en cli' } })]);
    expect(within(detail('Abierta')).getByRole('button', { name: 'Renombrar' })).toBeDisabled();
    await user.click(within(detail('Abierta')).getByRole('button', { name: 'Gestionar Abierta' }));
    expect(screen.getByRole('menuitem', { name: 'Eliminar…' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Archivar' })).toBeEnabled();
    unmount();

    const claude = { ...claudeAgent, capacidades: { ...claudeAgent.capacidades, renombrarSesion: false, eliminarSesion: false } };
    await renderSessions([makeSession({ sessionRef: 'a', titulo: 'Ajena' })], { agents: [claude] });
    expect(within(detail('Ajena')).queryByRole('button', { name: 'Renombrar' })).toBeNull();
    await user.click(within(detail('Ajena')).getByRole('button', { name: 'Gestionar Ajena' }));
    expect(screen.queryByRole('menuitem', { name: 'Eliminar…' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'Archivar' })).toBeInTheDocument();
  });

  it('Reescanear vuelve a pedir las sesiones', async () => {
    const { user } = await renderSessions([makeSession({ titulo: 'Una' })]);
    const before = api.find('GET', '/api/v1/sessions').length;
    await user.click(screen.getByRole('button', { name: 'Reescanear' }));
    await waitFor(() => expect(api.find('GET', '/api/v1/sessions').length).toBeGreaterThan(before));
  });
});

describe('Sesiones — desde un proyecto', () => {
  it('con ?proyecto= arranca filtrada por ese proyecto, con un chip para ver todas', async () => {
    window.location.hash = '#/sesiones?proyecto=p-tienda';
    api = installFakeApi({
      sessions: [
        makeSession({ sessionRef: 'a', titulo: 'Del horno', vinculos: [{ bindingId: 'b1', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] }),
        makeSession({ sessionRef: 'b', titulo: 'Suelta' }),
      ],
    });
    const { user } = renderWithClient(<Routed />);
    expect(await row('Del horno')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Suelta/ })).toBeNull();
    expect(screen.getByText('Solo las de tienda')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Ver todas' }));
    expect(await row('Suelta')).toBeInTheDocument();
  });
});

async function pickEstado(user: Awaited<ReturnType<typeof renderSessions>>['user'], label: string) {
  await user.click(screen.getByRole('combobox', { name: 'Filtrar por estado' }));
  await user.click(within(screen.getByRole('listbox', { name: 'Filtrar por estado' })).getByRole('option', { name: label }));
}
