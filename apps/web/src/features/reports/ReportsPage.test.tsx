// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CostReport, UsageTotals } from '@aisd/core';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { ReportsPage } from './ReportsPage';

afterEach(() => vi.unstubAllGlobals());

const totals = (over: Partial<UsageTotals> = {}): UsageTotals => ({ runs: 1, ok: 1, fallidos: 0, costoUsd: 0, runsConCosto: 0, equivalenteUsd: 0, runsConEquivalente: 0, tokensIn: 0, tokensCache: 0, tokensOut: 0, tiempoMs: 0, denegaciones: 0, ...over });

const report: CostReport = {
  rango: { desde: null, hasta: null },
  total: totals({ runs: 5, ok: 4, fallidos: 1, costoUsd: 0.4, runsConCosto: 1, equivalenteUsd: 2.5, runsConEquivalente: 3, tokensIn: 12_000, tokensCache: 9_000, tokensOut: 3_000, tiempoMs: 125_000, denegaciones: 2 }),
  dominios: [
    {
      domainId: 'd1', nombre: 'Trabajo', color: '#7fb5ff',
      total: totals({ runs: 4, ok: 3, fallidos: 1, costoUsd: 2.5, runsConCosto: 3 }),
      proyectos: [
        { projectId: 'p1', nombre: 'tienda', total: totals({ runs: 4, ok: 3, fallidos: 1, costoUsd: 2.5, runsConCosto: 3 }), agentes: [
          { agentId: 'claude', ...totals({ runs: 3, equivalenteUsd: 2.5, runsConEquivalente: 3 }) },
          { agentId: 'codex', ...totals({ runs: 1, tokensIn: 900, tokensOut: 100 }) },
        ] },
      ],
    },
    { domainId: 'd2', nombre: 'Personal', color: null, total: totals(), proyectos: [{ projectId: 'p2', nombre: 'blog', total: totals(), agentes: [{ agentId: 'qwen', ...totals() }] }] },
  ],
  agentes: [
    { agentId: 'claude', ...totals({ runs: 3, equivalenteUsd: 2.5, runsConEquivalente: 3 }) },
    { agentId: 'codex', ...totals({ runs: 1, tokensIn: 900, tokensOut: 100 }) },
    { agentId: 'qwen', ...totals({ costoUsd: 0.4, runsConCosto: 1 }) },
  ],
};

describe('ReportsPage', () => {
  it('muestra totales, dominios, proyectos y agentes', async () => {
    installFakeApi({ costReport: report });
    renderWithClient(<ReportsPage />);
    const totalsBox = await screen.findByLabelText('Totales');
    expect(within(totalsBox).getByText('5')).toBeInTheDocument();
    // Lo pagado por uso y el equivalente de las suscripciones, separados; los tokens sin la caché.
    expect(within(totalsBox).getByText('$0.40')).toBeInTheDocument();
    expect(within(totalsBox).getByText('1 run pagado por uso')).toBeInTheDocument();
    expect(within(totalsBox).getByText('≈$2.50')).toBeInTheDocument();
    expect(within(totalsBox).getByText('1 runs sin valor en USD')).toBeInTheDocument();
    expect(within(totalsBox).getByText('3.0 k → 3.0 k')).toBeInTheDocument();
    expect(within(totalsBox).getByText('entrada nueva → salida · 9.0 k de caché')).toBeInTheDocument();
    expect(within(totalsBox).getByText('2 permisos denegados')).toBeInTheDocument();

    const byDomain = screen.getByLabelText('Por dominio y proyecto');
    for (const name of ['Trabajo', 'tienda', 'Personal', 'blog']) expect(within(byDomain).getByText(name)).toBeInTheDocument();
    expect(within(screen.getByLabelText('Por agente')).getAllByRole('row')).toHaveLength(4); // encabezado + 3 agentes
  });

  it('cada agente en su columna: el pagado en «Costo API», la suscripción como equivalente', async () => {
    installFakeApi({ costReport: report });
    renderWithClient(<ReportsPage />);
    const byAgent = await screen.findByLabelText('Por agente');
    const cells = (agente: string) => [...within(byAgent).getByText(agente).closest('tr')!.querySelectorAll('td')].map((td) => td.textContent);
    const headers = within(byAgent).getAllByRole('columnheader').map((th) => th.textContent);
    const col = (name: string) => headers.indexOf(name);
    expect(cells('claude')[col('Costo API')]).toBe('—');
    expect(cells('claude')[col('Equiv. suscripción')]).toBe('≈$2.50');
    expect(cells('qwen')[col('Costo API')]).toBe('$0.40');
    expect(cells('qwen')[col('Equiv. suscripción')]).toBe('—');
  });

  it('muestra de cuándo son los precios de OpenAI y los actualiza a pedido', async () => {
    const api = installFakeApi({ costReport: report });
    const { user } = renderWithClient(<ReportsPage />);
    const note = await screen.findByLabelText('Precios de OpenAI');
    expect(note).toHaveTextContent('incluidos en esta versión (5 modelos)');
    await user.click(within(note).getByRole('button', { name: 'Actualizar precios' }));
    await waitFor(() => expect(note).toHaveTextContent('actualizada ahora (120 modelos)'));
    expect(api.find('POST', '/api/v1/precios/openai')).toHaveLength(1);
    // Con precios nuevos se vuelve a pedir el informe (los runs de Codex pueden tener valor ahora).
    await waitFor(() => expect(api.find('GET', '/api/v1/reports/costs').length).toBeGreaterThan(1));
  });

  it('una consulta de precios fallida lo dice', async () => {
    const api = installFakeApi({ costReport: report });
    api.state.openAiPrices = { ...api.state.openAiPrices, actualizadoAt: Date.now() - 2 * 3_600_000, automatica: false, error: 'HTTP 503' };
    renderWithClient(<ReportsPage />);
    const note = await screen.findByLabelText('Precios de OpenAI');
    expect(note).toHaveTextContent('actualizada hace 2 h');
    expect(note).toHaveTextContent('La consulta diaria está apagada');
    expect(within(note).getByRole('alert')).toHaveTextContent('La última consulta falló: HTTP 503');
  });

  it('un agente que no informa costo muestra "—", no "$0.00"', async () => {
    installFakeApi({ costReport: report });
    renderWithClient(<ReportsPage />);
    const row = (await within(await screen.findByLabelText('Por agente')).findByText('codex')).closest('tr')!;
    expect(within(row).getAllByText('—').length).toBeGreaterThan(0); // costo y tiempo no informados
    expect(row.textContent).not.toContain('$0.00');
  });

  it('un proyecto con un solo agente no repite la fila del agente; con varios, sí', async () => {
    installFakeApi({ costReport: report });
    renderWithClient(<ReportsPage />);
    const byDomain = await screen.findByLabelText('Por dominio y proyecto');
    expect(within(byDomain).getByText('claude')).toBeInTheDocument(); // tienda tiene 2 agentes
    expect(within(byDomain).queryByText('qwen')).toBeNull(); // blog tiene uno
  });

  it('sin ejecuciones lo dice y no muestra tablas', async () => {
    installFakeApi();
    renderWithClient(<ReportsPage />);
    expect(await screen.findByText('No hubo ejecuciones en este rango.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Totales')).toBeNull();
  });

  it('por defecto pide los últimos 30 días y cambiar el rango vuelve a pedir', async () => {
    const api = installFakeApi({ costReport: report });
    const { user } = renderWithClient(<ReportsPage />);
    await screen.findByLabelText('Totales');
    expect(screen.getByRole('button', { name: 'Últimos 30 días' })).toHaveAttribute('aria-pressed', 'true');
    expect(api.find('GET', '/api/v1/reports/costs')[0]!.path).toMatch(/\?desde=\d+$/);

    await user.click(screen.getByRole('button', { name: 'Todo' }));
    await waitFor(() => expect(api.find('GET', '/api/v1/reports/costs').some((c) => c.path === '/api/v1/reports/costs')).toBe(true));
    expect(screen.getByRole('button', { name: 'Todo' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('los enlaces de exportación llevan el formato y el mismo rango, y descargan', async () => {
    installFakeApi({ costReport: report });
    const { user } = renderWithClient(<ReportsPage />);
    const csv = await screen.findByRole('link', { name: 'Exportar CSV' });
    expect(csv.getAttribute('href')).toMatch(/^\/api\/v1\/export\/runs\?formato=csv&desde=\d+$/);
    expect(csv).toHaveAttribute('download');
    await user.click(screen.getByRole('button', { name: 'Todo' }));
    expect(screen.getByRole('link', { name: 'Exportar JSON' }).getAttribute('href')).toBe('/api/v1/export/runs?formato=json');
  });

  it('un error del servidor se informa', async () => {
    installFakeApi({ failures: { 'GET /api/v1/reports/costs': { status: 500, message: 'x' } } });
    renderWithClient(<ReportsPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('No se pudo cargar el informe.');
  });
});
