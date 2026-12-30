// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { BudgetPanel } from './ProjectPanels';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

describe('BudgetPanel', () => {
  it('muestra el gasto del mes y guarda el tope', async () => {
    api = installFakeApi({ budgets: { p1: { limiteUsd: null, gastadoUsd: 4, desde: 0, agotado: false } } });
    const onNotice = vi.fn();
    const { user } = renderWithClient(<BudgetPanel projectId="p1" onNotice={onNotice} />);

    expect(await screen.findByText(/Este mes: .*4.*sin tope/)).toBeInTheDocument();
    const campo = screen.getByLabelText('Presupuesto mensual (USD)');
    await user.type(campo, '0');
    expect(screen.getByRole('alert')).toHaveTextContent('mayor que 0');
    expect(screen.getByRole('button', { name: 'Guardar presupuesto' })).toBeDisabled();

    await user.clear(campo);
    await user.type(campo, '3');
    await user.click(screen.getByRole('button', { name: 'Guardar presupuesto' }));
    await waitFor(() => expect(api.writes().map((w) => [w.method, w.path, w.body])).toEqual([['PUT', '/api/v1/projects/p1/presupuesto', { limiteUsd: 3 }]]));
    expect(await screen.findByText(/Presupuesto agotado/)).toBeInTheDocument();
    expect(onNotice).toHaveBeenCalledWith({ tipo: 'ok', texto: 'Presupuesto guardado.' });
  });

  it('vaciar el campo quita el tope', async () => {
    api = installFakeApi({ budgets: { p1: { limiteUsd: 20, gastadoUsd: 5, desde: 0, agotado: false } } });
    const { user } = renderWithClient(<BudgetPanel projectId="p1" onNotice={vi.fn()} />);

    expect(await screen.findByText(/de .*20.*\(25 %\)/)).toBeInTheDocument();
    await user.clear(screen.getByLabelText('Presupuesto mensual (USD)'));
    await user.click(screen.getByRole('button', { name: 'Guardar presupuesto' }));
    await waitFor(() => expect(api.writes()[0]?.body).toEqual({ limiteUsd: null }));
  });
});
