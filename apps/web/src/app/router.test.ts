import { describe, expect, it } from 'vitest';
import { buildHash, parseHash } from './router';

describe('parseHash', () => {
  it.each([
    ['#/tablero', 'tablero'],
    ['#/sesiones', 'sesiones'],
    ['#/ejecuciones', 'ejecuciones'],
    ['#/proyectos', 'proyectos'],
    ['#/agentes', 'agentes'],
    ['#/informes', 'informes'],
    ['#/archivo', 'archivo'],
    ['#/configuracion', 'configuracion'],
  ])('reconoce %s', (hash, route) => {
    expect(parseHash(hash).route).toBe(route);
  });

  it.each(['', '#', '#/', '#/nada', '#/../etc/passwd', '#/TABLERO'])('lo desconocido ("%s") cae en el tablero', (hash) => {
    expect(parseHash(hash).route).toBe('tablero');
  });

  it('Base de datos ahora es una sección de Configuración (los enlaces viejos siguen andando)', () => {
    const { route, params } = parseHash('#/basedatos');
    expect(route).toBe('configuracion');
    expect(params.get('seccion')).toBe('basedatos');
  });

  it('lee los parámetros', () => {
    const { route, params } = parseHash('#/ejecuciones?run=abc-123&x=1');
    expect(route).toBe('ejecuciones');
    expect(params.get('run')).toBe('abc-123');
    expect(params.get('x')).toBe('1');
  });
});

describe('buildHash', () => {
  it('arma el hash con y sin parámetros, escapando los valores', () => {
    expect(buildHash('tablero')).toBe('#/tablero');
    expect(buildHash('ejecuciones', { run: 'a b&c' })).toBe('#/ejecuciones?run=a+b%26c');
  });

  it('es inverso de parseHash', () => {
    const { route, params } = parseHash(buildHash('ejecuciones', { run: 'a b&c' }));
    expect(route).toBe('ejecuciones');
    expect(params.get('run')).toBe('a b&c');
  });
});
