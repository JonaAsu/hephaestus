import { describe, expect, it } from 'vitest';
import type { CatalogDomain, CatalogProject } from '@aisd/core';
import { filterCatalog, findProject, projectWarnings, resolveTab, visibleOrder, usageTotals } from './projects-model';
import { parseTools } from './ProjectPanels';

const project = (id: string, nombre: string, extra: Partial<CatalogProject> = {}): CatalogProject => ({
  id,
  nombre,
  descripcion: null,
  tareas: 0,
  tareasActivas: 0,
  vinculos: 0,
  componentes: [{ id: `c-${id}`, nombre: `api-${nombre}`, tipo: 'api', cwd: `/x/${nombre}`, cwdExiste: true, url: null, verificacion: null }],
  ...extra,
});
const dominios: CatalogDomain[] = [
  { id: 'd1', nombre: 'Cocina', color: '#f00', orden: 0, proyectos: [project('p1', 'horno'), project('p2', 'despensa', { descripcion: 'Alacena de arriba' })] },
  { id: 'd2', nombre: 'Taller', color: '#0f0', orden: 1, proyectos: [project('p3', 'banco')] },
  { id: 'd3', nombre: 'Vacío', color: '#00f', orden: 2, proyectos: [] },
];
const none = new Map<string, { ultimaAt: number }>();

describe('projects-model', () => {
  it('filterCatalog: busca sin acentos en nombre, descripción, componentes y dominio; oculta dominios sin coincidencias solo al buscar', () => {
    expect(filterCatalog(dominios, { texto: '', dominioId: null }, none).map((d) => d.id)).toEqual(['d1', 'd2', 'd3']);
    expect(filterCatalog(dominios, { texto: 'ALACENA', dominioId: null }, none).flatMap((d) => d.proyectos.map((p) => p.id))).toEqual(['p2']);
    expect(filterCatalog(dominios, { texto: 'taller', dominioId: null }, none).flatMap((d) => d.proyectos.map((p) => p.id))).toEqual(['p3']);
    expect(filterCatalog(dominios, { texto: 'api-banco', dominioId: null }, none).map((d) => d.id)).toEqual(['d2']);
    expect(filterCatalog(dominios, { texto: '', dominioId: 'd2' }, none).map((d) => d.id)).toEqual(['d2']);
  });

  it('filterCatalog ordena dentro de cada dominio por la ejecución más reciente', () => {
    const activity = new Map([['p2', { ultimaAt: 10 }]]);
    expect(filterCatalog(dominios, { texto: '', dominioId: null }, activity)[0]!.proyectos.map((p) => p.id)).toEqual(['p2', 'p1']);
  });

  it('visibleOrder salta los dominios plegados; findProject devuelve proyecto y dominio', () => {
    expect(visibleOrder(dominios, new Set(['d1'])).map((p) => p.id)).toEqual(['p3']);
    expect(findProject(dominios, 'p3')?.domain.id).toBe('d2');
    expect(findProject(dominios, 'nada')).toBeNull();
    expect(findProject(dominios, null)).toBeNull();
  });

  it('projectWarnings: sin componentes, o alguna carpeta que no existe', () => {
    expect(projectWarnings({ componentes: [] })).toEqual(['sinComponentes']);
    expect(projectWarnings(project('p', 'x', { componentes: [{ id: 'c', nombre: 'c', tipo: 'api', cwd: '/no', cwdExiste: false, url: null, verificacion: null }] }))).toEqual(['cwdInexistente']);
    expect(projectWarnings(project('p', 'x'))).toEqual([]);
  });

  it('resolveTab: lo desconocido cae en Resumen', () => {
    // Las pestañas que se unificaron: un enlace viejo sigue llevando a su contenido.
    expect(resolveTab('historial')).toBe('tareas');
    expect(resolveTab('politicas')).toBe('sesiones');
    expect(resolveTab('consumo')).toBe('resumen');
    expect(resolveTab('tareas')).toBe('tareas');
    expect(resolveTab('nada')).toBe('resumen');
    expect(resolveTab(null)).toBe('resumen');
  });

  it('parseTools separa por comas, limpia espacios y saca vacíos y repetidos', () => {
    expect(parseTools(' Read, Edit,, Bash(npm test:*) , Read ')).toEqual(['Read', 'Edit', 'Bash(npm test:*)']);
    expect(parseTools('  ,  ')).toEqual([]);
  });
});

describe('usageTotals', () => {
  const agente = (over: object) => ({ agentId: 'a', duracionMs: 0, runs: 1, ok: 1, costoUsd: null, equivalenteUsd: null, tokensIn: 10, tokensCache: 1, tokensOut: 2, ...over });

  it('suma por agente; un costo que nadie informó queda null y uno informado en 0 cuenta', () => {
    expect(usageTotals({ porAgente: [agente({ equivalenteUsd: 0.25 }), agente({ costoUsd: 0 })] })).toEqual({ runs: 2, ok: 2, costoUsd: 0, equivalenteUsd: 0.25, tokensIn: 20, tokensCache: 2, tokensOut: 4 });
    expect(usageTotals({ porAgente: [agente({})] })).toMatchObject({ costoUsd: null, equivalenteUsd: null });
    expect(usageTotals({ porAgente: [] })).toEqual({ runs: 0, ok: 0, costoUsd: null, equivalenteUsd: null, tokensIn: 0, tokensCache: 0, tokensOut: 0 });
  });
});
