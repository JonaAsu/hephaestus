import { describe, expect, it, vi } from 'vitest';
import { ClaudeAdapter } from './claude-adapter';
import { parseClaudeUsage } from './plan-usage';

const NOW = 1_800_000_000_000;

/** La forma de `usage_EXPERIMENTAL…()` con una suscripción (recortada: el SDK trae muchas ventanas más en null). */
const respuesta = {
  subscription_type: 'max',
  rate_limits_available: true,
  rate_limits: {
    five_hour: { utilization: 15, resets_at: '2027-01-15T21:10:00.787401+00:00' },
    seven_day: { utilization: 34, resets_at: '2027-01-17T09:00:00+00:00' },
    limits: [
      { kind: 'session', group: 'session', percent: 15, resets_at: '2027-01-15T21:10:00.787401+00:00', severity: 'normal', scope: null },
      { kind: 'weekly_all', group: 'weekly', percent: 34, resets_at: '2027-01-17T09:00:00+00:00', severity: 'normal', scope: null },
      { kind: 'weekly_scoped', group: 'weekly', percent: 0, resets_at: '2027-01-17T09:00:00+00:00', scope: { model: { display_name: 'Fable', id: null }, surface: null } },
      { kind: 'medidor_nuevo', group: 'weekly', percent: 120, resets_at: null, label: 'Horno compartido' },
    ],
  },
};

describe('parseClaudeUsage', () => {
  it('usa las filas del servidor, clasificadas por su tipo (no por el texto)', () => {
    expect(parseClaudeUsage(respuesta, NOW)).toEqual({
      plan: 'max',
      medidoAt: NOW,
      origen: 'consulta',
      limites: [
        { clave: 'sesion', detalle: null, porcentaje: 15, reiniciaAt: Date.parse('2027-01-15T21:10:00.787Z') },
        { clave: 'semana', detalle: null, porcentaje: 34, reiniciaAt: Date.parse('2027-01-17T09:00:00Z') },
        { clave: 'semana-modelo', detalle: 'Fable', porcentaje: 0, reiniciaAt: Date.parse('2027-01-17T09:00:00Z') },
        // Un medidor que esta versión no conoce se muestra igual, acotado a 0-100.
        { clave: 'otro', detalle: 'Horno compartido', porcentaje: 100, reiniciaAt: null },
      ],
    });
  });

  it('sin filas, las ventanas de 5 h y 7 días', () => {
    const { limits: _, ...ventanas } = respuesta.rate_limits;
    expect(parseClaudeUsage({ ...respuesta, rate_limits: ventanas }, NOW)?.limites.map((l) => [l.clave, l.porcentaje])).toEqual([
      ['sesion', 15],
      ['semana', 34],
    ]);
  });

  it('con clave de API (sin límites de plan) o una respuesta rara: null', () => {
    expect(parseClaudeUsage({ subscription_type: null, rate_limits_available: false, rate_limits: null }, NOW)).toBeNull();
    expect(parseClaudeUsage(null, NOW)).toBeNull();
    expect(parseClaudeUsage({ rate_limits_available: true, rate_limits: 'x' }, NOW)).toBeNull();
  });
});

describe('ClaudeAdapter.planUsage', () => {
  /** Un `query` falso: registra las opciones y responde la consulta de uso sin mandar ningún mensaje. */
  function fakeQuery(usage: () => Promise<unknown>) {
    const calls: Array<{ prompt: AsyncIterable<unknown>; options: Record<string, unknown> }> = [];
    const close = vi.fn();
    const query = ((input: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
      calls.push(input);
      return { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET: usage, close };
    }) as never;
    return { query, calls, close };
  }

  it('consulta sin mandar ningún mensaje, sin guardar sesión ni herramientas, con el entorno de la suscripción; y cierra', async () => {
    const fake = fakeQuery(() => Promise.resolve(respuesta));
    const usage = await new ClaudeAdapter({ deps: { query: fake.query } }).planUsage({ PATH: '/usr/bin', HOME: '/home/horno' });
    expect(usage?.limites.map((l) => l.clave)).toEqual(['sesion', 'semana', 'semana-modelo', 'otro']);
    const { options, prompt } = fake.calls[0]!;
    expect(options).toMatchObject({ persistSession: false, tools: [], env: { PATH: '/usr/bin', HOME: '/home/horno' } });
    expect(options['env']).not.toHaveProperty('ANTHROPIC_API_KEY');
    expect(fake.close).toHaveBeenCalledOnce();
    // La entrada termina sin haber mandado nada (se libera al cerrar).
    const mensajes: unknown[] = [];
    for await (const m of prompt) mensajes.push(m);
    expect(mensajes).toEqual([]);
  });

  it('si el SDK ya no tiene la consulta (es experimental): null, y cierra igual', async () => {
    const close = vi.fn();
    const query = (() => ({ close })) as never;
    expect(await new ClaudeAdapter({ deps: { query } }).planUsage({})).toBeNull();
    expect(close).toHaveBeenCalledOnce();
  });

  it('un error de la consulta se propaga (el servidor lo muestra) y el CLI se cierra', async () => {
    const fake = fakeQuery(() => Promise.reject(new Error('sin red')));
    await expect(new ClaudeAdapter({ deps: { query: fake.query } }).planUsage({})).rejects.toThrow('sin red');
    expect(fake.close).toHaveBeenCalledOnce();
  });
});
