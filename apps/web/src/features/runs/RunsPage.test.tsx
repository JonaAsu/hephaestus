// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { RunsPage } from './RunsPage';

afterEach(() => vi.unstubAllGlobals());

describe('Ejecuciones', () => {
  it('«Despachar tarea» arranca plegado y se abre con su título', async () => {
    installFakeApi();
    const { user } = renderWithClient(<RunsPage runId={null} />);
    const titulo = await screen.findByText('Despachar tarea');
    const plegable = titulo.closest('details')!;
    expect(plegable.open).toBe(false);
    expect(plegable.querySelector('form[aria-label="Despachar tarea"]')).not.toBeNull();
    await user.click(titulo);
    expect(plegable.open).toBe(true);
  });
});

describe('Ejecuciones — panel lateral y selección', () => {
  it('el panel lateral se pliega como el menú y lo recuerda', async () => {
    window.localStorage.removeItem('aisd.ejecuciones.panelPlegado');
    installFakeApi();
    const { user } = renderWithClient(<RunsPage runId={null} />);
    await user.click(await screen.findByRole('button', { name: 'Ocultar el panel lateral' }));
    expect(screen.getByRole('button', { name: 'Mostrar el panel lateral' })).toBeInTheDocument();
    expect(window.localStorage.getItem('aisd.ejecuciones.panelPlegado')).toBe('true');
    await user.click(screen.getByRole('button', { name: 'Mostrar el panel lateral' }));
    expect(window.localStorage.getItem('aisd.ejecuciones.panelPlegado')).toBe('false');
  });
});
