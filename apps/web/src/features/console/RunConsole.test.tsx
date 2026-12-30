// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Run, RunEvent, RunEventRow } from '@aisd/core';
import { installFakeApi, makeCard } from '../../test/fake-api';
import { runSocketUrl } from './use-run-stream';
import { RunConsole } from './RunConsole';

/** WebSocket simulado: el test decide qué frames llegan y cuándo se cierra. */
class MockSocket {
  static instances: MockSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((m: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  closed = false;
  constructor(readonly url: string) {
    MockSocket.instances.push(this);
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  push(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  serverClose(code: number) {
    this.onclose?.({ code });
  }
}

const event = (seq: number, payload: RunEvent): RunEventRow => ({ id: `e${seq}`, runId: 'run-1', seq, ts: seq, tipo: payload.tipo, payload });
const run = (overrides: Partial<Run> = {}) =>
  ({ id: 'run-1', estado: 'corriendo', agentId: 'claude', modelo: 'sonnet', esfuerzo: 'high', costoUsd: null, startedAt: 0, endedAt: null, error: null, ...overrides }) as Run;

beforeEach(() => {
  MockSocket.instances = [];
  vi.stubGlobal('WebSocket', MockSocket);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }) as Response));
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const mount = (runId: string | null) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RunConsole runId={runId} />
    </QueryClientProvider>,
  );
const socket = () => MockSocket.instances.at(-1)!;

describe('runSocketUrl', () => {
  it('usa ws/wss según el protocolo y pide desde el último seq', () => {
    expect(runSocketUrl('r 1', 5, { protocol: 'http:', host: 'localhost:5173', pathname: '/' })).toBe('ws://localhost:5173/ws/runs/r%201?desdeSeq=5');
    expect(runSocketUrl('r', 0, { protocol: 'https:', host: 'x.test', pathname: '/' })).toBe('wss://x.test/ws/runs/r?desdeSeq=0');
  });
});

describe('RunConsole', () => {
  it('sin run seleccionado muestra la ayuda y no abre ningún socket', () => {
    mount(null);
    expect(screen.getByText(/Despachá una tarea/)).toBeInTheDocument();
    expect(MockSocket.instances).toHaveLength(0);
  });

  it('renderiza cada tipo de evento y el estado del run en vivo', () => {
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'event', row: event(1, { tipo: 'inicio', sessionRef: 'abcdef1234567890', modelo: 'haiku' }) });
      socket().push({ type: 'event', row: event(2, { tipo: 'texto', texto: 'Voy a leer el archivo', parcial: false }) });
      socket().push({ type: 'event', row: event(3, { tipo: 'herramienta', nombre: 'Read', detalle: '/x/a.php' }) });
      socket().push({ type: 'event', row: event(4, { tipo: 'herramienta_fin', nombre: 'Read', ok: false, resumen: 'no existe' }) });
      socket().push({ type: 'run', run: run() });
    });

    expect(screen.getByText('Voy a leer el archivo')).toBeInTheDocument();
    expect(screen.getByText(/▸ Read/)).toBeInTheDocument();
    expect(screen.getByText(/✗ no existe/)).toBeInTheDocument();
    expect(screen.getByText('abcdef12')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('en vivo');
    expect(screen.getByText('corriendo')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
  });

  it('muestra el texto del agente como TEXTO PLANO: el HTML no se interpreta', () => {
    mount('run-1');
    const malicious = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
    act(() => {
      socket().push({ type: 'event', row: event(1, { tipo: 'texto', texto: malicious, parcial: false }) });
    });
    expect(screen.getByText(malicious)).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(document.querySelector('script')).toBeNull();
  });

  it('un evento repetido no duplica la línea', () => {
    mount('run-1');
    act(() => {
      socket().push({ type: 'event', row: event(1, { tipo: 'texto', texto: 'única', parcial: false }) });
      socket().push({ type: 'event', row: event(1, { tipo: 'texto', texto: 'única', parcial: false }) });
    });
    expect(screen.getAllByText('única')).toHaveLength(1);
  });

  it('al terminar (cierre 1000) no reconecta y oculta el botón Cancelar', () => {
    vi.useFakeTimers();
    mount('run-1');
    act(() => {
      socket().push({ type: 'run', run: run({ estado: 'ok', costoUsd: 0.5, endedAt: 4000 }) });
      socket().serverClose(1000);
    });
    expect(screen.getByRole('status')).toHaveTextContent('cerrado');
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull();
    expect(screen.getByText('$0.50')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(MockSocket.instances).toHaveLength(1);
  });

  it('si se corta la conexión, reconecta con backoff pidiendo desde el último seq', () => {
    vi.useFakeTimers();
    mount('run-1');
    act(() => {
      socket().push({ type: 'event', row: event(1, { tipo: 'texto', texto: 'a', parcial: false }) });
      socket().push({ type: 'event', row: event(2, { tipo: 'texto', texto: 'b', parcial: false }) });
      socket().serverClose(1006);
    });
    expect(screen.getByRole('status')).toHaveTextContent('reconectando');

    act(() => void vi.advanceTimersByTime(1000));
    expect(MockSocket.instances).toHaveLength(2);
    expect(socket().url).toContain('desdeSeq=2');

    // El backoff crece si vuelve a fallar.
    act(() => socket().serverClose(1006));
    act(() => void vi.advanceTimersByTime(1000));
    expect(MockSocket.instances).toHaveLength(2); // todavía no: ahora espera 2 s
    act(() => void vi.advanceTimersByTime(1000));
    expect(MockSocket.instances).toHaveLength(3);
  });

  it('un run inexistente (4404) no reconecta y lo informa', () => {
    vi.useFakeTimers();
    mount('run-1');
    act(() => socket().serverClose(4404));
    expect(screen.getByText('Run no encontrado.')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(MockSocket.instances).toHaveLength(1);
  });

  it('al desmontar cierra el socket y cancela la reconexión pendiente', () => {
    vi.useFakeTimers();
    const view = mount('run-1');
    const first = socket();
    act(() => first.serverClose(1006));
    view.unmount();
    act(() => void vi.advanceTimersByTime(30_000));
    expect(MockSocket.instances).toHaveLength(1); // no se abrió ninguno nuevo tras desmontar
    expect(first.closed).toBe(true);
  });

  it('cambiar de run cierra el socket anterior y limpia la consola', () => {
    const view = render(
      <QueryClientProvider client={new QueryClient()}>
        <RunConsole runId="run-1" />
      </QueryClientProvider>,
    );
    const first = socket();
    act(() => first.push({ type: 'event', row: event(1, { tipo: 'texto', texto: 'del primero', parcial: false }) }));
    expect(screen.getByText('del primero')).toBeInTheDocument();

    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RunConsole runId="run-2" />
      </QueryClientProvider>,
    );
    expect(first.closed).toBe(true);
    expect(screen.queryByText('del primero')).toBeNull();
    expect(socket().url).toContain('/ws/runs/run-2');
  });
});

describe('RunConsole — vista Respuesta', () => {
  it('un run compactado por la retención avisa que el proceso se borró y abre la respuesta guardada', () => {
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'run', run: run({ estado: 'ok', endedAt: 5, resumen: 'Respuesta **guardada**', compactadaAt: 9 }) });
    });
    expect(screen.getByRole('note')).toHaveTextContent(/La retención ya borró el detalle del proceso/);
    expect(screen.getByRole('tabpanel', { name: 'Respuesta del agente' }).querySelector('strong')!.textContent).toBe('guardada');
  });

  it('un run completo no muestra el aviso de retención', () => {
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'run', run: run({ estado: 'ok', endedAt: 5, resumen: 'ok' }) });
    });
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('un run terminado con respuesta la muestra renderizada (markdown, no texto plano)', () => {
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'run', run: run({ estado: 'ok', endedAt: 5, resumen: '# Listo\n\nCambié **2 archivos**:\n- `a.ts`\n- b.ts' }) });
    });

    // Se abre sola en "Respuesta": el run ya terminó y hay respuesta.
    expect(screen.getByRole('tab', { name: 'Respuesta', selected: true })).toBeInTheDocument();
    const panel = screen.getByRole('tabpanel', { name: 'Respuesta del agente' });
    expect(panel).toHaveTextContent('Listo');
    expect(panel.querySelector('strong')!.textContent).toBe('2 archivos');
    expect(panel.querySelectorAll('li')).toHaveLength(2);

    // "Proceso" vuelve a la consola de eventos.
    act(() => screen.getByRole('tab', { name: 'Proceso' }).click());
    expect(screen.queryByRole('tabpanel', { name: 'Respuesta del agente' })).toBeNull();
  });

  it('mientras corre se ve el proceso; con el evento fin la pestaña se habilita sin robar la vista', () => {
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'run', run: run() });
      socket().push({ type: 'event', row: event(1, { tipo: 'texto', texto: 'trabajando…', parcial: false }) });
    });
    expect(screen.getByRole('tab', { name: 'Respuesta' })).toBeDisabled();
    expect(screen.getByText('trabajando…')).toBeInTheDocument();

    act(() => {
      socket().push({ type: 'event', row: event(2, { tipo: 'fin', ok: true, resumen: 'Todo **ok**' }) });
    });
    // El run sigue marcado corriendo: la consola no cambia sola, pero la pestaña ya sirve.
    expect(screen.getByRole('tab', { name: 'Respuesta' })).toBeEnabled();
    expect(screen.getByText('trabajando…')).toBeInTheDocument();

    act(() => screen.getByRole('tab', { name: 'Respuesta' }).click());
    expect(screen.getByRole('tabpanel', { name: 'Respuesta del agente' }).querySelector('strong')!.textContent).toBe('ok');
  });

  it('la respuesta del agente nunca se interpreta como HTML', () => {
    mount('run-1');
    act(() => {
      socket().push({ type: 'run', run: run({ estado: 'ok', endedAt: 5, resumen: 'fin <img src=x onerror=alert(1)>' }) });
    });
    const panel = screen.getByRole('tabpanel', { name: 'Respuesta del agente' });
    expect(panel.querySelector('img')).toBeNull();
    expect(panel).toHaveTextContent('<img src=x onerror=alert(1)>');
  });

  it('un run terminado sin respuesta se queda en el proceso, con la pestaña deshabilitada', () => {
    mount('run-1');
    act(() => {
      socket().push({ type: 'run', run: run({ estado: 'fallo', endedAt: 5, error: 'explotó' }) });
    });
    expect(screen.getByRole('tab', { name: 'Proceso', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Respuesta' })).toBeDisabled();
  });

  it('cambiar de run resetea la pestaña elegida', () => {
    const view = mount('run-1');
    act(() => {
      socket().push({ type: 'run', run: run({ estado: 'ok', endedAt: 5, resumen: 'respuesta uno' }) });
    });
    act(() => screen.getByRole('tab', { name: 'Proceso' }).click());
    expect(screen.getByRole('tab', { name: 'Proceso', selected: true })).toBeInTheDocument();

    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <RunConsole runId="run-2" />
      </QueryClientProvider>,
    );
    act(() => {
      socket().push({ type: 'run', run: { ...run({ estado: 'ok', endedAt: 9, resumen: 'respuesta dos' }), id: 'run-2' } });
    });
    expect(screen.getByRole('tab', { name: 'Respuesta', selected: true })).toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'Respuesta del agente' })).toHaveTextContent('respuesta dos');
  });
});

describe('RunConsole — pipelines', () => {
  const steps = [
    { id: 'st1', taskId: 'T1', orden: 1, agentId: 'claude', rol: 'implementar', modelo: 'm', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, estado: 'ok' },
    { id: 'st2', taskId: 'T1', orden: 2, agentId: 'codex', rol: 'revisar', modelo: 'm', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, estado: 'corriendo' },
  ];

  it('un run de un pipeline muestra "paso k/n · rol"', async () => {
    installFakeApi({ board: [makeCard({ id: 'T1' })], details: { T1: { pasos: steps as never } } });
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'run', run: run({ taskId: 'T1', stepId: 'st2' } as Partial<Run>) });
    });
    expect(await screen.findByText('paso 2/2 · revisar')).toBeInTheDocument();
  });

  describe('selector de pasos', () => {
    const three = [
      steps[0],
      { ...steps[1], estado: 'ok' },
      { id: 'st3', taskId: 'T1', orden: 3, agentId: 'codex', rol: 'cerrar', modelo: 'm', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, estado: 'pendiente' },
    ];
    const runOf = (id: string, stepId: string, over: Partial<Run> = {}) => ({ id, taskId: 'T1', stepId, estado: 'ok', agentId: 'claude', modelo: 'm', esfuerzo: null, startedAt: Number(id.replace(/\D/g, '') || 0), endedAt: 9, ...over }) as Run;

    it('muestra todos los pasos y cada uno lleva al run de ESE paso (no solo al último)', async () => {
      installFakeApi({ board: [makeCard({ id: 'T1' })], details: { T1: { pasos: three as never, runs: [runOf('run-1', 'st1'), runOf('run-2', 'st2')] } } });
      mount('run-2');
      act(() => {
        socket().open();
        socket().push({ type: 'run', run: run({ id: 'run-2', taskId: 'T1', stepId: 'st2', estado: 'ok', endedAt: 9 } as Partial<Run>) });
      });
      const nav = await screen.findByRole('navigation', { name: 'Pasos de la tarea' });
      const buttons = within(nav).getAllByRole('button');
      expect(buttons).toHaveLength(3);
      expect(within(nav).getByRole('button', { name: /^Paso 2: revisar/ })).toHaveAttribute('aria-current', 'step');
      expect(within(nav).getByRole('button', { name: /^Paso 1: implementar/ })).not.toHaveAttribute('aria-current');

      act(() => within(nav).getByRole('button', { name: /^Paso 1: implementar/ }).click());
      expect(window.location.hash).toBe('#/ejecuciones?run=run-1');
    });

    it('un paso que todavía no corrió no se puede abrir', async () => {
      installFakeApi({ board: [makeCard({ id: 'T1' })], details: { T1: { pasos: three as never, runs: [runOf('run-1', 'st1'), runOf('run-2', 'st2')] } } });
      mount('run-2');
      act(() => {
        socket().open();
        socket().push({ type: 'run', run: run({ id: 'run-2', taskId: 'T1', stepId: 'st2', estado: 'ok' } as Partial<Run>) });
      });
      const nav = await screen.findByRole('navigation', { name: 'Pasos de la tarea' });
      expect(within(nav).getByRole('button', { name: /^Paso 3: cerrar/ })).toBeDisabled();
    });

    it('un paso reintentado lleva a su run más reciente', async () => {
      installFakeApi({
        board: [makeCard({ id: 'T1' })],
        details: { T1: { pasos: three as never, runs: [runOf('run-1', 'st1', { estado: 'fallo', startedAt: 1 }), runOf('run-7', 'st1', { startedAt: 7 }), runOf('run-8', 'st2', { startedAt: 8 })] } },
      });
      mount('run-8');
      act(() => {
        socket().open();
        socket().push({ type: 'run', run: run({ id: 'run-8', taskId: 'T1', stepId: 'st2', estado: 'ok' } as Partial<Run>) });
      });
      const nav = await screen.findByRole('navigation', { name: 'Pasos de la tarea' });
      act(() => within(nav).getByRole('button', { name: /^Paso 1: implementar/ }).click());
      expect(window.location.hash).toBe('#/ejecuciones?run=run-7');
    });

    it('una tarea de un solo paso no muestra el selector', async () => {
      installFakeApi({ board: [makeCard({ id: 'T1' })], details: { T1: { pasos: [steps[0]] as never, runs: [runOf('run-1', 'st1')] } } });
      mount('run-1');
      act(() => {
        socket().open();
        socket().push({ type: 'run', run: run({ taskId: 'T1', stepId: 'st1' } as Partial<Run>) });
      });
      await screen.findByText(/claude · sonnet/);
      expect(screen.queryByRole('navigation', { name: 'Pasos de la tarea' })).toBeNull();
    });
  });

  it('un run de una tarea de un solo paso no muestra el contador', async () => {
    installFakeApi({ board: [makeCard({ id: 'T1' })], details: { T1: { pasos: [steps[0]] as never } } });
    mount('run-1');
    act(() => {
      socket().open();
      socket().push({ type: 'run', run: run({ taskId: 'T1', stepId: 'st1' } as Partial<Run>) });
    });
    await screen.findByText(/claude · sonnet/);
    expect(screen.queryByText(/paso \d\/\d/)).toBeNull();
  });
});
