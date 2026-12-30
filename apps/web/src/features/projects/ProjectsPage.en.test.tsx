// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeHistoryItem } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { PROJECT_TABS } from './projects-model';
import { ProjectsPage } from './ProjectsPage';

afterEach(() => vi.unstubAllGlobals());

describe('ProjectsPage in English', () => {
  useEnglish();

  it('shows the list, the detail header and the tabs in English', async () => {
    installFakeApi();
    const { user } = renderWithClient(<ProjectsPage />);
    await screen.findByRole('region', { name: 'Interno' });
    expect(screen.getByRole('heading', { name: 'Projects' })).toBeInTheDocument();
    expect(screen.getByText(/saved in/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Domain' })).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Search projects' })).toBeInTheDocument();
    const detail = screen.getAllByRole('region', { name: 'tienda' }).find((r) => r.querySelector('[role=tablist]') !== null)!;
    expect(within(detail).getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Overview', 'Tasks',
      'Sessions and policies', 'Components']);
    expect(within(detail).getByRole('button', { name: '+ New task' })).toBeInTheDocument();
    await user.click(within(screen.getByRole('region', { name: 'Interno' })).getByRole('button', { name: 'Actions for domain Interno' }));
    expect(screen.getByRole('menuitem', { name: 'Edit name and color' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it.each(PROJECT_TABS.map((tab) => tab.id))('the «%s» tab is fully translated', async (tab) => {
    installFakeApi({ history: { 'p-tienda': [makeHistoryItem({ tarea: { titulo: 'Horno' } })] } });
    renderWithClient(<ProjectsPage seleccion="p-tienda" pestana={tab} />);
    const panel = await screen.findByRole('tabpanel');
    // Espera a que el panel termine de cargar (ningún «Loading…» a la vista).
    await waitFor(() => expect(panel.textContent).not.toMatch(/Loading…|Cargando…/));
    expectNoMissingTranslations();
  });
});
