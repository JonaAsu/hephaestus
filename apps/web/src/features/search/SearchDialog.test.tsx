// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { SearchDialog } from './SearchDialog';

afterEach(() => vi.unstubAllGlobals());

describe('SearchDialog', () => {
  it('no busca hasta tener 2 caracteres y después agrupa los resultados con su enlace', async () => {
    const api = installFakeApi({
      search: {
        tareas: [{ id: 't1', titulo: 'Amasar el pan', estado: 'revision', projectId: 'p1', proyecto: 'panaderia', extracto: '…falta la levadura…' }],
        archivadas: [],
        proyectos: [{ id: 'p1', nombre: 'panaderia', dominio: 'Taller', componente: 'horno' }],
        ejecuciones: [{ id: 'r1', taskId: 't1', tarea: 'Amasar el pan', projectId: 'p1', proyecto: 'panaderia', agentId: 'claude', estado: 'ok', startedAt: Date.now(), extracto: 'Agregué la levadura.' }],
      },
    });
    const onClose = vi.fn();
    const { user } = renderWithClient(<SearchDialog onClose={onClose} />);
    const campo = screen.getByRole('searchbox');

    await user.type(campo, 'l');
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(api.calls.some((c) => c.path.startsWith('/api/v1/buscar'))).toBe(false);

    await user.type(campo, 'evadura');
    const tareas = await screen.findByRole('region', { name: 'Tareas' });
    await waitFor(() => expect(api.calls.filter((c) => c.path.startsWith('/api/v1/buscar')).length).toBeGreaterThan(0));
    expect(within(tareas).getByRole('link')).toHaveAttribute('href', '#/tablero?tarea=t1');
    expect(within(tareas).getByText('…falta la levadura…')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Proyectos' })).getByRole('link')).toHaveAttribute('href', '#/proyectos?p=p1&tab=componentes');
    const run = within(screen.getByRole('region', { name: 'Ejecuciones' })).getByRole('link');
    expect(run).toHaveAttribute('href', '#/ejecuciones?run=r1');
    expect(screen.queryByRole('region', { name: 'Archivadas' })).not.toBeInTheDocument();

    await user.click(run);
    expect(onClose).toHaveBeenCalled();
  });

  it('avisa cuando no hay resultados', async () => {
    installFakeApi();
    const { user } = renderWithClient(<SearchDialog onClose={vi.fn()} />);
    await user.type(screen.getByRole('searchbox'), 'zzzz');
    expect(await screen.findByText('Sin resultados para «zzzz».')).toBeInTheDocument();
  });
});
