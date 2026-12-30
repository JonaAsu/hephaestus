// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { Suggestions } from './Suggestions';

afterEach(() => vi.unstubAllGlobals());

const sugerencias = [{ titulo: 'Medir el gas', descripcion: 'Falta medirlo.' }, { titulo: 'Cambiar la junta', descripcion: '' }];
const render = (extra = {}) => {
  const api = installFakeApi(extra);
  return { api, ...renderWithClient(<Suggestions projectId="p-tienda" agentId="claude" modelo="sonnet" sugerencias={sugerencias} />) };
};

describe('Suggestions', () => {
  it('nada se crea solo; un click la crea en el backlog con el mismo agente y modelo, sin encolarla', async () => {
    const { api, user } = render();
    const crear = await screen.findByRole('button', { name: 'Crear en el backlog: Medir el gas' });
    expect(api.find('POST', '/api/v1/tasks')).toHaveLength(0);
    await user.click(crear);
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/tasks')[0]!.body).toMatchObject({ projectId: 'p-tienda', titulo: 'Medir el gas', descripcion: 'Falta medirlo.', paso: { agentId: 'claude', modelo: 'sonnet' } });
    expect(api.calls.some((c) => c.path.includes('/transition') || c.path.includes('/enqueue'))).toBe(false);
  });

  it('«Crear todas» crea solo las pendientes; una que ya está en el tablero lo dice', async () => {
    const { api, user } = render({ board: [makeCard({ titulo: 'Medir el gas', proyecto: { id: 'p-tienda', nombre: 'tienda' } })] });
    const region = await screen.findByRole('region', { name: 'Pasos siguientes sugeridos' });
    expect(await within(region).findByText('Ya está en el tablero')).toBeInTheDocument();
    expect(within(region).queryByRole('button', { name: 'Crear todas en el backlog' })).toBeNull(); // queda una sola
    await user.click(within(region).getByRole('button', { name: 'Crear en el backlog: Cambiar la junta' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks').map((c) => (c.body as { titulo: string }).titulo)).toEqual(['Cambiar la junta']));
  });

  it('una tarea con el mismo título en otro proyecto no cuenta', async () => {
    render({ board: [makeCard({ titulo: 'Medir el gas', proyecto: { id: 'p-blog', nombre: 'blog' } })] });
    expect(await screen.findByRole('button', { name: 'Crear todas en el backlog' })).toBeInTheDocument();
  });
});
