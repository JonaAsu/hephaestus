// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agentView, installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { AgentsPage } from './AgentsPage';

afterEach(() => vi.unstubAllGlobals());

describe('AgentsPage in English', () => {
  useEnglish();

  it('shows status, capabilities and the edit form in English', async () => {
    installFakeApi({
      agents: [agentView({ estado: { agentId: 'x', saludable: true, version: '1.2.3', modelosDetectados: null, ultimoProbeAt: Date.now() - 60_000, detalle: null } })],
    });
    const { user } = renderWithClient(<AgentsPage />);
    const card = await screen.findByRole('listitem', { name: 'Agent Claude Code' });
    expect(screen.getByRole('heading', { name: 'Agents' })).toBeInTheDocument();
    expect(within(card).getByText('Available')).toBeInTheDocument();
    expect(within(card).getByRole('list', { name: 'Capabilities' })).toBeInTheDocument();
    expect(within(card).getByText(/Run on a copy \(fork\)/)).toBeInTheDocument();
    expect(within(card).getByText('Suggested models')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check all' })).toBeInTheDocument();

    await user.click(within(card).getByRole('button', { name: 'Edit Claude Code' }));
    expect(within(card).getByText('Suggested models (one per line)')).toBeInTheDocument();
    expect(within(card).getByText('Default template')).toBeInTheDocument();
    expect(within(card).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('an unchecked agent says "Not checked"', async () => {
    installFakeApi({ agents: [agentView()] });
    renderWithClient(<AgentsPage />);
    expect(await screen.findByText('Not checked')).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
