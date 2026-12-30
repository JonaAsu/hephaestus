// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { DatabasePage } from './DatabasePage';

afterEach(() => vi.unstubAllGlobals());

describe('DatabasePage en inglés', () => {
  useEnglish();

  it('muestra el motor, la conexión y el formulario en inglés', async () => {
    installFakeApi();
    renderWithClient(<DatabasePage />);
    const region = await screen.findByRole('region', { name: 'Active engine' });
    expect(within(region).getByText('SQLite (local file)')).toBeInTheDocument();
    expect(screen.getByText('not configured')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Transfer to PostgreSQL/ })).toBeDisabled();
    const { default: userEvent } = await import('@testing-library/user-event');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Configure connection' }));
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByLabelText('Port')).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
