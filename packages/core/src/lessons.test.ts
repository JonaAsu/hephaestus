import { describe, expect, it } from 'vitest';
import { cleanLesson, lessonsBlock, LESSONS_HEADING, type ProjectLesson } from './lessons';

const lesson = (texto: string, createdAt: number): ProjectLesson => ({ id: `l${createdAt}`, texto, origen: 'manual', taskId: null, createdAt });

describe('lecciones del proyecto', () => {
  it('limpia el texto a una línea; vacío o demasiado largo se rechaza', () => {
    expect(cleanLesson('  Los botones dicen\n«Guardar»,   no OK.  ')).toBe('Los botones dicen «Guardar», no OK.');
    expect(() => cleanLesson(' \n ')).toThrow(/Escribí la lección/);
    expect(() => cleanLesson('x'.repeat(601))).toThrow(/600/);
  });

  it('arma el bloque del prompt con las más nuevas primero; sin lecciones no hay bloque', () => {
    const block = lessonsBlock([lesson('vieja', 1), lesson('nueva', 3), lesson('media', 2)])!;
    expect(block.startsWith(LESSONS_HEADING)).toBe(true);
    expect(block.split('\n').slice(-3)).toEqual(['- nueva', '- media', '- vieja']);
    expect(lessonsBlock([])).toBeNull();
  });

  it('acota el bloque: lo que no entra queda afuera, empezando por lo más viejo', () => {
    const muchas = Array.from({ length: 20 }, (_, i) => lesson(`${i} ${'x'.repeat(590)}`, i));
    const block = lessonsBlock(muchas)!;
    expect(block.length).toBeLessThan(4_300);
    expect(block).toContain('- 19 ');
    expect(block).not.toContain('- 0 ');
  });
});
