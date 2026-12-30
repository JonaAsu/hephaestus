// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { scopeLabel } from './policy-model';
import { SettingsPage } from './SettingsPage';
import { splitLabel } from './SettingsForm';

afterEach(() => vi.unstubAllGlobals());

describe('Configuración en inglés', () => {
  useEnglish();

  it('el menú y las pestañas de ajustes salen en inglés, con las etiquetas completas de Integraciones', async () => {
    installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="integraciones" />);
    const tab = await screen.findByRole('region', { name: 'Integrations' });
    expect(screen.getByRole('navigation', { name: 'Settings sections' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Settings' })).toBeInTheDocument();
    expect(within(tab).getByRole('group', { name: 'Notes (Obsidian, Logseq…)' })).toBeInTheDocument();
    expect(within(tab).getByRole('group', { name: 'Notifications (webhook)' })).toBeInTheDocument();
    expect(within(tab).getByRole('group', { name: 'Prompt improvement' })).toBeInTheDocument();
    expect(within(tab).getByLabelText('Notes: vault or root folder')).toBeInTheDocument();
    expect(within(tab).getByLabelText('Notes: app')).toBeInTheDocument();
    expect(within(tab).getByLabelText('Notifications: webhook')).toBeInTheDocument();
    expect(within(tab).getByLabelText('Prompt improvement: engine')).toBeInTheDocument();
    expect(within(tab).getAllByPlaceholderText('off').length).toBeGreaterThanOrEqual(2);

    // La ayuda del «?» sale en inglés.
    await user.click(within(tab).getByRole('button', { name: 'Help: Notes: vault or root folder' }));
    expect(within(tab).getByText(/Absolute path to your vault/)).toBeVisible();
    await user.click(within(tab).getByRole('button', { name: 'Help: Notes (Obsidian, Logseq…)' }));
    expect(within(tab).getByText(/Your notes as the central brain/)).toBeVisible();
    expectNoMissingTranslations();
  });

  it('Ejecución y Datos: títulos, unidades y ayudas en inglés', async () => {
    installFakeApi();
    renderWithClient(<SettingsPage seccion="ejecucion" />);
    expect(await screen.findByLabelText('Parallel runs')).toBeInTheDocument();
    expect(screen.getByLabelText('Daily run-time budget')).toBeInTheDocument();
    expect(screen.getByLabelText('Queue paused')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save settings' })).toBeInTheDocument();
    expect(screen.getAllByText('lines').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('group', { name: 'Time limits' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Pipelines' })).toBeInTheDocument();
    expect(screen.getByText(/Maximum number of simultaneous runs/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('un valor inválido se informa en inglés', async () => {
    installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="ejecucion" />);
    const field = await screen.findByLabelText('Parallel runs');
    await user.clear(field);
    await user.type(field, 'abc');
    await user.click(screen.getByRole('button', { name: 'Save settings' }));
    expect(await screen.findByText('Enter a whole number.')).toBeInTheDocument();
    expect(screen.getByText(/Unsaved changes in:/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('Permisos: lista, estado vacío y diálogo de nueva política', async () => {
    installFakeApi();
    const { user } = renderWithClient(<SettingsPage seccion="permisos" />);
    const section = await screen.findByRole('region', { name: 'Permission policies' });
    expect(await within(section).findByRole('region', { name: 'Active policies' })).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: '+ New policy' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('heading', { name: 'New policy' })).toBeInTheDocument();
    expect(within(dialog).getByText('Auto-allowed tools (one per line or comma-separated)')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Save policy' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('Plantillas: bloques, lista y diálogos en inglés', async () => {
    installFakeApi({ roles: [{ rol: 'implementar', titulo: '', descripcion: '', plantilla: 'Tarea: {{titulo}}' }, { rol: 'horno', titulo: 'Horno', descripcion: '', plantilla: 'Revisá el horno.' }] });
    const { user } = renderWithClient(<SettingsPage seccion="plantillas" />);
    const section = await screen.findByRole('region', { name: 'Templates' });
    expect(within(section).getByRole('region', { name: 'Step templates' })).toBeInTheDocument();
    expect(within(section).getByRole('region', { name: 'Fixed prompts' })).toBeInTheDocument();
    expect(await within(section).findByRole('button', { name: 'View or edit implementar' })).toBeInTheDocument();
    await user.click(within(section).getByRole('button', { name: 'Help: Templates' }));
    await user.click(within(section).getByRole('button', { name: '+ New step template' }));
    const dialog = await screen.findByRole('dialog', { name: 'New step template' });
    await user.type(within(dialog).getByLabelText('Name'), 'Bad Name');
    expect(within(dialog).getByText('Lowercase letters, numbers and hyphens only (e.g. security-review).')).toBeInTheDocument();
    expect(within(dialog).getByRole('group', { name: 'Insert variable' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('Servidor', async () => {
    installFakeApi();
    renderWithClient(<SettingsPage seccion="servidor" />);
    const section = await screen.findByRole('region', { name: 'Server status' });
    expect(await within(section).findByText('Database schema')).toBeInTheDocument();
    expect(within(section).getByText('Active runs')).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('scopeLabel y splitLabel respetan el idioma', () => {
    const names = { agent: (id: string) => id, project: (id: string) => id };
    expect(scopeLabel({ agentId: 'c', projectId: 'n' }, names)).toBe('c in n');
    expect(scopeLabel({ agentId: 'c', projectId: null }, names)).toBe('Agent c');
    expect(splitLabel('Notes: app', 'Notes (Obsidian, Logseq…)')).toEqual({ prefix: 'Notes: ', rest: 'app' });
    expectNoMissingTranslations();
  });
});
