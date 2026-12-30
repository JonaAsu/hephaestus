// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { DatabasePage } from './DatabasePage';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

const PG = { configurado: true, host: 'pg.vpn.local', port: 5432, database: 'aisd', user: 'aisd', ssl: false, passwordGuardada: true };

async function renderDb(overrides = {}) {
  api = installFakeApi(overrides);
  const view = renderWithClient(<DatabasePage />);
  await screen.findByRole('region', { name: 'Motor activo' });
  return view;
}

describe('DatabasePage', () => {
  it('muestra el motor activo, la ruta de SQLite y que Postgres no está configurado', async () => {
    await renderDb();
    expect(within(screen.getByRole('region', { name: 'Motor activo' })).getByText('SQLite (archivo local)')).toBeInTheDocument();
    expect(screen.getByText(/dashboard\.db/)).toBeInTheDocument();
    expect(screen.getByText('sin configurar')).toBeInTheDocument();
    // sin Postgres configurado no se puede ni cambiar el motor ni trasladar
    expect(screen.getByRole('button', { name: /Usar PostgreSQL/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Trasladar a PostgreSQL/ })).toBeDisabled();
  });

  it('guarda la conexión: manda el PUT (sin inventar password vacía) y avisa que queda cifrada', async () => {
    const { user } = await renderDb();
    await user.click(screen.getByRole('button', { name: 'Configurar conexión' }));
    await user.type(screen.getByLabelText('Host'), 'pg.vpn.local');
    await user.type(screen.getByLabelText('Base'), 'aisd');
    await user.type(screen.getByLabelText('Usuario'), 'aisd');
    await user.type(screen.getByLabelText('Contraseña'), 'secreta');
    await user.click(screen.getByRole('button', { name: 'Guardar conexión' }));

    await waitFor(() => expect(api.find('PUT', '/api/v1/db/postgres')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/db/postgres')[0]!.body).toEqual({ host: 'pg.vpn.local', port: 5432, database: 'aisd', user: 'aisd', password: 'secreta', ssl: false });
    expect(await screen.findByRole('status')).toHaveTextContent(/cifrada/);
    expect(await screen.findByText(/aisd@pg\.vpn\.local:5432\/aisd/)).toBeInTheDocument();
  });

  it('al editar, dejar la contraseña vacía la conserva (no viaja el campo)', async () => {
    const { user } = await renderDb({ db: { motor: 'sqlite', archivoConfig: '/x', sqlite: { ruta: '/x/d.db', bytes: 1 }, postgres: PG } });
    await user.click(screen.getByRole('button', { name: 'Editar conexión' }));
    expect(screen.getByLabelText('Contraseña')).toHaveAttribute('placeholder', expect.stringContaining('guardada'));
    await user.click(screen.getByRole('button', { name: 'Guardar conexión' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/db/postgres')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/db/postgres')[0]!.body).not.toHaveProperty('password');
  });

  it('probar conexión informa versión y migraciones; migrar esquema informa lo aplicado', async () => {
    const { user } = await renderDb({ db: { motor: 'sqlite', archivoConfig: '/x', sqlite: { ruta: '/x/d.db', bytes: 1 }, postgres: PG } });
    await user.click(screen.getByRole('button', { name: 'Probar conexión' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Conexión OK · PostgreSQL 16\.4 · migraciones 0\/1/);

    await user.click(screen.getByRole('button', { name: 'Migrar esquema' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/db/postgres/migrar')).toHaveLength(1));
    expect(screen.getByRole('status')).toHaveTextContent(/1 migración aplicada/);
  });

  it('un fallo de conexión (VPN caída) se muestra como error accionable', async () => {
    api = installFakeApi({
      db: { motor: 'sqlite', archivoConfig: '/x', sqlite: { ruta: '/x/d.db', bytes: 1 }, postgres: PG },
      failures: { 'POST /api/v1/db/postgres/probar': { status: 502, message: 'No se llegó a pg.vpn.local:5432 (tiempo agotado). ¿está la VPN de WireGuard activa?' } },
    });
    const { user } = renderWithClient(<DatabasePage />);
    await screen.findByRole('region', { name: 'Motor activo' });
    await user.click(screen.getByRole('button', { name: 'Probar conexión' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/WireGuard/);
  });

  it('traslada datos e informa filas y duración; cambiar el motor avisa del reinicio', async () => {
    const { user } = await renderDb({ db: { motor: 'sqlite', archivoConfig: '/x', sqlite: { ruta: '/x/d.db', bytes: 1 }, postgres: PG } });
    await user.click(screen.getByRole('button', { name: 'Trasladar a PostgreSQL (servidor)' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/db/transferir')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/db/transferir')[0]!.body).toEqual({ destino: 'postgres' });
    expect(screen.getByRole('status')).toHaveTextContent(/42 filas/);

    await user.click(screen.getByRole('button', { name: 'Usar PostgreSQL (servidor)' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/db/motor')).toHaveLength(1));
    expect(screen.getByRole('status')).toHaveTextContent(/REINICIAR/);
  });

  it('si el destino tiene datos (409 con "reemplazar"), pide confirmación y recién ahí manda reemplazar: true', async () => {
    api = installFakeApi({
      db: { motor: 'sqlite', archivoConfig: '/x', sqlite: { ruta: '/x/d.db', bytes: 1 }, postgres: PG },
      failures: { 'POST /api/v1/db/transferir': { status: 409, message: 'La base destino ya tiene datos (12 filas). Elegí "reemplazar" para pisarla.' } },
    });
    const { user } = renderWithClient(<DatabasePage />);
    await screen.findByRole('region', { name: 'Motor activo' });
    await user.click(screen.getByRole('button', { name: 'Trasladar a PostgreSQL (servidor)' }));

    const dialog = await screen.findByRole('dialog', { name: 'El destino ya tiene datos' });
    expect(dialog).toHaveTextContent(/BORRA todo/);
    // al confirmar, el fake ya no falla (se limpia la falla) y viaja reemplazar: true
    api.state.failures = {};
    await user.click(within(dialog).getByRole('button', { name: 'Reemplazar y trasladar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/db/transferir')).toHaveLength(2));
    expect(api.find('POST', '/api/v1/db/transferir')[1]!.body).toEqual({ destino: 'postgres', reemplazar: true });
  });
});
