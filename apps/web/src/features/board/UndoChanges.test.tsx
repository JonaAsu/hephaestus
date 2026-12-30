// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { UndoChanges } from './UndoChanges';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

describe('UndoChanges', () => {
  it('no aparece si la tarea no dejó nada para deshacer', async () => {
    const card = makeCard({ id: 't1', estado: 'hecha' });
    api = installFakeApi({ board: [card] });
    renderWithClient(<UndoChanges card={card} />);
    await waitFor(() => expect(api.calls.some((c) => c.path === '/api/v1/tasks/t1/deshacer')).toBe(true));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('muestra los archivos y deshace recién al confirmar', async () => {
    const card = makeCard({ id: 't1', estado: 'revision' });
    api = installFakeApi({ board: [card], undo: { t1: { disponible: true, motivo: null, repos: [{ raiz: '/proyectos/panaderia', archivos: ['horno.ts', 'masa.ts'] }] } } });
    const { user } = renderWithClient(<UndoChanges card={card} />);

    await user.click(await screen.findByRole('button', { name: 'Deshacer los cambios…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Vuelve 2 archivos/)).toBeInTheDocument();
    expect(within(dialog).getByText('masa.ts')).toBeInTheDocument();
    expect(api.writes()).toHaveLength(0);

    await user.click(within(dialog).getByRole('button', { name: 'Deshacer los cambios' }));
    expect(await screen.findByText(/los archivos volvieron a como estaban/)).toBeInTheDocument();
    expect(api.writes().map((w) => `${w.method} ${w.path}`)).toEqual(['POST /api/v1/tasks/t1/deshacer']);
  });
});
