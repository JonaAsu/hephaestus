// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { Effectiveness, percent } from './Effectiveness';

afterEach(() => vi.unstubAllGlobals());

describe('Effectiveness', () => {
  it('percent redondea y no divide por cero', () => {
    expect(percent(1, 3)).toBe('33 %');
    expect(percent(0, 0)).toBe('—');
  });

  it('muestra una tabla por agente y modelo y otra por plantilla', async () => {
    installFakeApi({
      effectiveness: {
        desde: null,
        hasta: null,
        porModelo: [{ clave: 'claude', detalle: 'sonnet', runs: 4, ok: 3, fallidos: 1, pasos: 4, aLaPrimera: 2, duracionMediaMs: 90_000, costoMedioUsd: 0.5 }],
        porPlantilla: [{ clave: '', detalle: null, runs: 4, ok: 3, fallidos: 1, pasos: 0, aLaPrimera: 0, duracionMediaMs: null, costoMedioUsd: null }],
      },
    });
    renderWithClient(<Effectiveness range={{}} />);

    const porModelo = await screen.findByRole('region', { name: 'Eficacia por agente y modelo' });
    const fila = within(porModelo).getByText('claude').closest('tr')!;
    expect(fila).toHaveTextContent('sonnet');
    expect(fila).toHaveTextContent('75 %');
    expect(fila).toHaveTextContent('50 % (2/4)');
    const porPlantilla = screen.getByRole('region', { name: 'Eficacia por plantilla' });
    expect(within(porPlantilla).getByText('sin plantilla')).toBeInTheDocument();
  });

  it('sin ejecuciones no dibuja nada', async () => {
    const api = installFakeApi();
    const { container } = renderWithClient(<Effectiveness range={{}} />);
    await vi.waitFor(() => expect(api.calls.some((c) => c.path.startsWith('/api/v1/reports/eficacia'))).toBe(true));
    expect(container).toBeEmptyDOMElement();
  });
});
