// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { installFakeApi, makeCard } from './test/fake-api';

class QuietSocket {
  onopen = null;
  onmessage = null;
  onclose = null;
  close() {}
}

beforeEach(() => {
  window.location.hash = '';
  vi.stubGlobal('WebSocket', QuietSocket);
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

describe('App — navegación', () => {
  it('arranca en el tablero y marca la sección activa en la barra lateral', async () => {
    installFakeApi({ board: [makeCard({ titulo: 'Una' })] });
    mount();
    expect(await screen.findByRole('heading', { name: 'Tablero', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tablero' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Sesiones' })).not.toHaveAttribute('aria-current');
  });

  it('cada enlace lleva a su pantalla y el botón Atrás vuelve', async () => {
    installFakeApi();
    const user = userEvent.setup();
    mount();
    await screen.findByRole('heading', { name: 'Tablero', level: 1 });

    await user.click(screen.getByRole('link', { name: 'Sesiones' }));
    expect(await screen.findByRole('heading', { name: 'Sesiones locales' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sesiones' })).toHaveAttribute('aria-current', 'page');

    await user.click(screen.getByRole('link', { name: 'Configuración' }));
    expect(await screen.findByRole('heading', { name: 'Configuración', level: 1 })).toBeInTheDocument();

    await user.click(screen.getByRole('link', { name: 'Ejecuciones' }));
    expect(await screen.findByRole('form', { name: 'Despachar tarea' })).toBeInTheDocument();

    act(() => {
      window.location.hash = '#/sesiones'; // equivale a Atrás/Adelante: cambia el hash
    });
    expect(await screen.findByRole('heading', { name: 'Sesiones locales' })).toBeInTheDocument();
  });

  it('abre directamente la consola de un run por URL', async () => {
    installFakeApi();
    window.location.hash = '#/ejecuciones?run=run-xyz-12345';
    mount();
    expect(await screen.findByRole('region', { name: 'Consola' })).toBeInTheDocument();
    expect(screen.getByText('run-xyz-')).toBeInTheDocument();
  });

  it('una ruta desconocida cae en el tablero', async () => {
    installFakeApi();
    window.location.hash = '#/no-existe';
    mount();
    expect(await screen.findByRole('heading', { name: 'Tablero', level: 1 })).toBeInTheDocument();
  });

  it('la barra lateral informa runs activos, agentes y versión', async () => {
    installFakeApi({ health: { ok: true, version: '9.9.9', schemaVersion: '2', runsActivos: 2 } });
    mount();
    const status = await screen.findByLabelText('Estado');
    expect(await within(status).findByText('2 runs en curso')).toBeInTheDocument();
    expect(within(status).getByText(/2 agentes · v9\.9\.9/)).toBeInTheDocument();
  });

  it('avisa si el servidor no responde', async () => {
    installFakeApi({ failures: { 'GET /api/v1/health': { status: 500, message: 'caído' } } });
    mount();
    expect(await screen.findByText('servidor sin respuesta')).toBeInTheDocument();
  });
});

describe('acceso desde otra máquina', () => {
  it('desde esta máquina no aparece nunca la puerta', async () => {
    installFakeApi();
    mount();
    expect(await screen.findByRole('navigation', { name: 'Principal' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Acceso remoto' })).not.toBeInTheDocument();
  });

  it('desde otra máquina pide el token, rechaza uno incorrecto y con el correcto muestra la app', async () => {
    const api = installFakeApi({ acceso: { requerido: true, autenticado: false, token: 'token-de-prueba' } });
    mount();
    const form = await screen.findByRole('form', { name: 'Acceso remoto' });
    const input = within(form).getByLabelText('Token de acceso');
    expect(input).toHaveAttribute('type', 'password');

    await userEvent.type(input, 'otro');
    await userEvent.click(within(form).getByRole('button', { name: 'Entrar' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent('Token incorrecto.');

    await userEvent.clear(input);
    await userEvent.type(input, 'token-de-prueba');
    await userEvent.click(within(form).getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('navigation', { name: 'Principal' })).toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'Acceso remoto' })).not.toBeInTheDocument();
    expect(api.find('POST', '/api/v1/acceso').map((c) => c.body)).toEqual([{ token: 'otro' }, { token: 'token-de-prueba' }]);
  });
});
