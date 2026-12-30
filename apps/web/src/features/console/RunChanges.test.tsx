// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { RunChanges } from './RunChanges';

afterEach(() => vi.unstubAllGlobals());

const changes = (over: object = {}) => ({
  cambios: { repos: [{ raiz: '/repo/api', archivos: [{ estado: 'M', ruta: 'src/a.ts' }, { estado: 'A', ruta: 'src/b.ts' }], lineas: 1234 }], rutaDiff: '/data/runs/r1/diff.patch' },
  diff: 'diff --git a/src/a.ts b/src/a.ts\n+nueva línea',
  truncado: false,
  ...over,
});

describe('RunChanges', () => {
  it.each([
    ['repos sin archivos y sin campo sinRepo (runs viejos)', { cambios: { repos: [], rutaDiff: null }, diff: null, truncado: false }, /todavía no era un repositorio git/],
    ['sin registro de cambios', { cambios: null, diff: null, truncado: false }, /todavía no era un repositorio git/],
    ['medido y sin cambios', { cambios: { repos: [], rutaDiff: null, sinRepo: [] }, diff: null, truncado: false }, /no modificó archivos\.$/],
    ['no medible', { cambios: { repos: [], rutaDiff: null, sinRepo: ['/x/front'] }, diff: null, truncado: false }, /\/x\/front no está en un repositorio git/],
  ])('con «explicarVacio» dice por qué no hay diff: %s', async (_caso, respuesta, texto) => {
    installFakeApi({ changes: { r1: respuesta } });
    const { container } = renderWithClient(<RunChanges runId="r1" explicarVacio />);
    expect((await screen.findByRole('note')).textContent).toMatch(texto);
    expect(container.querySelector('section')).toBeNull();
  });

  it('sin «explicarVacio» (la consola) no muestra nada si no hay cambios', async () => {
    const api = installFakeApi({ changes: { r1: { cambios: { repos: [], rutaDiff: null }, diff: null, truncado: false } } });
    const { container } = renderWithClient(<RunChanges runId="r1" />);
    await vi.waitFor(() => expect(api.calls.some((c) => c.path.includes('/runs/r1/changes'))).toBe(true));
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe('');
  });

  it('lista los archivos con su estado y cuenta las líneas del diff', async () => {
    installFakeApi({ changes: { r1: changes() } });
    renderWithClient(<RunChanges runId="r1" />);
    expect(await screen.findByRole('heading', { name: /Cambios · 2 archivos · 1\.234 líneas de diff/ })).toBeInTheDocument();
    const lista = screen.getAllByRole('list')[0]!; // la lista de archivos; el diff (plegado) tiene la suya
    expect(within(lista).getByText('src/a.ts')).toBeInTheDocument();
    expect(within(lista).getByText('src/b.ts')).toBeInTheDocument();
  });

  it('muestra el diff como TEXTO: un diff con HTML no se interpreta', async () => {
    installFakeApi({ changes: { r1: changes({ diff: '+<img src=x onerror=alert(1)>\n+<script>boom()</script>' }) } });
    const { container } = renderWithClient(<RunChanges runId="r1" />);
    await screen.findByText(/Ver diff/);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('pre')!.textContent).toContain('<script>boom()</script>');
  });

  it('un diff recortado lo dice y da la ruta del completo', async () => {
    installFakeApi({ changes: { r1: changes({ truncado: true }) } });
    renderWithClient(<RunChanges runId="r1" />);
    expect(await screen.findByText('Ver diff (recortado)')).toBeInTheDocument();
    expect(screen.getByText('/data/runs/r1/diff.patch')).toBeInTheDocument();
  });

  it('con varios repositorios indica a cuál pertenece cada archivo', async () => {
    installFakeApi({
      changes: {
        r1: changes({
          cambios: {
            repos: [
              { raiz: '/repo/api', archivos: [{ estado: 'M', ruta: 'a.ts' }], lineas: 3 },
              { raiz: '/repo/web', archivos: [{ estado: 'M', ruta: 'w.ts' }], lineas: 4 },
            ],
            rutaDiff: '/d',
          },
        }),
      },
    });
    renderWithClient(<RunChanges runId="r1" />);
    expect(await screen.findByText('(/repo/web)')).toBeInTheDocument();
    expect(screen.getByText('(/repo/api)')).toBeInTheDocument();
  });

  it('lista como máximo 50 archivos y dice cuántos más hay', async () => {
    const archivos = Array.from({ length: 70 }, (_, i) => ({ estado: 'A', ruta: `f${i}.ts` }));
    installFakeApi({ changes: { r1: changes({ cambios: { repos: [{ raiz: '/r', archivos, lineas: 70 }], rutaDiff: '/d' } }) } });
    renderWithClient(<RunChanges runId="r1" />);
    expect(await screen.findByText('… y 20 más')).toBeInTheDocument();
    expect(screen.queryByText('f69.ts')).toBeNull();
  });

  it('un run sin cambios (o sin repositorio) no muestra nada', async () => {
    installFakeApi({ changes: { r1: { cambios: { repos: [], rutaDiff: null }, diff: null, truncado: false } } });
    const { container } = renderWithClient(<RunChanges runId="r1" />);
    await new Promise((r) => setTimeout(r, 30));
    expect(container).toBeEmptyDOMElement();
  });
});
