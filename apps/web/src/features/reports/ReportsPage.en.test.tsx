// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CostReport, UsageTotals } from '@aisd/core';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { ReportsPage } from './ReportsPage';

afterEach(() => vi.unstubAllGlobals());

const totals = (over: Partial<UsageTotals> = {}): UsageTotals => ({ runs: 1, ok: 1, fallidos: 0, costoUsd: 0, runsConCosto: 0, equivalenteUsd: 0, runsConEquivalente: 0, tokensIn: 0, tokensCache: 0, tokensOut: 0, tiempoMs: 0, denegaciones: 0, ...over });
const report: CostReport = {
  rango: { desde: null, hasta: null },
  total: totals({ runs: 5, ok: 4, fallidos: 1, costoUsd: 0.4, runsConCosto: 1, equivalenteUsd: 2.5, runsConEquivalente: 3, tokensIn: 100, denegaciones: 2 }),
  dominios: [{ domainId: 'd1', nombre: 'Trabajo', color: null, total: totals(), proyectos: [] }],
  agentes: [{ agentId: 'claude', ...totals() }],
};

describe('ReportsPage en inglés', () => {
  useEnglish();

  it('muestra totales y encabezados en inglés', async () => {
    installFakeApi({ costReport: report });
    renderWithClient(<ReportsPage />);
    const box = await screen.findByLabelText('Totals');
    expect(within(box).getByText('API cost')).toBeInTheDocument();
    expect(within(box).getByText('Subscription equivalent')).toBeInTheDocument();
    expect(within(box).getByText('1 pay-per-use run')).toBeInTheDocument();
    expect(within(box).getByText('1 runs with no USD value')).toBeInTheDocument();
    expect(within(box).getByText('2 permissions denied')).toBeInTheDocument();
    expect(await screen.findByLabelText('OpenAI prices')).toHaveTextContent('prices bundled with this version');
    expect(screen.getByRole('button', { name: 'Last 30 days' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Export CSV' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('muestra el vacío en inglés', async () => {
    installFakeApi({ costReport: { ...report, total: totals({ runs: 0 }) } });
    renderWithClient(<ReportsPage />);
    expect(await screen.findByText('There were no runs in this range.')).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});
