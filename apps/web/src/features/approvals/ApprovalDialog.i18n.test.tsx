// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalView } from '@aisd/core';
import { Shell } from '../../app/Shell';
import { installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => vi.unstubAllGlobals());

const approval: ApprovalView = {
  id: 'ap1',
  runId: 'r1',
  tool: 'Bash',
  payload: { detalle: 'npm test', input: { command: 'npm test' } },
  estado: 'pendiente',
  solicitadoAt: Date.now(),
  expiraAt: Date.now() + 60_000,
  decididoAt: null,
  motivo: null,
  run: { id: 'r1', agentId: 'claude', taskId: 't1' },
  tarea: { id: 't1', titulo: 'Migrar el login' },
  proyecto: { id: 'p1', nombre: 'tienda' },
};

describe('diálogo de permisos en inglés', () => {
  useEnglish();

  it('muestra la solicitud y los botones en inglés', async () => {
    installFakeApi({ approvals: [approval] });
    renderWithClient(<Shell route="tablero"><p>contenido</p></Shell>);
    const dialog = await screen.findByRole('dialog', { name: 'An agent is asking for permission' });
    expect(dialog).toHaveTextContent('claude wants to use Bash in the task Migrar el login (tienda). No policy auto-approves it.');
    expect(within(dialog).getByRole('button', { name: 'Allow' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Decide later' })).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent(/Auto-denies in/);
    expectNoMissingTranslations();
  });
});
