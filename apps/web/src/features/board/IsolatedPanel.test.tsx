// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { IsolatedPanel } from './IsolatedPanel';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

const activa = { aislar: true, estado: 'activa' as const, repos: [{ raiz: '/proyectos/panaderia', ruta: '/datos/copias/t1/1-panaderia', archivos: [{ estado: 'M', ruta: 'horno.ts' }, { estado: 'A', ruta: 'masa.ts' }] }] };

describe('IsolatedPanel', () => {
  it('muestra lo que cambió en la copia y aplicar lo lleva al proyecto', async () => {
    const card = makeCard({ id: 't1', aislar: true, estado: 'revision' });
    api = installFakeApi({ board: [card], isolated: { t1: activa } });
    const { user } = renderWithClient(<IsolatedPanel card={card} />);

    expect(await screen.findByText(/2 archivos cambiados/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Aplicar al proyecto' }));
    expect(await screen.findByText(/ya están en la carpeta del proyecto/)).toBeInTheDocument();
    expect(api.writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v1/tasks/t1/copia/aplicar']);
  });

  it('descartar pide confirmación antes de borrar la copia', async () => {
    const card = makeCard({ id: 't1', aislar: true, estado: 'revision' });
    api = installFakeApi({ board: [card], isolated: { t1: activa } });
    const { user } = renderWithClient(<IsolatedPanel card={card} />);

    await user.click(await screen.findByRole('button', { name: 'Descartar la copia' }));
    expect(api.writes()).toHaveLength(0);
    const dialog = await screen.findByRole('dialog');
    await user.click(Array.from(dialog.querySelectorAll('button')).find((b) => b.textContent === 'Descartar la copia')!);
    await waitFor(() => expect(api.writes().map((w) => `${w.method} ${w.path}`)).toEqual(['DELETE /api/v1/tasks/t1/copia']));
    expect(await screen.findByText(/al ejecutarse trabaja en una copia propia/)).toBeInTheDocument();
  });

  it('con la tarea ejecutándose solo informa', async () => {
    const card = makeCard({ id: 't1', aislar: true, estado: 'ejecutando' });
    api = installFakeApi({ board: [card], isolated: { t1: activa } });
    renderWithClient(<IsolatedPanel card={card} />);

    expect(await screen.findByText(/no se puede aplicar ni descartar/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Aplicar al proyecto' })).not.toBeInTheDocument();
  });
});
