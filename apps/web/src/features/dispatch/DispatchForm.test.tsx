// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { optionsOf, pickOption } from '../../test/controls';
import { buildDispatchInput, DispatchForm } from './DispatchForm';

const agents = [
  { id: 'claude', tipo: 'claude', nombre: 'Claude Code', modelos: ['haiku', 'sonnet'], esfuerzos: ['low', 'high'], rolDefault: null, capacidades: {} },
  { id: 'ollama', tipo: 'opencode', nombre: 'Ollama', modelos: ['qwen3'], esfuerzos: [], rolDefault: null, capacidades: { reporteCosto: false } },
];
const projects = [
  { id: 'p1', nombre: 'tienda', domainId: 'd1', dominio: { id: 'd1', nombre: 'Interno', color: '#fff' }, componentes: [] },
  { id: 'p2', nombre: 'blog', domainId: 'd2', dominio: { id: 'd2', nombre: 'Personal', color: '#fff' }, componentes: [] },
];
const sessions = [
  { sessionRef: 'old', cwd: '/x/projects/Interno', titulo: 'Vieja', ultimaActividad: 1_000 },
  { sessionRef: 'new', cwd: '/x/projects/Interno', titulo: 'Reciente', ultimaActividad: 9_000_000_000_000 },
];

let fetchMock: ReturnType<typeof vi.fn>;
let dispatchResponse: { status: number; body: unknown };

beforeEach(() => {
  dispatchResponse = { status: 202, body: { taskId: 't1', runId: 'run-1' } };
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const json = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body }) as Response;
    if (url === '/api/v1/agents') return json(200, agents);
    if (url === '/api/v1/projects') return json(200, projects);
    if (url.startsWith('/api/v1/sessions')) return json(200, sessions);
    if (url === '/api/v1/dispatch' && init?.method === 'POST') return json(dispatchResponse.status, dispatchResponse.body);
    return json(404, { message: 'no existe' });
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function renderForm(onStarted = vi.fn()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <DispatchForm onStarted={onStarted} />
    </QueryClientProvider>,
  );
  return { onStarted, user: userEvent.setup() };
}

const dispatchBody = () => JSON.parse(fetchMock.mock.calls.find(([u]) => u === '/api/v1/dispatch')![1].body as string);

describe('buildDispatchInput', () => {
  const base = { projectId: 'p', agentId: 'a', prompt: 'haz algo', modelo: 'sonnet', esfuerzo: '', sessionRef: '', budget: '' };

  it('omite los opcionales vacíos', () => {
    expect(buildDispatchInput(base)).toEqual({ ok: true, input: { projectId: 'p', agentId: 'a', prompt: 'haz algo', modelo: 'sonnet' } });
  });

  it('incluye esfuerzo, sesión y presupuesto numérico cuando se completan', () => {
    const result = buildDispatchInput({ ...base, esfuerzo: 'high', sessionRef: 's', budget: '0.5', modelo: '  opus ' });
    expect(result).toEqual({ ok: true, input: { projectId: 'p', agentId: 'a', prompt: 'haz algo', modelo: 'opus', esfuerzo: 'high', sessionRef: 's', budgetUsd: 0.5 } });
  });

  it.each([
    [{ projectId: '' }, /proyecto/],
    [{ agentId: '' }, /agente/],
    [{ modelo: '  ' }, /modelo/],
    [{ prompt: ' \n ' }, /Escribí/],
    [{ budget: 'abc' }, /presupuesto/],
    [{ budget: '0' }, /presupuesto/],
    [{ budget: '-3' }, /presupuesto/],
  ])('rechaza %j', (override, message) => {
    const result = buildDispatchInput({ ...base, ...override });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(message) });
  });
});

describe('DispatchForm', () => {
  it('muestra cada proyecto con su dominio y se puede buscar por él', async () => {
    const { user } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await waitFor(async () => expect(await optionsOf(user, 'Proyecto')).toEqual(['tiendaInterno', 'blogPersonal']));
    await user.type(screen.getByRole('combobox', { name: 'Proyecto' }), 'person');
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['blogPersonal']);
  });

  it('al elegir agente carga su primer modelo y sus niveles de esfuerzo', async () => {
    const { user } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await pickOption(user, 'Agente', 'Claude Code');

    expect(screen.getByLabelText('Modelo')).toHaveValue('haiku');
    expect(screen.getByLabelText('Esfuerzo')).toBeEnabled();
    expect(await optionsOf(user, 'Esfuerzo')).toEqual(['Por defecto', 'low', 'high']);
  });

  it('deshabilita el esfuerzo para un agente que no lo soporta', async () => {
    const { user } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await pickOption(user, 'Agente', 'Ollama');
    expect(screen.getByLabelText('Esfuerzo')).toBeDisabled();
  });

  it('el presupuesto en USD solo se ofrece a agentes que informan costos', async () => {
    const { user } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await pickOption(user, 'Agente', 'Claude Code');
    expect(screen.getByLabelText(/Presupuesto máximo/)).toBeInTheDocument();
    await pickOption(user, 'Agente', 'Ollama');
    expect(screen.queryByLabelText(/Presupuesto máximo/)).toBeNull();
    expect(screen.getByText(/no admite un tope en USD/)).toBeInTheDocument();
  });

  it('lista las sesiones más recientes primero', async () => {
    const { user } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await pickOption(user, 'Agente', 'Claude Code');

    await waitFor(async () => {
      const options = (await optionsOf(user, 'Sesión')).filter((o) => /Reciente|Vieja/.test(o));
      expect(options).toEqual([expect.stringContaining('Reciente'), expect.stringContaining('Vieja')]);
    });
  });

  it('muestra el error de validación del cliente y no llama al servidor', async () => {
    const { user } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await user.click(screen.getByRole('button', { name: 'Despachar' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Elegí un proyecto.');
    expect(fetchMock.mock.calls.some(([u]) => u === '/api/v1/dispatch')).toBe(false);
  });

  it('envía el payload correcto, avisa el run iniciado y limpia el prompt', async () => {
    const { user, onStarted } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await pickOption(user, 'Proyecto', 'tienda');
    await pickOption(user, 'Agente', 'Claude Code');
    await pickOption(user, 'Esfuerzo', 'high');
    await user.type(screen.getByLabelText('Tarea'), 'Corré los tests');
    await user.click(screen.getByRole('button', { name: 'Despachar' }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('run-1'));
    expect(dispatchBody()).toEqual({ projectId: 'p1', agentId: 'claude', prompt: 'Corré los tests', modelo: 'haiku', esfuerzo: 'high' });
    expect(screen.getByLabelText('Tarea')).toHaveValue('');
  });

  it('muestra el error del servidor con el detalle por campo', async () => {
    dispatchResponse = { status: 400, body: { message: 'Datos inválidos.', detalles: [{ campo: 'budgetUsd', mensaje: 'debe ser positivo' }] } };
    const { user, onStarted } = renderForm();
    await screen.findByRole('combobox', { name: 'Proyecto' });
    await pickOption(user, 'Proyecto', 'tienda');
    await pickOption(user, 'Agente', 'Claude Code');
    await user.type(screen.getByLabelText('Tarea'), 'x');
    await user.click(screen.getByRole('button', { name: 'Despachar' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Datos inválidos.');
    expect(alert).toHaveTextContent('budgetUsd: debe ser positivo');
    expect(onStarted).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Tarea')).toHaveValue('x'); // no se pierde lo escrito
  });
});
