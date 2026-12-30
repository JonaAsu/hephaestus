import { describe, expect, it } from 'vitest';
import { buildAgentEnv } from './agent-env';
import { REDACTED, redactDeep, redactSecrets } from './redact';

describe('buildAgentEnv', () => {
  const dirty = {
    PATH: '/usr/bin',
    HOME: '/Users/x',
    USER: 'x',
    ANTHROPIC_API_KEY: 'sk-ant-should-never-leak-123456789',
    OPENAI_API_KEY: 'sk-openai-should-never-leak-123456789',
    DEEPSEEK_API_KEY: 'ds-key-12345678',
    AWS_SECRET_ACCESS_KEY: 'aws-secret',
    NODE_OPTIONS: '--inspect',
  };

  it('NO hereda variables fuera de la lista blanca (la API key de Anthropic jamás llega a Claude en modo suscripción)', () => {
    const env = buildAgentEnv(dirty);
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/Users/x', USER: 'x' });
    expect(env).not.toHaveProperty('ANTHROPIC_API_KEY');
  });

  it('pasa solo las variables declaradas como passthrough', () => {
    const env = buildAgentEnv(dirty, { passthrough: ['DEEPSEEK_API_KEY'] });
    expect(env['DEEPSEEK_API_KEY']).toBe('ds-key-12345678');
    expect(env).not.toHaveProperty('OPENAI_API_KEY');
  });

  it('ignora passthrough ausentes o vacíos y respeta set con prioridad', () => {
    const env = buildAgentEnv({ ...dirty, EMPTY: '' }, { passthrough: ['EMPTY', 'NO_EXISTE'], set: { PATH: '/custom', EXTRA: '1' } });
    expect(env).not.toHaveProperty('EMPTY');
    expect(env).not.toHaveProperty('NO_EXISTE');
    expect(env['PATH']).toBe('/custom');
    expect(env['EXTRA']).toBe('1');
  });
});

describe('redactSecrets', () => {
  it.each([
    ['clave Anthropic', 'key=sk-ant-api03-abcdefghijklmnopqrstuv'],
    ['clave estilo OpenAI/DeepSeek', 'sk-abcdefghijklmnopqrstuvwxyz123456'],
    ['token de GitHub', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
    ['AWS access key', 'AKIAIOSFODNN7EXAMPLE'],
    ['Bearer', 'Authorization: Bearer abcdefghijklmnop1234567890'],
    ['JWT', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop'],
  ])('redacta %s', (_name, input) => {
    expect(redactSecrets(`antes ${input} después`)).toContain(REDACTED);
    expect(redactSecrets(`antes ${input} después`)).not.toMatch(/abcdefghij|IOSFODNN7|eyJhbGci/);
  });

  it('redacta valores conocidos exactos (variables de entorno declaradas)', () => {
    expect(redactSecrets('mi clave es hunter2-secreta', ['hunter2-secreta'])).toBe(`mi clave es ${REDACTED}`);
  });

  it('no redacta valores conocidos demasiado cortos (evita falsos positivos masivos)', () => {
    expect(redactSecrets('el puerto es 8040 y true', ['8040', 'true'])).toBe('el puerto es 8040 y true');
  });

  it('escapa metacaracteres de regex en valores conocidos', () => {
    expect(redactSecrets('pw=a.b*c+d(e)', ['a.b*c+d(e)'])).toBe(`pw=${REDACTED}`);
  });

  it('deja intacto el texto normal', () => {
    const text = 'Implementé la función y corrí los tests: 14 passed';
    expect(redactSecrets(text)).toBe(text);
  });
});

describe('redactDeep', () => {
  it('redacta strings anidados sin mutar el original', () => {
    const original = { a: 'Bearer abcdefghijklmnop1234567890', b: [{ c: 'ok' }, 'sk-abcdefghijklmnopqrstuvwxyz1'], n: 5, z: null };
    const result = redactDeep(original);
    expect(result.a).toBe(REDACTED);
    expect(result.b[1]).toBe(REDACTED);
    expect(result.b[0]).toEqual({ c: 'ok' });
    expect(result.n).toBe(5);
    expect(result.z).toBeNull();
    expect(original.a).toContain('Bearer'); // sin mutar
  });
});
