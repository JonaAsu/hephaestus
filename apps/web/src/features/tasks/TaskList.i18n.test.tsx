// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { TaskList } from './TaskList';

afterEach(() => vi.unstubAllGlobals());

describe('lista de tareas en inglés', () => {
  useEnglish();

  it('sin tareas muestra el estado vacío en inglés', async () => {
    installFakeApi();
    renderWithClient(<TaskList onSelectRun={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Recent tasks' })).toBeInTheDocument();
    expect(await screen.findByText('There are no tasks yet.')).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
