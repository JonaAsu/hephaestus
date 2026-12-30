// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, READ_TIMEOUT_MS } from './client';

/** Un fetch que nunca responde (conexión muerta tras suspender la Mac), pero que respeta el abort como el real. */
function hangingFetch() {
  return vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  }));
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('api: pedidos que nunca responden', () => {
  it('una lectura colgada termina con error pasado el tope, en vez de quedar «cargando» para siempre', async () => {
    vi.stubGlobal('fetch', hangingFetch());
    const pedido = api.health();
    const resultado = pedido.then(() => null, (e: unknown) => e);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS + 1);
    const error = await resultado;
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).message).toBe('El servidor no respondió a tiempo.');
  });

  it('una lectura que responde a tiempo no se corta', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as Response));
    await expect(api.health()).resolves.toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 2); // el temporizador se limpió: no aborta nada después
  });

  it('una escritura no lleva tope: puede tardar de verdad', async () => {
    const fetchMock = hangingFetch();
    vi.stubGlobal('fetch', fetchMock);
    void api.createTask({ projectId: 'p', titulo: 't', descripcion: '' }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS * 3);
    const init = fetchMock.mock.calls[0]![1];
    expect(init?.signal).toBeUndefined();
  });
});
