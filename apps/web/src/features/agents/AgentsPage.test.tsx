// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentView, codexAgent, emptyAgentUsage, installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { pickOption } from '../../test/controls';
import { AgentsPage } from './AgentsPage';

let api: FakeApi;
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const estado = (over: object = {}) => ({ agentId: 'x', saludable: true, version: '1.2.3', modelosDetectados: null, ultimoProbeAt: Date.now() - 60_000, detalle: null, ...over });
const card = (name: string) => screen.getByRole('listitem', { name: `Agente ${name}` });

describe('AgentsPage', () => {
  it('muestra cada agente con su estado, versión y capacidades', async () => {
    api = installFakeApi({ agents: [agentView({ estado: estado() }), agentView({ id: 'ollama', tipo: 'opencode', nombre: 'Ollama', estado: estado({ saludable: false, detalle: 'No se pudo consultar http://localhost:11434/v1/models' }), runner: { provider: 'ollama', baseURL: 'http://localhost:11434/v1' } })] });
    renderWithClient(<AgentsPage />);

    const claude = await screen.findByRole('listitem', { name: 'Agente Claude Code' });
    expect(within(claude).getByText('Disponible')).toBeInTheDocument();
    expect(within(claude).getByText(/1\.2\.3/)).toBeInTheDocument();
    expect(within(claude).getByRole('list', { name: 'Capacidades' })).toBeInTheDocument();

    const ollama = card('Ollama');
    expect(within(ollama).getByText('No disponible')).toBeInTheDocument();
    expect(within(ollama).getByText(/No se pudo consultar/)).toBeInTheDocument();
    expect(within(ollama).getByText(/proveedor ollama/)).toBeInTheDocument();
  });

  it('un agente nunca chequeado dice "Sin chequear"', async () => {
    api = installFakeApi({ agents: [agentView()] });
    renderWithClient(<AgentsPage />);
    expect(await screen.findByText('Sin chequear')).toBeInTheDocument();
  });

  it('Chequear actualiza ese agente con el resultado del servidor', async () => {
    api = installFakeApi({ agents: [agentView()], probeResults: { claude: { estado: estado({ version: '9.9.9' }) } } });
    const { user } = renderWithClient(<AgentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Chequear Claude Code' }));
    expect(await screen.findByText('Disponible')).toBeInTheDocument();
    expect(screen.getByText(/9\.9\.9/)).toBeInTheDocument();
    expect(api.find('POST', '/api/v1/agents/claude/probe')).toHaveLength(1);
  });

  it('Chequear todos refresca la lista completa', async () => {
    api = installFakeApi({ agents: [agentView(), agentView({ id: 'b', nombre: 'Otro' })], probeResults: { claude: { estado: estado() }, b: { estado: estado({ saludable: false }) } } });
    const { user } = renderWithClient(<AgentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Chequear todos' }));
    await waitFor(() => expect(screen.getByText('No disponible')).toBeInTheDocument());
    expect(screen.getByText('Disponible')).toBeInTheDocument();
  });

  it('un error del servidor se muestra y no rompe la pantalla', async () => {
    api = installFakeApi({ agents: [agentView()], failures: { 'POST /api/v1/agents/claude/probe': { status: 500, message: 'Error interno' } } });
    const { user } = renderWithClient(<AgentsPage />);
    await user.click(await screen.findByRole('button', { name: 'Chequear Claude Code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Error interno');
    expect(screen.getByText('Claude Code')).toBeInTheDocument();
  });

  describe('modelos descubiertos', () => {
    const withDiscrepancy = () =>
      agentView({
        modelos: ['sonnet', 'viejo'],
        estado: estado({ modelosDetectados: ['sonnet', 'nuevo-1', 'nuevo-2'] }),
        discrepancias: { declaradosNoDetectados: ['viejo'], detectadosNoDeclarados: ['nuevo-1', 'nuevo-2'] },
      });

    it('avisa de los declarados que no existen y de los disponibles sin declarar', async () => {
      api = installFakeApi({ agents: [withDiscrepancy()] });
      renderWithClient(<AgentsPage />);
      expect(await screen.findByRole('status')).toHaveTextContent(/no los lista: viejo/);
      expect(screen.getByText(/Disponibles sin declarar \(2\): nuevo-1, nuevo-2/)).toBeInTheDocument();
    });

    it('"Agregar a los sugeridos" suma los detectados sin perder los declarados', async () => {
      api = installFakeApi({ agents: [withDiscrepancy()] });
      const { user } = renderWithClient(<AgentsPage />);
      await user.click(await screen.findByRole('button', { name: 'Agregar a los sugeridos' }));
      await waitFor(() => expect(api.find('PATCH', '/api/v1/agents/claude')).toHaveLength(1));
      expect(api.find('PATCH', '/api/v1/agents/claude')[0]!.body).toEqual({ modelos: ['sonnet', 'viejo', 'nuevo-1', 'nuevo-2'] });
    });

    it('sin discrepancias no muestra avisos', async () => {
      api = installFakeApi({ agents: [agentView({ estado: estado({ modelosDetectados: ['haiku'] }), discrepancias: { declaradosNoDetectados: [], detectadosNoDeclarados: [] } })] });
      renderWithClient(<AgentsPage />);
      await screen.findByText('Disponible');
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByText(/Disponibles sin declarar/)).toBeNull();
    });
  });

  describe('chip de la clave de API', () => {
    const clave = (over: object) => ({ envKey: 'DEEPSEEK_API_KEY', presente: false, origen: null, ...over }) as never;

    it('dice "API configurada" o "Sin API configurada" y nunca nombra la variable ni su estado en texto suelto', async () => {
      api = installFakeApi({ agents: [agentView({ id: 'a', nombre: 'A', clave: clave({ presente: true, origen: 'entorno' }) }), agentView({ id: 'b', nombre: 'B', clave: clave({}) }), agentView({ id: 'c', nombre: 'C' })] });
      renderWithClient(<AgentsPage />);
      await screen.findByText('API configurada');
      expect(within(card('A')).getByText('API configurada')).toBeInTheDocument();
      expect(within(card('B')).getByText('Sin API configurada')).toBeInTheDocument();
      expect(within(card('C')).queryByText(/API configurada/)).toBeNull(); // sin clave de API: sin chip
      expect(screen.queryByText(/NO está definida/)).toBeNull();
      expect(screen.queryByText(/definida en el entorno/)).toBeNull();
    });
  });

  describe('conexión CLI / API', () => {
    const dual = { conexion: { activa: 'cli' as const, disponibles: ['cli' as const, 'api' as const], apiEnvKey: 'MI_CLAVE_API', apiEnvKeyPresente: true } };

    it('un agente con una sola conexión no muestra el interruptor', async () => {
      api = installFakeApi({ agents: [agentView()] });
      renderWithClient(<AgentsPage />);
      await screen.findByText('Claude Code');
      expect(screen.queryByRole('group', { name: /Conexión de/ })).toBeNull();
    });

    it('cambia a la API con el interruptor y manda solo la conexión', async () => {
      api = installFakeApi({ agents: [agentView(dual)] });
      const { user } = renderWithClient(<AgentsPage />);
      const group = await screen.findByRole('group', { name: 'Conexión de Claude Code' });
      expect(within(group).getByRole('button', { name: 'CLI (suscripción)' })).toHaveAttribute('aria-pressed', 'true');
      await user.click(within(group).getByRole('button', { name: 'API (clave)' }));
      await waitFor(() => expect(api.find('PATCH', '/api/v1/agents/claude')).toHaveLength(1));
      expect(api.find('PATCH', '/api/v1/agents/claude')[0]!.body).toEqual({ conexion: 'api' });
      await waitFor(() => expect(within(group).getByRole('button', { name: 'API (clave)' })).toHaveAttribute('aria-pressed', 'true'));
    });

    it('sin clave de API, el botón de la API queda deshabilitado y no hay mensajes sueltos', async () => {
      api = installFakeApi({ agents: [agentView({ conexion: { ...dual.conexion, apiEnvKeyPresente: false }, clave: { envKey: 'MI_CLAVE_API', presente: false, origen: null } })] });
      renderWithClient(<AgentsPage />);
      const group = await screen.findByRole('group', { name: 'Conexión de Claude Code' });
      expect(within(group).getByRole('button', { name: 'API (clave)' })).toBeDisabled();
      expect(screen.getByText('Sin API configurada')).toBeInTheDocument();
      expect(screen.queryByText(/MI_CLAVE_API no está definida/)).toBeNull();
    });
  });

  describe('carga de la clave de API (dentro de Editar)', () => {
    const conClave = (clave: object) => agentView({ clave: { envKey: 'MI_CLAVE_API', presente: false, origen: null, ...clave } as never });
    const abrirEditar = async (user: ReturnType<typeof renderWithClient>['user']) => user.click(await screen.findByRole('button', { name: 'Editar Claude Code' }));

    it('el campo no está fuera del formulario de edición ni en agentes sin clave de API', async () => {
      api = installFakeApi({ agents: [conClave({})] });
      const { user } = renderWithClient(<AgentsPage />);
      await screen.findByText('Claude Code');
      expect(screen.queryByLabelText(/Clave de API/)).toBeNull();
      await abrirEditar(user);
      expect(screen.getByLabelText(/Clave de API/)).toBeInTheDocument();
    });

    it('sin clave cargada se ve al escribirla; al guardar, pasa a "API configurada", se cierra y no queda en pantalla', async () => {
      api = installFakeApi({ agents: [conClave({})] });
      const { user } = renderWithClient(<AgentsPage />);
      await abrirEditar(user);
      const input = screen.getByLabelText(/Clave de API/);
      expect(input).toHaveAttribute('type', 'text');
      await user.type(input, 'sk-secreto-super-largo');
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(api.find('PUT', '/api/v1/agents/claude/key')).toHaveLength(1));
      expect(api.find('PUT', '/api/v1/agents/claude/key')[0]!.body).toEqual({ valor: 'sk-secreto-super-largo' });
      expect(await screen.findByText('API configurada')).toBeInTheDocument();
      expect(screen.queryByLabelText(/Clave de API/)).toBeNull();
      expect(screen.queryByText(/sk-secreto/)).toBeNull();
    });

    it('la clave es opcional: vacía, no se llama al endpoint de la clave', async () => {
      api = installFakeApi({ agents: [conClave({})] });
      const { user } = renderWithClient(<AgentsPage />);
      await abrirEditar(user);
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(api.find('PATCH', '/api/v1/agents/claude')).toHaveLength(1));
      expect(api.find('PUT', '/api/v1/agents/claude/key')).toHaveLength(0);
    });

    it('con una clave cargada el campo queda enmascarado y vacío (nunca muestra el valor)', async () => {
      api = installFakeApi({ agents: [conClave({ presente: true, origen: 'guardada' })] });
      const { user } = renderWithClient(<AgentsPage />);
      await abrirEditar(user);
      const input = screen.getByLabelText(/Clave de API/);
      expect(input).toHaveAttribute('type', 'password');
      expect(input).toHaveValue('');
      expect(input).toHaveAttribute('placeholder', expect.stringContaining('Guardada y cifrada'));
    });

    it('"Quitar clave guardada" solo existe si se cargó desde la pantalla', async () => {
      api = installFakeApi({ agents: [conClave({ presente: true, origen: 'entorno' })] });
      const first = renderWithClient(<AgentsPage />);
      await abrirEditar(first.user);
      expect(screen.queryByRole('button', { name: 'Quitar clave guardada' })).toBeNull();
      first.unmount();

      api = installFakeApi({ agents: [conClave({ presente: true, origen: 'guardada' })] });
      const second = renderWithClient(<AgentsPage />);
      await abrirEditar(second.user);
      await second.user.click(screen.getByRole('button', { name: 'Quitar clave guardada' }));
      await waitFor(() => expect(api.find('DELETE', '/api/v1/agents/claude/key')).toHaveLength(1));
      expect(await screen.findByText('Sin API configurada')).toBeInTheDocument();
    });

    it('un rechazo del servidor se muestra y deja el formulario abierto', async () => {
      api = installFakeApi({ agents: [conClave({})], failures: { 'PUT /api/v1/agents/claude/key': { status: 400, message: 'La clave no parece válida.' } } });
      const { user } = renderWithClient(<AgentsPage />);
      await abrirEditar(user);
      await user.type(screen.getByLabelText(/Clave de API/), 'sk-secreto-super-largo');
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      expect(await screen.findByText('La clave no parece válida.')).toBeInTheDocument();
      expect(screen.getByLabelText('Nombre')).toBeInTheDocument();
    });
  });

  describe('edición', () => {
    it('guarda nombre, modelos y rol por defecto', async () => {
      api = installFakeApi({ agents: [agentView()] });
      const { user } = renderWithClient(<AgentsPage />);
      await user.click(await screen.findByRole('button', { name: 'Editar Claude Code' }));
      const name = screen.getByLabelText('Nombre');
      await user.clear(name);
      await user.type(name, 'Claude personal');
      const models = screen.getByLabelText(/Modelos sugeridos/);
      await user.clear(models);
      await user.type(models, 'haiku{Enter}opus, haiku');
      await user.click(screen.getByRole('button', { name: 'Guardar' }));

      await waitFor(() => expect(api.find('PATCH', '/api/v1/agents/claude')).toHaveLength(1));
      expect(api.find('PATCH', '/api/v1/agents/claude')[0]!.body).toEqual({ nombre: 'Claude personal', modelos: ['haiku', 'opus'], rolDefault: 'implementar', modeloDefault: null, esfuerzoDefault: null, permisosDefault: null });
      expect(await screen.findByText('Claude personal')).toBeInTheDocument();
      expect(screen.queryByLabelText('Nombre')).toBeNull(); // el formulario se cierra
    });

    it('guarda el modelo, el esfuerzo y los permisos por defecto de una tarea nueva y los muestra en la tarjeta', async () => {
      api = installFakeApi({ agents: [agentView()] });
      const { user } = renderWithClient(<AgentsPage />);
      await user.click(await screen.findByRole('button', { name: 'Editar Claude Code' }));
      await pickOption(user, 'Modelo por defecto', 'sonnet');
      await pickOption(user, 'Esfuerzo por defecto', 'high');
      await pickOption(user, 'Permisos por defecto', 'Automático');
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      await waitFor(() => expect(api.find('PATCH', '/api/v1/agents/claude')).toHaveLength(1));
      expect(api.find('PATCH', '/api/v1/agents/claude')[0]!.body).toMatchObject({ modeloDefault: 'sonnet', esfuerzoDefault: 'high', permisosDefault: 'automatico' });
      expect(await screen.findByLabelText('Valores por defecto de Claude Code')).toHaveTextContent('sonnet · esfuerzo high · permisos: Automático');
    });

    it('un error del servidor deja el formulario abierto con el mensaje', async () => {
      api = installFakeApi({ agents: [agentView()], failures: { 'PATCH /api/v1/agents/claude': { status: 400, message: 'El rol "x" no existe.' } } });
      const { user } = renderWithClient(<AgentsPage />);
      await user.click(await screen.findByRole('button', { name: 'Editar Claude Code' }));
      await user.click(screen.getByRole('button', { name: 'Guardar' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('El rol "x" no existe.');
      expect(screen.getByLabelText('Nombre')).toBeInTheDocument();
    });

    it('Cancelar descarta los cambios sin llamar al servidor', async () => {
      api = installFakeApi({ agents: [agentView()] });
      const { user } = renderWithClient(<AgentsPage />);
      await user.click(await screen.findByRole('button', { name: 'Editar Claude Code' }));
      await user.type(screen.getByLabelText('Nombre'), ' cambiado');
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      expect(api.find('PATCH', '/api/v1/agents')).toHaveLength(0);
      await user.click(screen.getByRole('button', { name: 'Editar Claude Code' }));
      expect(screen.getByLabelText('Nombre')).toHaveValue('Claude Code');
    });

    it('no ofrece editar el binario ni la clave (se hace en el archivo, a propósito)', async () => {
      api = installFakeApi({ agents: [agentView({ ejecutable: '/usr/local/bin/claude' })] });
      const { user } = renderWithClient(<AgentsPage />);
      await user.click(await screen.findByRole('button', { name: 'Editar Claude Code' }));
      expect(screen.queryByLabelText(/binario|ejecutable|clave/i)).toBeNull();
      expect(screen.getByText(/se cambian en/)).toBeInTheDocument();
    });
  });
});

describe('AgentsPage — agente por defecto para tareas nuevas', () => {
  it('marca el agente por defecto y permite fijarlo o quitarlo desde la tarjeta', async () => {
    api = installFakeApi({ agents: [agentView(), agentView({ id: 'codex', nombre: 'Codex CLI' })], settings: { ...installFakeApi().state.settings, tareaAgente: 'claude' } });
    const { user } = renderWithClient(<AgentsPage />);
    const claude = await screen.findByRole('listitem', { name: 'Agente Claude Code' });
    const codex = screen.getByRole('listitem', { name: 'Agente Codex CLI' });
    expect(within(claude).getByText('★ Por defecto')).toBeInTheDocument();
    expect(within(codex).queryByText('★ Por defecto')).toBeNull();

    // La tarjeta por defecto ofrece «Quitar»; las demás, «Usar por defecto».
    expect(within(claude).getByRole('button', { name: 'Quitar por defecto' })).toBeInTheDocument();

    // Fijar Codex como predeterminado: ahora la marca se mueve a Codex.
    await user.click(within(codex).getByRole('button', { name: 'Usar por defecto' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/settings').at(-1)?.body).toEqual({ tareaAgente: 'codex' }));
    expect(await within(codex).findByText('★ Por defecto')).toBeInTheDocument();
    expect(within(claude).queryByText('★ Por defecto')).toBeNull();

    // Quitar el predeterminado desde la tarjeta que lo tiene.
    await user.click(within(codex).getByRole('button', { name: 'Quitar por defecto' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/settings').at(-1)?.body).toEqual({ tareaAgente: '' }));
  });
});

describe('AgentsPage — uso y límites', () => {
  const totals = (over: object) => ({ ...emptyAgentUsage('x').hoy, ...over });

  it('a la derecha de cada agente: el plan con sus ventanas, lo corrido desde Hephaestus y los topes', async () => {
    const ahora = Date.now();
    api = installFakeApi({
      agents: [agentView()],
      settings: { tareaAgente: 'claude' } as never,
      agentUsage: {
        claude: emptyAgentUsage('claude', {
          plan: {
            plan: 'max',
            origen: 'consulta',
            medidoAt: ahora,
            limites: [
              { clave: 'sesion', detalle: null, porcentaje: 15, reiniciaAt: ahora + (2 * 60 + 10) * 60_000 },
              { clave: 'semana', detalle: null, porcentaje: 92, reiniciaAt: ahora + 3 * 86_400_000 },
              { clave: 'semana-modelo', detalle: 'Fable', porcentaje: 0, reiniciaAt: null },
            ],
          },
          planMotivo: null,
          hoy: totals({ runs: 2, tokensIn: 1_500, tokensCache: 500, tokensOut: 200, equivalenteUsd: 0.93, runsConEquivalente: 2, tiempoMs: 65_000 }),
          semana: totals({ runs: 5, costoUsd: 0.1, runsConCosto: 1, equivalenteUsd: 2.5, runsConEquivalente: 4 }),
          topes: { presupuestoDiarioMin: 120, usoDiarioMin: 12.5 },
        }),
      },
    });
    renderWithClient(<AgentsPage />);
    const panel = await screen.findByRole('region', { name: 'Uso de Claude Code' });
    expect(within(card('Claude Code')).getByRole('region', { name: 'Configuración de Claude Code' })).toBeInTheDocument();

    expect(await within(panel).findByText('Plan Max')).toBeInTheDocument();
    expect(within(panel).getByRole('meter', { name: 'Sesión (5 h)' })).toHaveAttribute('aria-valuenow', '15');
    expect(within(panel).getByText('se reinicia en 2 h 10 min')).toBeInTheDocument();
    expect(within(panel).getByRole('meter', { name: 'Semana' })).toHaveAttribute('aria-valuenow', '92');
    expect(within(panel).getByRole('meter', { name: 'Semana · Fable' })).toHaveAttribute('aria-valuenow', '0');

    const consumo = within(panel).getByRole('table', { name: 'Consumo de Claude Code desde Hephaestus' });
    const fila = (periodo: string) => within(consumo).getByRole('rowheader', { name: periodo }).closest('tr')!.textContent;
    expect(fila('Hoy')).toContain('2 runs');
    expect(fila('Hoy')).toContain('1.0 k → 200');
    expect(fila('Hoy')).toContain('≈$0.93');
    expect(fila('Hoy')).toContain('1m 05s');
    expect(fila('7 días')).toContain('$0.10 + ≈$2.50');
    expect(within(panel).getByText(/Tope del tablero.*presupuesto diario 12\.5 de 120 min/)).toBeInTheDocument();
  });

  it('Codex: los límites salen de su última sesión, y una ventana ya reiniciada vuelve a cero', async () => {
    const ahora = Date.now();
    api = installFakeApi({
      agents: [agentView({ id: 'codex', tipo: 'codex', nombre: 'Codex CLI' })],
      settings: { tareaAgente: 'codex' } as never,
      agentUsage: {
        codex: emptyAgentUsage('codex', {
          plan: { plan: 'plus', origen: 'ultima-sesion', medidoAt: ahora - 2 * 3_600_000, limites: [{ clave: 'sesion', detalle: null, porcentaje: 60, reiniciaAt: ahora - 60_000 }] },
          planMotivo: null,
        }),
      },
    });
    renderWithClient(<AgentsPage />);
    const panel = await screen.findByRole('region', { name: 'Uso de Codex CLI' });
    expect(await within(panel).findByText(/según la última sesión, hace 2 h/)).toBeInTheDocument();
    expect(within(panel).getByRole('meter', { name: 'Sesión (5 h)' })).toHaveAttribute('aria-valuenow', '0');
    expect(within(panel).getByText('ya se reinició')).toBeInTheDocument();
  });

  it('sin plan dice por qué; «Actualizar» vuelve a consultar sin la caché', async () => {
    api = installFakeApi({ agents: [agentView()], settings: { tareaAgente: 'claude' } as never, agentUsage: { claude: emptyAgentUsage('claude', { planMotivo: 'api' }) } });
    const { user } = renderWithClient(<AgentsPage />);
    const panel = await screen.findByRole('region', { name: 'Uso de Claude Code' });
    expect(await within(panel).findByText('Con clave de API no hay límites de plan: se paga por uso.')).toBeInTheDocument();
    expect(within(panel).getByText(/sin presupuesto diario/)).toBeInTheDocument();
    await user.click(within(panel).getByRole('button', { name: 'Actualizar el uso de Claude Code' }));
    await waitFor(() => expect(api.find('GET', '/api/v1/agents/claude/uso?refrescar=1')).toHaveLength(1));
  });

  it('un error de la consulta se muestra con su detalle', async () => {
    api = installFakeApi({ agents: [agentView()], settings: { tareaAgente: 'claude' } as never, agentUsage: { claude: emptyAgentUsage('claude', { planMotivo: 'error', planError: 'el CLI no arrancó' }) } });
    renderWithClient(<AgentsPage />);
    const panel = await screen.findByRole('region', { name: 'Uso de Claude Code' });
    expect(await within(panel).findByText('No se pudieron consultar los límites del plan.')).toBeInTheDocument();
    expect(within(panel).getByText('el CLI no arrancó')).toBeInTheDocument();
  });
});

describe('AgentsPage — tarjetas plegables', () => {
  const agentes = () => [
    agentView({ estado: estado() }),
    agentView({ ...codexAgent, estado: estado({ saludable: false }), conexion: { activa: 'cli', disponibles: ['cli', 'api'], apiEnvKey: 'OPENAI_API_KEY', apiEnvKeyPresente: true }, auth: { modo: 'login-chatgpt', envKey: null, envKeyPresente: null }, clave: { envKey: 'OPENAI_API_KEY', presente: true, origen: 'entorno' }, runner: null, ejecutable: null, discrepancias: null }),
    agentView({ id: 'ollama', tipo: 'opencode', nombre: 'Ollama', runner: { provider: 'ollama', baseURL: null } }),
  ];
  const toggle = (name: string) => screen.getByRole('button', { name: `Detalle de ${name}` });
  const abierta = (id: string) => document.getElementById(`agente-${id}-cuerpo`)!.classList.contains('grid');

  it('por defecto todas abiertas; la del agente por defecto va primera y con su ★', async () => {
    api = installFakeApi({ agents: agentes(), settings: { tareaAgente: 'codex' } as never });
    renderWithClient(<AgentsPage />);
    await screen.findByRole('region', { name: 'Uso de Codex CLI' });
    expect(screen.getAllByRole('listitem', { name: /^Agente / }).map((li) => li.getAttribute('aria-label'))).toEqual(['Agente Codex CLI', 'Agente Claude Code', 'Agente Ollama']);
    expect(['codex', 'claude', 'ollama'].map(abierta)).toEqual([true, true, true]);
    expect(within(card('Codex CLI')).getByText('★ Por defecto')).toBeInTheDocument();
    expect(screen.getAllByText('★ Por defecto')).toHaveLength(1);
    for (const id of ['codex', 'claude', 'ollama']) expect(await screen.findByRole('region', { name: new RegExp(`^Uso de ${id === 'codex' ? 'Codex CLI' : id === 'claude' ? 'Claude Code' : 'Ollama'}$`) })).toBeInTheDocument();
    expect(toggle('Claude Code')).toHaveAttribute('aria-expanded', 'true');
  });

  it('sin agente por defecto, todas abiertas y en el orden del archivo', async () => {
    api = installFakeApi({ agents: agentes() });
    renderWithClient(<AgentsPage />);
    await screen.findByRole('listitem', { name: 'Agente Claude Code' });
    expect(['claude', 'codex', 'ollama'].map(abierta)).toEqual([true, true, true]);
    expect(screen.getAllByRole('listitem', { name: /^Agente / }).map((li) => li.getAttribute('aria-label'))).toEqual(['Agente Claude Code', 'Agente Codex CLI', 'Agente Ollama']);
  });

  it('la cabecera solo informa y pliega: no tiene ningún botón de acción, todas viven en la configuración', async () => {
    api = installFakeApi({ agents: agentes(), settings: { tareaAgente: 'codex' } as never });
    renderWithClient(<AgentsPage />);
    await screen.findByRole('region', { name: 'Uso de Codex CLI' });
    const cabecera = toggle('Codex CLI').closest('h2')!;
    // Nombre, disponibilidad, API, conexión activa y ★: texto, no controles.
    expect(cabecera).toHaveTextContent('Codex CLI');
    expect(cabecera).toHaveTextContent('No disponible');
    expect(cabecera).toHaveTextContent('API configurada');
    expect(cabecera).toHaveTextContent('CLI (suscripción)');
    expect(cabecera).toHaveTextContent('★ Por defecto');
    expect(within(cabecera).getAllByRole('button')).toHaveLength(1);
    expect(within(cabecera).queryByRole('button', { name: /por defecto|API \(clave\)|Editar|Chequear/ })).toBeNull();
    // Y las acciones sí están dentro del panel de configuración.
    const config = screen.getByRole('region', { name: 'Configuración de Codex CLI' });
    for (const nombre of ['Chequear Codex CLI', 'Editar Codex CLI', 'Quitar por defecto']) expect(within(config).getByRole('button', { name: nombre })).toBeInTheDocument();
    expect(within(config).getByRole('group', { name: 'Conexión de Codex CLI' })).toBeInTheDocument();
  });

  it('cerrar una tarjeta oculta su uso (y no lo consulta de nuevo al abrirla sin cambios) y no pierde lo que se editaba', async () => {
    api = installFakeApi({ agents: agentes(), settings: { tareaAgente: 'claude' } as never });
    const { user } = renderWithClient(<AgentsPage />);
    await screen.findByRole('region', { name: 'Uso de Codex CLI' });

    await user.click(within(card('Codex CLI')).getByRole('button', { name: 'Editar Codex CLI' }));
    await user.clear(screen.getByLabelText('Nombre'));
    await user.type(screen.getByLabelText('Nombre'), 'Mi Codex');
    await user.click(toggle('Codex CLI'));
    expect(screen.queryByRole('region', { name: 'Uso de Codex CLI' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Uso de Claude Code' })).toBeInTheDocument(); // las demás siguen abiertas
    expect(abierta('codex')).toBe(false);
    await user.click(toggle('Codex CLI'));
    expect(screen.getByLabelText('Nombre')).toHaveValue('Mi Codex');
    expect(await screen.findByRole('region', { name: 'Uso de Codex CLI' })).toBeInTheDocument();
  });

  it('con una tarjeta abierta, el interruptor CLI/API y «Usar por defecto» funcionan desde la configuración', async () => {
    api = installFakeApi({ agents: agentes() });
    const { user } = renderWithClient(<AgentsPage />);
    const group = await screen.findByRole('group', { name: 'Conexión de Codex CLI' });
    await user.click(within(group).getByRole('button', { name: 'API (clave)' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/agents/codex')[0]?.body).toEqual({ conexion: 'api' }));
    await user.click(within(card('Codex CLI')).getByRole('button', { name: 'Usar por defecto' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/settings').length + api.find('PATCH', '/api/v1/settings').length).toBeGreaterThan(0));
  });

  it('lo que la persona deja abierto se recuerda; «Contraer todos» y «Expandir todos»', async () => {
    api = installFakeApi({ agents: agentes(), settings: { tareaAgente: 'claude' } as never });
    const { user } = renderWithClient(<AgentsPage />);
    await screen.findByRole('region', { name: 'Uso de Claude Code' });
    expect(window.localStorage.getItem('aisd.agentes.abiertas')).toBeNull(); // sin tocar nada no se guarda nada
    expect(screen.getByRole('button', { name: 'Contraer todos' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Contraer todos' }));
    expect(['claude', 'codex', 'ollama'].map(abierta)).toEqual([false, false, false]);
    expect(screen.queryByRole('region', { name: /^Uso de/ })).toBeNull();
    expect(JSON.parse(window.localStorage.getItem('aisd.agentes.abiertas')!)).toEqual([]);

    await user.click(toggle('Ollama'));
    expect(JSON.parse(window.localStorage.getItem('aisd.agentes.abiertas')!)).toEqual(['ollama']);
    await user.click(screen.getByRole('button', { name: 'Expandir todos' }));
    expect(['claude', 'codex', 'ollama'].map(abierta)).toEqual([true, true, true]);
    expect(JSON.parse(window.localStorage.getItem('aisd.agentes.abiertas')!).sort()).toEqual(['claude', 'codex', 'ollama']);
  });

  it('una pantalla nueva respeta lo guardado (aunque cierre al agente por defecto) y un valor roto vuelve a todas abiertas', async () => {
    window.localStorage.setItem('aisd.agentes.abiertas', JSON.stringify(['ollama', 7]));
    api = installFakeApi({ agents: agentes(), settings: { tareaAgente: 'claude' } as never });
    const primera = renderWithClient(<AgentsPage />);
    await screen.findByRole('listitem', { name: 'Agente Ollama' });
    expect(['claude', 'codex', 'ollama'].map(abierta)).toEqual([false, false, true]);
    primera.unmount();

    window.localStorage.setItem('aisd.agentes.abiertas', '{roto');
    renderWithClient(<AgentsPage />);
    await screen.findByRole('region', { name: 'Uso de Claude Code' });
    expect(['claude', 'codex', 'ollama'].map(abierta)).toEqual([true, true, true]);
  });
});
