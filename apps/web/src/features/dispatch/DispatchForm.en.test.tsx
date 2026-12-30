// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { buildDispatchInput, DispatchForm } from './DispatchForm';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (url === '/api/v1/projects' || url === '/api/v1/agents' ? [] : []) }) as Response),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('DispatchForm en inglés', () => {
  useEnglish();

  it('muestra etiquetas y el error de validación en inglés', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <DispatchForm onStarted={vi.fn()} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('form', { name: 'Dispatch task' })).toBeInTheDocument();
    expect(screen.getByText('Maximum budget (USD, optional)')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dispatch' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose a project.');
    expectNoMissingTranslations();
  });

  it('valida en inglés', () => {
    const base = { projectId: 'p', agentId: 'a', prompt: 'x', modelo: 'm', esfuerzo: '', sessionRef: '', budget: '0' };
    expect(buildDispatchInput(base)).toEqual({ ok: false, error: 'The budget must be a number greater than 0.' });
    expectNoMissingTranslations();
  });
});
