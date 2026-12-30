// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLocation } from '../../app/router';
import { installFakeApi, makeSession } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { SessionsPage } from './SessionsPage';

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  window.location.hash = '#/sesiones';
});

function Routed() {
  const { params } = useLocation();
  return <SessionsPage seleccion={params.get('s')} proyecto={params.get('proyecto')} />;
}

describe('SessionsPage in English', () => {
  useEnglish();

  it('shows the list, the detail and the controls in English', async () => {
    installFakeApi({ sessions: [makeSession({ titulo: 'Una sesión', archivada: true }), makeSession({ sessionRef: 'b', titulo: 'Otra', rama: 'main' })] });
    renderWithClient(<Routed />);
    await screen.findByRole('button', { name: /^Otra/ });
    expect(screen.getByRole('heading', { name: 'Local sessions' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search sessions' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by state' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Include archived/ })).toBeInTheDocument();
    const detail = screen.getByRole('region', { name: 'Otra'});
    expect(within(detail).getByText('Folder')).toBeInTheDocument();
    expect(within(detail).getByText('No linked projects.')).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('translates the rename and delete dialogs', async () => {
    installFakeApi({ sessions: [makeSession({ titulo: 'Una sesión' })] });
    const { user } = renderWithClient(<Routed />);
    const detail = await screen.findByRole('region', { name: 'Una sesión'});
    await user.click(within(detail).getByRole('button', { name: 'Rename' }));
    expect(screen.getByRole('dialog', { name: 'Rename session' })).toBeInTheDocument();
    expect(screen.getByText('New title')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await user.click(within(detail).getByRole('button', { name: 'Manage Una sesión' }));
    await user.click(screen.getByRole('menuitem', { name: 'Delete…' }));
    expect(screen.getByText(/“Una sesión” will be deleted from the agent’s store/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
