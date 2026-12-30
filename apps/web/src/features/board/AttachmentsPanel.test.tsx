// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { AttachmentsPanel, formatBytes, toBase64 } from './AttachmentsPanel';

afterEach(() => vi.unstubAllGlobals());

describe('AttachmentsPanel', () => {
  it('formatBytes y toBase64', async () => {
    expect([formatBytes(900), formatBytes(2048), formatBytes(3 * 1024 * 1024)]).toEqual(['900 B', '2 KB', '3.0 MB']);
    expect(await toBase64(new Blob(['harina']))).toBe(btoa('harina'));
  });

  it('sube los archivos elegidos, los lista con su enlace y deja quitarlos', async () => {
    const card = makeCard({ id: 't1', estado: 'lista' });
    const api = installFakeApi({ board: [card] });
    const { user } = renderWithClient(<AttachmentsPanel card={card} />);
    expect(await screen.findByText(/Sin adjuntos/)).toBeInTheDocument();

    await user.upload(screen.getByLabelText('Adjuntar archivos'), new File(['harina y agua'], 'receta.txt', { type: 'text/plain' }));
    const link = await screen.findByRole('link', { name: 'receta.txt' });
    expect(link).toHaveAttribute('href', '/api/v1/tasks/t1/adjuntos/receta.txt');
    expect(api.writes()[0]).toMatchObject({ method: 'POST', path: '/api/v1/tasks/t1/adjuntos', body: { nombre: 'receta.txt', contenido: btoa('harina y agua') } });

    await user.click(screen.getByRole('button', { name: 'Quitar receta.txt' }));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'receta.txt' })).not.toBeInTheDocument());
  });

  it('con la tarea ejecutándose se ven pero no se cambian', async () => {
    const card = makeCard({ id: 't1', estado: 'ejecutando' });
    installFakeApi({ board: [card], attachments: { t1: [{ nombre: 'captura.png', bytes: 2048, ruta: '/datos/adjuntos/t1/captura.png', createdAt: 0 }] } });
    renderWithClient(<AttachmentsPanel card={card} />);
    expect(await screen.findByRole('link', { name: 'captura.png' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Adjuntar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Quitar/ })).not.toBeInTheDocument();
  });
});
