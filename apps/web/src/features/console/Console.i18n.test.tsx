// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { RunChanges } from './RunChanges';
import { RunConsole } from './RunConsole';

afterEach(() => vi.unstubAllGlobals());

describe('consola en inglés', () => {
  useEnglish();

  it('sin run elegido muestra la ayuda en inglés', () => {
    installFakeApi();
    renderWithClient(<RunConsole runId={null} />);
    expect(screen.getByRole('region', { name: 'Console' })).toHaveTextContent('Dispatch a task or pick one from the list to see its console.');
    expectNoMissingTranslations();
  });

  it('los cambios del run salen en inglés, con el número en formato inglés', async () => {
    installFakeApi({
      changes: {
        r1: {
          cambios: { repos: [{ raiz: '/repo/api', archivos: [{ estado: 'M', ruta: 'src/a.ts' }], lineas: 1234 }], rutaDiff: '/data/runs/r1/diff.patch' },
          diff: 'diff --git a/src/a.ts b/src/a.ts',
          truncado: true,
        },
      },
    });
    renderWithClient(<RunChanges runId="r1" />);
    expect(await screen.findByRole('heading', { name: 'Changes · 1 file · 1,234 diff lines' })).toBeInTheDocument();
    expect(screen.getByText('See diff (truncated)')).toBeInTheDocument();
    expect(screen.getByText(/The full diff is at/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
