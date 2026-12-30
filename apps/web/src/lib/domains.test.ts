import { describe, expect, it } from 'vitest';
import type { ProjectSummary } from '../api/client';
import { domainsOf } from './domains';

const p = (nombre: string, dominio: ProjectSummary['dominio']) => ({ nombre, dominio }) as unknown as ProjectSummary;
const dom = (nombre: string, orden: number) => ({ id: nombre, nombre, color: '#000000', orden });

describe('domainsOf', () => {
  it('ordena por el orden definido del dominio, NO por el orden alfabético de los proyectos', () => {
    // El primer proyecto alfabético (agenda) es de Clientes, pero Interno se definió primero.
    const projects = [p('agenda', dom('Clientes', 1)), p('tienda', dom('Interno', 0)), p('blog', dom('Personal', 2)), p('punto', dom('Clientes', 1))];
    expect(domainsOf(projects).map((d) => d.nombre)).toEqual(['Interno', 'Clientes', 'Personal']);
  });

  it('deduplica, ignora proyectos sin dominio y desempata por nombre', () => {
    const projects = [p('a', dom('Zeta', 0)), p('b', dom('Alfa', 0)), p('c', null), p('d', dom('Alfa', 0))];
    expect(domainsOf(projects).map((d) => d.nombre)).toEqual(['Alfa', 'Zeta']);
    expect(domainsOf([])).toEqual([]);
  });
});
