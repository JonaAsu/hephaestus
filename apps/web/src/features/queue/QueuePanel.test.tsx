// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { QueuePanel } from './QueuePanel';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

const baseQueue = {
  pausada: false,
  motivoPausa: null,
  paralelismo: 3,
  activos: [],
  esperando: [],
  usoDiarioMin: 0,
  presupuestoDiarioMin: 0,
} as const;

async function render(queue: Record<string, unknown> = {}, onSelectRun = vi.fn()) {
  api = installFakeApi({ queue: { ...baseQueue, ...queue } as never });
  const view = renderWithClient(<QueuePanel onSelectRun={onSelectRun} />);
  await screen.findByRole('button', { name: /Pausar cola|Reanudar cola/ }); // señal única de que ya cargó
  return { ...view, onSelectRun };
}

const entry = (over: Record<string, unknown> = {}) => ({
  taskId: 't1',
  titulo: 'Tarea',
  proyecto: { id: 'p', nombre: 'tienda' },
  agentId: 'claude',
  posicion: 1,
  razon: 'proyecto-ocupado',
  ...over,
});

describe('QueuePanel', () => {
  it('con la cola vacía lo dice', async () => {
    await render();
    expect(screen.getByText('Nada en ejecución.')).toBeInTheDocument();
    expect(screen.getByText('No hay tareas esperando.')).toBeInTheDocument();
    expect(screen.getByText('0/3 en ejecución')).toBeInTheDocument();
  });

  it('lista lo que corre y enlaza a su consola', async () => {
    const { user, onSelectRun } = await render({
      activos: [{ runId: 'run-9', taskId: 't', titulo: 'Corriendo ahora', proyecto: { id: 'p', nombre: 'blog' }, agentId: 'claude', sessionRef: 'abcdef1234', startedAt: 1 }],
    });
    expect(screen.getByText('1/3 en ejecución')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Corriendo ahora/ }));
    expect(onSelectRun).toHaveBeenCalledWith('run-9');
  });

  it('lo que espera muestra su posición y POR QUÉ espera', async () => {
    await render({
      esperando: [
        entry({ taskId: 'a', titulo: 'Primera', posicion: 1, razon: 'proyecto-ocupado' }),
        entry({ taskId: 'b', titulo: 'Segunda', posicion: 2, razon: 'capacidad' }),
      ],
    });
    const items = screen.getAllByRole('listitem');
    expect(within(items[0]!).getByText('#1')).toBeInTheDocument();
    expect(within(items[0]!).getByText(/otra tarea de este proyecto/)).toBeInTheDocument();
    expect(within(items[1]!).getByText(/ya corren 3 runs en paralelo/)).toBeInTheDocument();
  });

  it('ofrece "ejecutar en una copia" SOLO cuando la causa es una sesión abierta en terminal, y la activa', async () => {
    const { user } = await render({
      esperando: [
        entry({ taskId: 'a', titulo: 'Bloqueada', razon: 'sesion-terminal', detalle: 'abierta en claude-vscode (pid 7, idle)' }),
        entry({ taskId: 'b', titulo: 'Otra', posicion: 2, razon: 'capacidad' }),
      ],
    });
    expect(screen.getByText(/abierta en claude-vscode \(pid 7, idle\)/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Ejecutar en una copia/ })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Ejecutar en una copia: Bloqueada' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks/a/fork')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/tasks/a/fork')[0]!.body).toEqual({ fork: true });
  });

  it('un error al activar el fork se muestra', async () => {
    const { user } = await render(
      { esperando: [entry({ taskId: 'a', titulo: 'Bloqueada', razon: 'sesion-terminal' })] },
    );
    api.state.failures['POST /api/v1/tasks/a/fork'] = { status: 409, message: 'La tarea ya está ejecutándose.' };
    await user.click(screen.getByRole('button', { name: /Ejecutar en una copia/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('La tarea ya está ejecutándose.');
  });

  it('pausar y reanudar la cola', async () => {
    const { user } = await render();
    await user.click(screen.getByRole('button', { name: 'Pausar cola' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/queue/pause')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: 'Reanudar cola' })).toBeInTheDocument();
    expect(await screen.findByRole('status')).toHaveTextContent(/pausada a mano/);

    await user.click(screen.getByRole('button', { name: 'Reanudar cola' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/queue/resume')).toHaveLength(1));
    expect(await screen.findByRole('button', { name: 'Pausar cola' })).toBeInTheDocument();
  });

  it('avisa cuando la pausa es por presupuesto diario agotado', async () => {
    await render({ pausada: true, motivoPausa: 'presupuesto-diario', usoDiarioMin: 61, presupuestoDiarioMin: 60 });
    expect(screen.getByRole('status')).toHaveTextContent(/presupuesto diario/);
  });

  it('muestra el medidor del presupuesto diario solo si hay presupuesto', async () => {
    await render();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it.each([
    [10, 60, 17, 'bg-run'],
    [50, 60, 83, 'bg-amber'],
    [70, 60, 100, 'bg-bad'],
  ])('el medidor (%s de %s min) marca %s%% y cambia de color según se agota', async (uso, tope, percent, color) => {
    await render({ usoDiarioMin: uso, presupuestoDiarioMin: tope });
    const bar = screen.getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', String(percent));
    expect(bar.firstElementChild?.className).toContain(color);
    expect(screen.getByText(`${uso} / ${tope} min`)).toBeInTheDocument();
  });

  it('si la cola no se puede cargar, lo informa', async () => {
    api = installFakeApi({ failures: { 'GET /api/v1/queue': { status: 500, message: 'x' } } });
    renderWithClient(<QueuePanel onSelectRun={() => undefined} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar la cola.');
  });
});
