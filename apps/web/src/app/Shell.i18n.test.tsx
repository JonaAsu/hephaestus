// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../test/i18n';
import { renderWithClient } from '../test/render';
import { Shell } from './Shell';

beforeEach(() => {
  window.localStorage.clear();
  installFakeApi();
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe('Shell en inglés', () => {
  useEnglish();

  it('el menú, la navegación y el estado salen en inglés', async () => {
    const { user } = renderWithClient(<Shell route="tablero">contenido</Shell>);
    expect(screen.getByRole('button', { name: 'Collapse menu' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Board' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Archive' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Preferences' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toHaveTextContent(/no runs in progress/);

    await user.click(screen.getByRole('button', { name: 'Collapse menu' }));
    expect(screen.getByRole('button', { name: 'Expand menu' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Archive' })).toHaveAttribute('title', 'Archive');
    expectNoMissingTranslations();
  });
});
