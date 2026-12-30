// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { reasonText, waitLabel } from './queue-model';
import { QueuePanel } from './QueuePanel';

afterEach(() => vi.unstubAllGlobals());

describe('cola en inglés', () => {
  useEnglish();

  it('el panel de la cola sale en inglés', async () => {
    installFakeApi({
      queue: {
        pausada: true,
        motivoPausa: 'manual',
        paralelismo: 3,
        activos: [],
        esperando: [{ taskId: 't1', titulo: 'Tarea', proyecto: { id: 'p', nombre: 'tienda' }, agentId: 'claude', posicion: 1, razon: 'sesion-terminal', detalle: 'tmux' }],
        usoDiarioMin: 10,
        presupuestoDiarioMin: 60,
      } as never,
    });
    renderWithClient(<QueuePanel onSelectRun={vi.fn()} />);
    expect(await screen.findByRole('button', { name: 'Resume queue' })).toBeInTheDocument();
    expect(screen.getByText('Queue paused manually: runs in progress finish, but no new ones start.')).toBeInTheDocument();
    expect(screen.getByText('Nothing running.')).toBeInTheDocument();
    expect(screen.getByText('Waiting')).toBeInTheDocument();
    expect(screen.getByText('10 / 60 min')).toBeInTheDocument();
    expect(screen.getByText(/open outside the dashboard: tmux/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Run on a copy: Tarea' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('los textos de las razones también', () => {
    expect(waitLabel('capacidad')).toBe('no slot free');
    expect(reasonText({ razon: 'capacidad' } as never, { paralelismo: 2 })).toMatch(/2 runs are already running/);
    expectNoMissingTranslations();
  });
});
