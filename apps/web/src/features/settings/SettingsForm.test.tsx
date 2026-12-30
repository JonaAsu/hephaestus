// @vitest-environment jsdom
import { act, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { SAVED_NOTICE_MS, SettingsForm } from './SettingsForm';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

async function render(overrides = {}) {
  api = installFakeApi(overrides);
  const view = renderWithClient(<SettingsForm />);
  await screen.findByLabelText('Runs en paralelo');
  return view;
}

describe('SettingsForm', () => {
  it('se arma a partir de las definiciones: una fila por ajuste con su ayuda, y los valores actuales', async () => {
    await render();
    expect(screen.getByLabelText('Runs en paralelo')).toHaveValue('3');
    expect(screen.queryByLabelText('Tiempo máximo por run')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Presupuesto diario de tiempo de ejecución')).toHaveValue('0');
    expect(screen.getByLabelText('Retención de ejecuciones')).toHaveValue('30');
    expect(screen.getByLabelText('Expiración de aprobaciones')).toHaveValue('60');
    expect(screen.getByLabelText('Cola pausada')).not.toBeChecked();
    expect(screen.getByText(/Máximo de runs simultáneos/)).toBeInTheDocument();
  });

  it('muestra las unidades de cada ajuste', async () => {
    await render();
    expect(screen.getAllByText('min').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('días').length).toBeGreaterThanOrEqual(2); // retención y archivado
  });

  it('el botón de guardar está deshabilitado mientras no haya cambios', async () => {
    const { user } = await render();
    const button = screen.getByRole('button', { name: 'Guardar ajustes' });
    expect(button).toBeDisabled();
    await user.clear(screen.getByLabelText('Runs en paralelo'));
    await user.type(screen.getByLabelText('Runs en paralelo'), '5');
    expect(button).toBeEnabled();
  });

  it('guarda SOLO lo que cambió, con tipos correctos, y confirma', async () => {
    const { user } = await render();
    await user.clear(screen.getByLabelText('Runs en paralelo'));
    await user.type(screen.getByLabelText('Runs en paralelo'), '5');
    await user.click(screen.getByLabelText('Cola pausada'));
    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));

    await waitFor(() => expect(api.find('PATCH', '/api/v1/settings')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/settings')[0]!.body).toEqual({ paralelismo: 5, colaPausada: true });
    expect(await screen.findByRole('status')).toHaveTextContent('Ajustes guardados.');
    expect(screen.getByRole('button', { name: 'Guardar ajustes' })).toBeDisabled();
  });

  it('«Ajustes guardados.» se va solo a los pocos segundos', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { user } = await render();
      await user.click(screen.getByLabelText('Cola pausada'));
      await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Ajustes guardados.');
      await act(() => vi.advanceTimersByTimeAsync(SAVED_NOTICE_MS - 500));
      expect(screen.getByRole('status')).toBeInTheDocument(); // todavía a la vista
      await act(() => vi.advanceTimersByTimeAsync(600));
      expect(screen.queryByRole('status')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('un valor fuera de rango se marca en su campo y NO se envía', async () => {
    const { user } = await render();
    await user.clear(screen.getByLabelText('Runs en paralelo'));
    await user.type(screen.getByLabelText('Runs en paralelo'), '99');
    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));

    expect(await screen.findByText('Debe estar entre 1 y 16.')).toBeInTheDocument();
    expect(screen.getByLabelText('Runs en paralelo')).toHaveAttribute('aria-invalid', 'true');
    expect(api.find('PATCH', '/api/v1/settings')).toHaveLength(0);
  });

  it('un texto no numérico se marca como no entero', async () => {
    const { user } = await render();
    await user.clear(screen.getByLabelText('Retención de ejecuciones'));
    await user.type(screen.getByLabelText('Retención de ejecuciones'), 'mucho');
    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));
    expect(await screen.findByText('Ingresá un número entero.')).toBeInTheDocument();
  });

  it('refleja los valores ya guardados distintos del default', async () => {
    await render({ settings: { ...installFakeApi().state.settings, paralelismo: 7, colaPausada: true } });
    expect(screen.getByLabelText('Runs en paralelo')).toHaveValue('7');
    expect(screen.getByLabelText('Cola pausada')).toBeChecked();
  });

  it('muestra el error del servidor si rechaza el cambio', async () => {
    const { user } = await render({ failures: { 'PATCH /api/v1/settings': { status: 400, message: 'Ajustes inválidos — algo salió mal.' } } });
    await user.clear(screen.getByLabelText('Runs en paralelo'));
    await user.type(screen.getByLabelText('Runs en paralelo'), '4');
    await user.click(screen.getByRole('button', { name: 'Guardar ajustes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Ajustes inválidos — algo salió mal.');
    expect(screen.getByLabelText('Runs en paralelo')).toHaveValue('4'); // no se pierde lo escrito
  });

  it('si no se pueden cargar los ajustes, lo informa', async () => {
    api = installFakeApi({ failures: { 'GET /api/v1/settings': { status: 500, message: 'x' } } });
    renderWithClient(<SettingsForm />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudieron cargar los ajustes.');
  });
});
