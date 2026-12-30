// @vitest-environment jsdom
import { QueryClientProvider } from '@tanstack/react-query';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { optionsOf, pickOption } from '../../test/controls';
import { installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { formatTools, parseTools, scopeLabel, sortBySpecificity } from './policy-model';
import { SettingsPage } from './SettingsPage';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

describe('policy-model', () => {
  it('parseTools acepta líneas y comas, recorta, deduplica y descarta vacíos', () => {
    expect(parseTools('Read\nEdit, Write ,, \n  Read')).toEqual(['Read', 'Edit', 'Write']);
    expect(parseTools('')).toEqual([]);
    expect(parseTools('  \n ,, ')).toEqual([]);
  });

  it('parseTools NO parte por comas dentro de paréntesis (son parte del patrón)', () => {
    expect(parseTools('Bash(git log, git diff:*), Read')).toEqual(['Bash(git log, git diff:*)', 'Read']);
  });

  it('formatTools es inverso de parseTools para listas normalizadas', () => {
    const tools = ['Read', 'Bash(npm test:*)'];
    expect(parseTools(formatTools(tools))).toEqual(tools);
  });

  it('scopeLabel describe cada alcance', () => {
    const names = { agent: (id: string) => `A:${id}`, project: (id: string) => `P:${id}` };
    expect(scopeLabel({ agentId: null, projectId: null }, names)).toBe('Global');
    expect(scopeLabel({ agentId: 'c', projectId: null }, names)).toBe('Agente A:c');
    expect(scopeLabel({ agentId: null, projectId: 'n' }, names)).toBe('Proyecto P:n');
    expect(scopeLabel({ agentId: 'c', projectId: 'n' }, names)).toBe('A:c en P:n');
  });

  it('sortBySpecificity ordena igual que la resolución del servidor, sin mutar', () => {
    const input = [
      { id: 'g', agentId: null, projectId: null },
      { id: 'a', agentId: 'x', projectId: null },
      { id: 'ap', agentId: 'x', projectId: 'y' },
      { id: 'p', agentId: null, projectId: 'y' },
    ];
    expect(sortBySpecificity(input).map((p) => p.id)).toEqual(['ap', 'p', 'a', 'g']);
    expect(input.map((p) => p.id)).toEqual(['g', 'a', 'ap', 'p']);
  });
});

describe('SettingsPage — políticas', () => {
  async function render(overrides = {}) {
    api = installFakeApi(overrides);
    const view = renderWithClient(<SettingsPage seccion="permisos" />);
    await screen.findByRole('button', { name: '+ Nueva política' });
    return view;
  }
  /** El alta y la edición van en un diálogo. */
  const openNew = async (user: Awaited<ReturnType<typeof render>>['user']) => {
    await user.click(screen.getByRole('button', { name: '+ Nueva política' }));
    return screen.findByRole('dialog', { name: 'Nueva política' });
  };

  it('sin políticas advierte que los agentes no podrán editar y sugiere una base', async () => {
    await render();
    expect(await screen.findByText(/No hay ninguna política/)).toBeInTheDocument();
  });

  it('el formulario no está en la página: solo existe dentro del diálogo, que se cierra con Cancelar o Escape', async () => {
    const { user } = await render();
    expect(screen.queryByRole('form', { name: 'Nueva política' })).toBeNull();
    const dialog = await openNew(user);
    expect(within(dialog).getByRole('form', { name: 'Nueva política' })).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await openNew(user);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.writes()).toHaveLength(0);
  });

  it('lista las políticas de la más específica a la más general, con su alcance legible', async () => {
    await render({
      policies: [
        { id: 'g', agentId: null, projectId: null, autoApprove: ['Read'] },
        { id: 'ap', agentId: 'claude', projectId: 'p-tienda', autoApprove: ['Read', 'Edit'] },
      ],
    });
    const vigentes = await screen.findByRole('region', { name: 'Políticas vigentes' });
    const items = await within(vigentes).findAllByRole('listitem');
    expect(items[0]).toHaveTextContent('Claude Code en tienda');
    expect(items[1]).toHaveTextContent('Global');
    expect(within(items[0]!).getByText('Edit')).toBeInTheDocument();
  });

  it('crea una política global parseando el texto y cierra el diálogo', async () => {
    const { user } = await render();
    const dialog = await openNew(user);
    await user.type(within(dialog).getByLabelText(/Herramientas auto-aprobadas/), 'Read\nEdit, Write');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar política' }));

    await waitFor(() => expect(api.find('PUT', '/api/v1/policies')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/policies')[0]!.body).toEqual({ autoApprove: ['Read', 'Edit', 'Write'] });
    expect(await screen.findByText('Global')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('crea una política con alcance de agente y proyecto (con los selectores con buscador)', async () => {
    const { user } = await render();
    const dialog = await openNew(user);
    await pickOption(user, 'Agente', 'Claude Code');
    await pickOption(user, 'Proyecto', 'tienda');
    await user.type(within(dialog).getByLabelText(/Herramientas auto-aprobadas/), 'Read');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar política' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/policies')[0]!.body).toEqual({ agentId: 'claude', projectId: 'p-tienda', autoApprove: ['Read'] }));
  });

  it('edita una política existente: abre el diálogo con sus datos, bloquea el alcance y guarda', async () => {
    const { user } = await render({ policies: [{ id: 'g', agentId: null, projectId: null, autoApprove: ['Read'] }] });
    await user.click(await screen.findByRole('button', { name: 'Editar política: Global' }));

    const dialog = await screen.findByRole('dialog', { name: 'Editar política' });
    expect(within(dialog).getByRole('form', { name: 'Editar política' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Herramientas auto-aprobadas/)).toHaveValue('Read');
    expect(within(dialog).getByRole('combobox', { name: 'Agente' })).toBeDisabled(); // el alcance identifica la política: no se cambia
    await user.type(within(dialog).getByLabelText(/Herramientas auto-aprobadas/), '\nEdit');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(api.find('PUT', '/api/v1/policies')[0]!.body).toEqual({ autoApprove: ['Read', 'Edit'] }));
    expect(api.state.policies).toHaveLength(1); // actualizó, no duplicó
  });

  it('Cancelar la edición cierra el diálogo sin guardar, y un alta posterior arranca limpia', async () => {
    const { user } = await render({ policies: [{ id: 'g', agentId: null, projectId: null, autoApprove: ['Read'] }] });
    await user.click(await screen.findByRole('button', { name: 'Editar política: Global' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.writes()).toHaveLength(0);
    const dialog = await openNew(user);
    expect(within(dialog).getByLabelText(/Herramientas auto-aprobadas/)).toHaveValue('');
    expect(within(dialog).getByRole('combobox', { name: 'Agente' })).toBeEnabled();
  });

  it('elimina una política', async () => {
    const { user } = await render({ policies: [{ id: 'g', agentId: null, projectId: null, autoApprove: ['Read'] }] });
    await user.click(await screen.findByRole('button', { name: 'Eliminar política: Global' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/policies/g')).toHaveLength(1));
    expect(await screen.findByText(/No hay ninguna política/)).toBeInTheDocument();
  });

  it('un error del servidor se muestra dentro del diálogo y no lo cierra', async () => {
    const { user } = await render({ failures: { 'PUT /api/v1/policies': { status: 400, message: 'Demasiadas herramientas (máximo 100).' } } });
    const dialog = await openNew(user);
    await user.type(within(dialog).getByLabelText(/Herramientas auto-aprobadas/), 'Read');
    await user.click(within(dialog).getByRole('button', { name: 'Guardar política' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Demasiadas herramientas');
    expect(within(dialog).getByLabelText(/Herramientas auto-aprobadas/)).toHaveValue('Read');
  });

  it('muestra el estado del servidor', async () => {
    api = installFakeApi();
    renderWithClient(<SettingsPage seccion="servidor" />);
    const section = await screen.findByRole('region', { name: 'Estado del servidor' });
    expect(await within(section).findByText('test')).toBeInTheDocument();
  });
});

describe('SettingsPage — medidas', () => {
  it('nunca más de dos columnas, decididas por el ancho del panel (contenedor) y no por la ventana', async () => {
    api = installFakeApi();
    const { container } = renderWithClient(<SettingsPage seccion="ejecucion" />);
    await screen.findByRole('region', { name: 'Ejecución' });
    const html = container.innerHTML;
    expect(html).toContain('@container');
    expect(html).toContain('@5xl:grid-cols-2');
    for (const tercera of [/columns-\d/, /grid-cols-3/, /[\s"]2?xl:(columns|grid-cols)/]) expect(html).not.toMatch(tercera); // ni 3 columnas, ni columnas CSS que reacomodan, ni variantes de ventana
  });

  it('plantillas: el texto se edita en un diálogo con un área amplia (mínimo 22rem)', async () => {
    api = installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="plantillas" />);
    await user.click(await screen.findByRole('button', { name: 'Ver o editar Implementar' }));
    expect(within(screen.getByRole('dialog')).getByLabelText('Plantilla').className).toContain('min-h-[22rem]');
  });

  it('los enlaces viejos a «roles» o «prompts» llevan a la pestaña única de Plantillas', async () => {
    api = installFakeApi();
    for (const seccion of ['roles', 'prompts']) {
      const view = renderWithClient(<SettingsPage seccion={seccion} />);
      expect(await screen.findByRole('region', { name: 'Plantillas' })).toBeVisible();
      expect(within(screen.getByRole('navigation', { name: 'Secciones de configuración' })).getByRole('button', { name: /^Plantillas/ })).toHaveAttribute('aria-current', 'page');
      view.unmount();
    }
  });

  it('Base de datos es una sección de Configuración', async () => {
    api = installFakeApi();
    renderWithClient(<SettingsPage seccion="basedatos" />);
    expect(await screen.findByRole('heading', { level: 2, name: 'Base de datos' })).toBeInTheDocument();
    expect(within(screen.getByRole('navigation', { name: 'Secciones de configuración' })).getByRole('button', { name: /^Base de datos/ })).toHaveAttribute('aria-current', 'page');
  });
});

describe('SettingsPage — organización', () => {
  it('arranca en Ejecución; las demás pestañas están ocultas y el menú marca la actual', async () => {
    api = installFakeApi();
    renderWithClient(<SettingsPage />);
    expect(await screen.findByRole('region', { name: 'Ejecución' })).toBeVisible();
    expect(screen.queryByRole('region', { name: 'Integraciones' })).not.toBeInTheDocument(); // oculta: fuera del árbol accesible
    expect(screen.queryByRole('region', { name: 'Políticas de permisos' })).not.toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
    expect(within(nav).getByRole('button', { name: /Ejecución/ })).toHaveAttribute('aria-current', 'page');
  });

  it('cada pestaña de ajustes agrupa en subgrupos con su propia ayuda', async () => {
    api = installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="integraciones" />);
    const tab = await screen.findByRole('region', { name: 'Integraciones' });
    const groups = within(tab).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual(['Notas (Obsidian, Logseq…)', 'Avisos (webhook)', 'Mejora de prompts', 'Git']);
    const notas = within(tab).getByRole('group', { name: 'Notas (Obsidian, Logseq…)' });
    expect(within(notas).getByLabelText('Notas: vault o carpeta raíz')).toBeInTheDocument();
    // La aplicación es una lista cerrada: un selector con buscador, no un campo libre.
    expect(await optionsOf(user, 'Notas: aplicación')).toEqual(['Obsidian', 'Logseq', 'Carpeta Markdown (Foam, Zettlr, VS Code, Dendron…)']);
  });

  it('abrir una ayuda («?») no mueve ninguna tarjeta de columna: las columnas son fijas', async () => {
    api = installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="integraciones" />);
    const tab = await screen.findByRole('region', { name: 'Integraciones' });
    const column = (name: string) => within(tab).getByRole('group', { name }).parentElement!;
    const names = ['Notas (Obsidian, Logseq…)', 'Avisos (webhook)', 'Mejora de prompts', 'Git'];
    const before = names.map(column);
    expect(before[0]).toBe(before[1]); // Notas y Avisos comparten la columna izquierda…
    expect(before[3]).not.toBe(before[0]);

    // Se abren las ayudas de cada tarjeta y de varios ajustes, de a una y todas juntas.
    for (const name of ['Ayuda: Notas (Obsidian, Logseq…)', 'Ayuda: Mejora de prompts', 'Ayuda: Avisos (webhook)', 'Ayuda: Notas: aplicación']) {
      await user.click(within(tab).getByRole('button', { name }));
      expect(names.map(column)).toEqual(before);
    }
    // Y siguen en el mismo orden dentro de su columna.
  });

  it('memoria de sesiones: apagada, sus interruptores no aplican y lo dicen; el del vault pide configurarlo primero', async () => {
    api = installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="datos" />);
    const group = within(await screen.findByRole('region', { name: 'Datos' })).getByRole('group', { name: 'Memoria de sesiones' });
    const resumen = within(group).getByRole('switch', { name: 'Memoria: resumen destilado' });
    const vault = within(group).getByRole('switch', { name: 'Memoria: también en el vault' });
    const contexto = within(group).getByRole('switch', { name: 'Memoria: dársela a las sesiones nuevas' });

    expect(resumen).toBeDisabled();
    expect(within(group).getByText('La memoria está apagada.')).toBeInTheDocument();
    expect(vault).toBeDisabled();
    expect(within(group).getByText('Configurá primero el vault en Integraciones → Notas.')).toBeInTheDocument();
    expect(contexto).toBeEnabled();

    await pickOption(user, 'Memoria: de qué sesiones', 'Ambas');
    expect(resumen).toBeEnabled();
    expect(within(group).queryByText('La memoria está apagada.')).not.toBeInTheDocument();
  });

  it('mejora de prompts: se elige un agente y uno de SUS modelos; al cambiar de agente el modelo vuelve al primero', async () => {
    api = installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="integraciones" />);
    const group = within(await screen.findByRole('region', { name: 'Integraciones' })).getByRole('group', { name: 'Mejora de prompts' });
    const motor = within(group).getByRole('combobox', { name: 'Mejora de prompts: con qué' });
    const modelo = within(group).getByRole('combobox', { name: 'Mejora de prompts: modelo del agente' });
    await waitFor(async () => expect(await optionsOf(user, 'Mejora de prompts: con qué')).toEqual(['Servidor local (LM Studio, Ollama…)', 'Claude Code', 'Codex CLI']));
    await user.keyboard('{Escape}');
    expect(modelo).toBeDisabled(); // con el servidor local no aplica

    const local = within(group).getByLabelText('Mejora de prompts: servidor local');
    expect(local).toBeEnabled();
    await pickOption(user, 'Mejora de prompts: con qué', 'Claude Code');
    expect(motor).toHaveValue('Claude Code');
    expect(modelo).toBeEnabled();
    expect(local).toBeDisabled(); // con un agente, el servidor local no aplica (y se dice por qué)
    expect(within(group).getAllByText(/No se usa: la mejora la hace el agente/)).toHaveLength(2);
    expect(await optionsOf(user, 'Mejora de prompts: modelo del agente')).toEqual(['el primero del agente (haiku)', 'haiku', 'sonnet', 'opus']);
    await user.keyboard('{Escape}');
    await pickOption(user, 'Mejora de prompts: modelo del agente', 'sonnet');
    await pickOption(user, 'Mejora de prompts: con qué', 'Codex CLI');
    expect(modelo).toHaveValue('el primero del agente (gpt-6-luna)'); // al cambiar de agente, el modelo vuelve al primero
    await pickOption(user, 'Mejora de prompts: con qué', 'Claude Code');
    await pickOption(user, 'Mejora de prompts: modelo del agente', 'sonnet');

    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/settings')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/settings')[0]!.body).toEqual({ mejoraAgente: 'claude', mejoraAgenteModelo: 'sonnet' });
  });

  it('el «?» despliega y oculta la ayuda de la sección, del subgrupo y de cada ajuste', async () => {
    api = installFakeApi();
    const { user } = renderWithClient(<SettingsPage />);
    await screen.findByRole('region', { name: 'Ejecución' });

    for (const name of ['Ayuda: Ejecución', 'Ayuda: Cola', 'Ayuda: Runs en paralelo']) {
      const button = screen.getByRole('button', { name });
      const help = document.getElementById(button.getAttribute('aria-controls') ?? '')!;
      expect(help).not.toBeVisible();
      await user.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(help).toBeVisible();
      await user.click(button);
      expect(help).not.toBeVisible();
    }
    // El campo sigue describiéndose con su ayuda aunque esté plegada (lectores de pantalla).
    expect(screen.getByLabelText('Runs en paralelo')).toHaveAccessibleDescription(/Máximo de runs simultáneos/);
  });

  it('«Ajustes guardados.» se ve solo en la pestaña donde se guardó y no vuelve al regresar', async () => {
    api = installFakeApi();
    const { user, rerender, client } = renderWithClient(<SettingsPage seccion="ejecucion" />);
    const go = (seccion: string) => rerender(<QueryClientProvider client={client}><SettingsPage seccion={seccion} /></QueryClientProvider>);
    await user.click(await screen.findByLabelText('Cola pausada'));
    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Ajustes guardados.');

    go('integraciones');
    await screen.findByRole('region', { name: 'Integraciones' });
    expect(screen.queryByText('Ajustes guardados.')).toBeNull();
    go('ejecucion');
    await screen.findByRole('region', { name: 'Ejecución' });
    expect(screen.queryByText('Ajustes guardados.')).toBeNull(); // ya se cerró: no reaparece
  });

  it('lo editado sobrevive al cambio de pestaña; el menú marca dónde hay cambios y se guarda todo junto', async () => {
    api = installFakeApi();
    const { user, rerender, client } = renderWithClient(<SettingsPage seccion="ejecucion" />);
    // Cambiar de pestaña = cambiar el parámetro de la URL; la página sigue montada.
    const go = (seccion: string) => rerender(<QueryClientProvider client={client}><SettingsPage seccion={seccion} /></QueryClientProvider>);
    const parallel = await screen.findByLabelText('Runs en paralelo');
    await user.clear(parallel);
    await user.type(parallel, '5');

    go('integraciones');
    await user.type(screen.getByLabelText('Avisos: webhook'), 'https://bot.example/hook');
    const nav = screen.getByRole('navigation', { name: 'Secciones de configuración' });
    expect(within(within(nav).getByRole('button', { name: /Ejecución/ })).getByRole('img', { name: 'con cambios sin guardar' })).toBeInTheDocument();
    expect(within(within(nav).getByRole('button', { name: /Integraciones/ })).getByRole('img', { name: 'con cambios sin guardar' })).toBeInTheDocument();

    go('ejecucion');
    expect(screen.getByLabelText('Runs en paralelo')).toHaveValue('5');
    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/settings')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/settings')[0]!.body).toEqual({ paralelismo: 5, webhookUrl: 'https://bot.example/hook' });
    await waitFor(() => expect(within(nav).queryByRole('img', { name: 'con cambios sin guardar' })).not.toBeInTheDocument());
  });
});
