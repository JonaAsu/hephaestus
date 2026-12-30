// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { ArchivePage } from './ArchivePage';

afterEach(() => vi.unstubAllGlobals());

describe('ArchivePage en inglés', () => {
  useEnglish();

  it('muestra textos, filtros y totales en inglés', async () => {
    installFakeApi({ archived: [makeCard({ titulo: 'Deploy viejo', estado: 'hecha' })] });
    renderWithClient(<ArchivePage />);
    await screen.findByRole('article', { name: 'Deploy viejo' });
    expect(screen.getByRole('switch', { name: 'Group by project' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Filter by domain' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Project tienda' })).toBeInTheDocument();
    expect(screen.getAllByText(/1 archived/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Unarchive' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('muestra el vacío en inglés', async () => {
    installFakeApi({ archived: [] });
    renderWithClient(<ArchivePage />);
    expect(await screen.findByText(/No archived tasks/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
