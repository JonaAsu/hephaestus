// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Shell } from '../../app/Shell';
import { getPrefs } from '../../prefs/store';
import { installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { PreferencesPage } from './PreferencesPage';

const page = () => renderWithClient(<Shell route="preferencias"><PreferencesPage /></Shell>);

beforeEach(() => void installFakeApi());
afterEach(() => vi.unstubAllGlobals());

describe('Preferencias', () => {
  it('cada elección se aplica al instante y avisa; sin cuenta no ofrece «todas mis aplicaciones»', async () => {
    const { user } = page();
    await user.click(screen.getByRole('radio', { name: 'Oscuro' }));
    expect(document.documentElement.dataset['tema']).toBe('oscuro');
    expect(screen.getByText('Preferencias guardadas en este navegador.')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: '130 %' }));
    expect(document.documentElement.style.fontSize).toBe('130%');
    await user.click(screen.getByRole('switch', { name: 'Subrayar enlaces' }));
    expect(document.documentElement.dataset['subrayar']).toBe('si');
    await user.click(screen.getByRole('radio', { name: 'Superior' }));
    expect(document.getElementById('menu-superior')).not.toBeNull();
    expect(screen.queryByRole('group', { name: 'Menú lateral' })).toBeNull(); // no aplica con el menú arriba
  });

  it('restablecer un grupo toca solo ese; restablecer todo pide confirmación', async () => {
    const { user } = page();
    await user.click(screen.getByRole('radio', { name: 'Claro' }));
    await user.click(screen.getByRole('radio', { name: '115 %' }));
    await user.click(screen.getByRole('button', { name: 'Restablecer Apariencia' }));
    expect(getPrefs()).toMatchObject({ theme: 'fragua', fontScale: 115 });
    await user.click(screen.getByRole('button', { name: 'Restablecer todo' }));
    expect(getPrefs().fontScale).toBe(115);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restablecer todo' }));
    expect(getPrefs().fontScale).toBe(100);
  });

  describe('en inglés', () => {
    useEnglish();
    it('todo sale traducido', async () => {
      const { user } = page();
      await user.click(screen.getByRole('button', { name: 'Reset all' }));
      expect(screen.getByRole('dialog')).toHaveTextContent('Reset all preferences?');
      expectNoMissingTranslations();
    });
  });
});
