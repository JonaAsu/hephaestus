import { describe, expect, it } from 'vitest';
import type { ProjectComponent } from './entities';
import { cleanVerificationCommand, loopTarget, tailOutput, verificationCommands, verificationFeedback, verificationStep } from './verification';

const component = (id: string, verificacion: string | null): ProjectComponent => ({ id, projectId: 'p', nombre: `comp-${id}`, tipo: 'api', cwd: `/repo/${id}`, url: null, verificacion });

describe('pasos de verificación', () => {
  it('el paso guardado no lleva agente, plantilla ni modelo reales', () => {
    expect(verificationStep()).toEqual({ tipo: 'verificacion', agentId: 'verificacion', rol: 'verificacion', modelo: '-' });
  });

  it('limpia el comando: vacío es «sin verificación» y rechaza varias líneas o demasiado largo', () => {
    expect(cleanVerificationCommand('  pnpm test  ')).toBe('pnpm test');
    expect(cleanVerificationCommand('   ')).toBeNull();
    expect(cleanVerificationCommand(null)).toBeNull();
    expect(() => cleanVerificationCommand('pnpm test\nrm -rf x')).toThrow(/una sola línea/);
    expect(() => cleanVerificationCommand('x'.repeat(501))).toThrow(/500/);
  });

  it('ejecuta el comando de los componentes que la tarea toca y lo tienen configurado', () => {
    const components = [component('a', 'pnpm test'), component('b', null), component('c', 'composer test')];
    expect(verificationCommands([], components).map((c) => c.componente)).toEqual(['comp-a', 'comp-c']);
    expect(verificationCommands(['c'], components)).toEqual([{ componente: 'comp-c', cwd: '/repo/c', comando: 'composer test' }]);
    expect(verificationCommands(['b'], components)).toEqual([]);
  });

  it('devuelve el trabajo al paso de agente más cercano antes de la verificación', () => {
    const steps = [
      { orden: 1, tipo: 'agente' as const },
      { orden: 2, tipo: 'agente' as const },
      { orden: 3, tipo: 'verificacion' as const },
      { orden: 4, tipo: 'verificacion' as const },
      { orden: 5, tipo: 'agente' as const },
    ];
    expect(loopTarget(steps, { orden: 3 })?.orden).toBe(2);
    expect(loopTarget(steps, { orden: 4 })?.orden).toBe(2);
    expect(loopTarget([{ orden: 1, tipo: 'verificacion' as const }], { orden: 1 })).toBeNull();
  });

  it('recorta la salida por el final, que es donde está el error', () => {
    const salida = Array.from({ length: 300 }, (_, i) => `linea ${i + 1}`).join('\n');
    const tail = tailOutput(salida, 10);
    expect(tail.recortado).toBe(true);
    expect(tail.texto.split('\n')).toHaveLength(10);
    expect(tail.texto.endsWith('linea 300')).toBe(true);
    expect(tailOutput('corta\n').recortado).toBe(false);
    expect(tailOutput('x'.repeat(50), 10, 20).texto).toHaveLength(20);
  });

  it('la corrección dice qué comando falló, con qué código y su salida', () => {
    const texto = verificationFeedback({ componente: 'horno', comando: 'pnpm test', exitCode: 1, salida: 'FAIL src/a.test.ts\n' });
    expect(texto).toContain('«horno»');
    expect(texto).toContain('código de salida 1');
    expect(texto).toContain('`pnpm test`');
    expect(texto).toContain('FAIL src/a.test.ts');
    expect(verificationFeedback({ componente: 'horno', comando: 'x', exitCode: null, salida: '' })).toContain('no escribió nada');
  });
});
