// @vitest-environment jsdom
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalView } from '@aisd/core';
import { Shell } from '../../app/Shell';
import { installFakeApi, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';

let api: FakeApi;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const approval = (over: Partial<ApprovalView> = {}): ApprovalView => ({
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
  ...over,
});

const mount = (approvals: ApprovalView[]) => {
  api = installFakeApi({ approvals });
  return renderWithClient(<Shell route="tablero"><p>contenido</p></Shell>);
};

describe('diálogo de permisos', () => {
  it('sin solicitudes pendientes no aparece nada', async () => {
    mount([]);
    await screen.findByText('contenido');
    await waitFor(() => expect(api.find('GET', '/api/v1/approvals').length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/permiso pendiente|permisos pendientes/)).toBeNull();
  });

  it('muestra quién pide qué, en qué tarea, y la cuenta regresiva', async () => {
    mount([approval()]);
    const dialog = await screen.findByRole('dialog', { name: 'Un agente pide permiso' });
    expect(within(dialog).getByText('claude')).toBeInTheDocument();
    expect(within(dialog).getByText('Bash')).toBeInTheDocument();
    expect(within(dialog).getByText('Migrar el login')).toBeInTheDocument();
    expect(within(dialog).getByText(/\(tienda\)/)).toBeInTheDocument();
    expect(within(dialog).getByText('npm test')).toBeInTheDocument();
    expect(within(dialog).getByRole('status')).toHaveTextContent(/Se deniega sola en (1 min 00 s|59 s)/);
  });

  it('el foco inicial NO está en un botón: un Enter o espacio al azar no concede nada', async () => {
    mount([approval()]);
    const dialog = await screen.findByRole('dialog');
    const permitir = within(dialog).getByRole('button', { name: 'Permitir' });
    const denegar = within(dialog).getByRole('button', { name: 'Denegar' });
    expect(permitir).not.toHaveFocus();
    expect(denegar).not.toHaveFocus();
    expect(document.activeElement).toBe(dialog.querySelector('[data-autofocus]')); // el texto neutro, a propósito
  });

  it('muestra lo que escribió el agente como TEXTO, nunca como HTML', async () => {
    mount([approval({ payload: { detalle: '<img src=x onerror=alert(1)> y <b>negrita</b>', input: null } })]);
    const dialog = await screen.findByRole('dialog');
    expect(dialog.querySelector('img')).toBeNull();
    expect(dialog.querySelector('b')).toBeNull();
    expect(within(dialog).getByText(/<img src=x onerror=alert\(1\)>/)).toBeInTheDocument();
  });

  it('Permitir manda la decisión sin motivo y el diálogo se va cuando el servidor ya no la lista', async () => {
    const { user } = mount([approval()]);
    await user.click(await screen.findByRole('button', { name: 'Permitir' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/approvals/ap1/decision')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/approvals/ap1/decision')[0]!.body).toEqual({ decision: 'permitir' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Denegar manda el motivo escrito (recortado)', async () => {
    const { user } = mount([approval()]);
    await user.type(await screen.findByLabelText(/Motivo si lo denegás/), '  no toques producción  ');
    await user.click(screen.getByRole('button', { name: 'Denegar' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/approvals/ap1/decision')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/approvals/ap1/decision')[0]!.body).toEqual({ decision: 'denegar', motivo: 'no toques producción' });
  });

  it('el motivo no se manda al permitir, aunque se haya escrito', async () => {
    const { user } = mount([approval()]);
    await user.type(await screen.findByLabelText(/Motivo si lo denegás/), 'x');
    await user.click(screen.getByRole('button', { name: 'Permitir' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/approvals/ap1/decision')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/approvals/ap1/decision')[0]!.body).toEqual({ decision: 'permitir' });
  });

  it('si ya venció (409) muestra el error del servidor y el diálogo sigue hasta que la lista se actualice', async () => {
    const { user } = mount([approval()]);
    api.state.failures['POST /api/v1/approvals/ap1/decision'] = { status: 409, message: 'La solicitud de permiso ya fue resuelta (puede haber vencido).' };
    await user.click(await screen.findByRole('button', { name: 'Permitir' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('ya fue resuelta');
  });

  it('"Decidir después" lo oculta SIN decidir y deja un aviso en la barra lateral para volver', async () => {
    const { user } = mount([approval()]);
    await user.click(await screen.findByRole('button', { name: 'Decidir después' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.find('POST', '/api/v1/approvals')).toHaveLength(0); // no se decidió nada

    // Dos accesos: el de la barra lateral (escritorio) y el de la barra de arriba (celular); los dos reabren la solicitud.
    const badges = await screen.findAllByRole('button', { name: /1 permiso pendiente/ });
    expect(badges).toHaveLength(2);
    await user.click(badges[0]!);
    expect(await screen.findByRole('dialog', { name: 'Un agente pide permiso' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Decidir después' }));
    await user.click((await screen.findAllByRole('button', { name: /1 permiso pendiente/ }))[1]!);
    expect(await screen.findByRole('dialog', { name: 'Un agente pide permiso' })).toBeInTheDocument();
  });

  it('Escape equivale a "decidir después": no concede ni deniega', async () => {
    const { user } = mount([approval()]);
    await screen.findByRole('dialog');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.writes()).toHaveLength(0);
  });

  it('con varias solicitudes muestra "solicitud 1 de 2" y pasa a la siguiente al resolver la primera', async () => {
    const { user } = mount([approval(), approval({ id: 'ap2', tool: 'Edit', payload: { detalle: 'src/a.ts', input: null } })]);
    const first = await screen.findByRole('dialog');
    expect(within(first).getByRole('status')).toHaveTextContent('solicitud 1 de 2');
    await user.click(within(first).getByRole('button', { name: 'Denegar' }));
    expect(await screen.findByText('src/a.ts')).toBeInTheDocument(); // pasó a la siguiente
    expect(screen.getByRole('status')).not.toHaveTextContent(/solicitud/); // y ya es la única
  });

  it('la cuenta regresiva baja cada segundo y se marca en rojo al final', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount([approval({ expiraAt: Date.now() + 12_000 })]);
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('status')).toHaveTextContent(/Se deniega sola en 1[12] s/);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(within(dialog).getByRole('status')).toHaveTextContent(/Se deniega sola en (8|9) s/);
    expect(within(dialog).getByText(/Se deniega sola/)).toHaveClass('text-bad');
  });
});
