// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentView, installFakeApi, makeCard } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { CompetitionPanel } from './CompetitionPanel';

afterEach(() => vi.unstubAllGlobals());

const agents = [agentView(), agentView({ id: 'codex', nombre: 'Codex CLI' })];
const paso = { agentId: 'claude', modelo: 'sonnet' } as never;

describe('CompetitionPanel', () => {
  it('arma la competencia con los agentes elegidos y pasa a listar a las rivales', async () => {
    const card = makeCard({ id: 't1', titulo: 'Amasar', estado: 'lista', paso });
    const api = installFakeApi({ board: [card], agents });
    const { user } = renderWithClient(<CompetitionPanel card={card} />);

    await user.click(await screen.findByRole('button', { name: 'Competir con otros agentes…' }));
    expect(screen.queryByRole('checkbox', { name: /Claude Code/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Crear competencia' })).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /Codex CLI/ }));
    await user.click(screen.getByRole('button', { name: 'Crear competencia' }));

    await waitFor(() => expect(api.writes()[0]).toMatchObject({ method: 'POST', path: '/api/v1/tasks/t1/competencia', body: { rivales: [{ agentId: 'codex' }] } }));
    const rival = await screen.findByRole('link', { name: 'Amasar · codex' });
    expect(rival).toHaveAttribute('href', '#/tablero?tarea=t1-r1');
  });

  it('una tarea que ya se ejecutó y no compite no ofrece nada', async () => {
    const card = makeCard({ id: 't1', estado: 'hecha', paso });
    const api = installFakeApi({ board: [card], agents });
    const { container } = renderWithClient(<CompetitionPanel card={card} />);
    await waitFor(() => expect(api.calls.some((c) => c.path === '/api/v1/tasks/t1/competencia')).toBe(true));
    await waitFor(() => expect(api.calls.some((c) => c.path === '/api/v1/agents')).toBe(true));
    expect(container).toBeEmptyDOMElement();
  });

  it('ya terminada, deja descartar las copias de las demás', async () => {
    const card = makeCard({ id: 't1', titulo: 'Amasar', estado: 'revision', paso });
    const api = installFakeApi({
      board: [card],
      agents,
      competitions: { t1: { id: 'g1', tareas: [{ id: 't1', titulo: 'Amasar', estado: 'revision', archivada: false, agentId: 'claude', modelo: 'sonnet' }, { id: 't2', titulo: 'Amasar · codex', estado: 'revision', archivada: false, agentId: 'codex', modelo: 'gpt' }, { id: 't3', titulo: 'Amasar · otro', estado: 'ejecutando', archivada: false, agentId: 'otro', modelo: null }] } },
    });
    const { user } = renderWithClient(<CompetitionPanel card={card} />);
    await user.click(await screen.findByRole('button', { name: /descartar las copias de las demás/ }));
    expect(await screen.findByRole('status')).toHaveTextContent('Copias de las demás descartadas');
    // La que sigue ejecutándose no se toca.
    expect(api.writes().map((w) => `${w.method} ${w.path}`)).toEqual(['DELETE /api/v1/tasks/t2/copia']);
  });
});
