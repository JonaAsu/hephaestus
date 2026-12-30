import { describe, expect, it } from 'vitest';
import type { ComponentConnection, ConnectionsView } from '@aisd/core';
import type { ProjectSummary } from '../../api/client';
import { filterAndGroup, NO_CONNECTION_FILTER, projectRows } from './connections-model';

const conexion = (projectId: string, proyecto: string, over: Partial<ComponentConnection> = {}): ComponentConnection => ({
  componentId: `c-${projectId}`,
  componente: `api-${proyecto}`,
  cwd: '/x',
  projectId,
  proyecto,
  guardada: { host: 'db-pruebas', base: `${proyecto}Base`, appEnv: 'local', manual: false, actualizadaAt: 1 },
  detectada: null,
  difiere: false,
  entorno: 'testing',
  entornoOrigen: 'tabla',
  mcp: 'mcp-pruebas',
  avisos: [],
  ...over,
});
const sinBase = { guardada: null, detectada: null, entorno: null, entornoOrigen: null, mcp: null };
const proyecto = (id: string, dominio: string | null, orden = 0) => ({ id, dominio: dominio === null ? null : { id: dominio, nombre: dominio, color: '#fff', orden } }) as unknown as ProjectSummary;
const view = (conexiones: ComponentConnection[], over: Partial<ConnectionsView> = {}): ConnectionsView => ({ hosts: [], conexiones, sinClasificar: [], adicionales: [], servidoresCompletos: [], ...over });

const nombres = (grupos: ReturnType<typeof filterAndGroup>) => grupos.map((g) => [g.dominio?.nombre ?? null, g.proyectos.map((p) => p.nombre)]);

describe('filterAndGroup', () => {
  const projects = [proyecto('molino', 'Molino', 1), proyecto('horno', 'Horno', 0), proyecto('suelto', null)];
  const rows = projectRows(view([conexion('molino', 'Molino', { entorno: 'desarrollo' }), conexion('horno', 'Horno', { guardada: null, detectada: { host: 'db-otra', base: 'Pan', appEnv: null, driver: null }, mcp: null, avisos: ['ojo'] }), conexion('suelto', 'Suelto')]));

  it('agrupa por dominio en su orden, con los sin dominio al final', () => {
    expect(nombres(filterAndGroup(rows, NO_CONNECTION_FILTER, projects))).toEqual([['Horno', ['Horno']], ['Molino', ['Molino']], [null, ['Suelto']]]);
  });

  it('filtra por dominio, entorno y estado', () => {
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, dominio: 'Molino' }, projects))).toEqual([['Molino', ['Molino']]]);
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, entorno: 'desarrollo' }, projects))).toEqual([['Molino', ['Molino']]]);
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, estado: 'sin-mcp' }, projects))).toEqual([['Horno', ['Horno']]]);
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, estado: 'con-mcp' }, projects))).toEqual([['Molino', ['Molino']], [null, ['Suelto']]]);
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, estado: 'con-avisos' }, projects))).toEqual([['Horno', ['Horno']]]);
  });

  it('el texto mira proyecto, base, host y componente', () => {
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, texto: 'pan' }, projects))).toEqual([['Horno', ['Horno']]]);
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, texto: 'db-otra' }, projects))).toEqual([['Horno', ['Horno']]]);
    expect(nombres(filterAndGroup(rows, { ...NO_CONNECTION_FILTER, texto: 'api-molino' }, projects))).toEqual([['Molino', ['Molino']]]);
  });

  it('un proyecto sin base aparece si se pide o si suma algo a mano', () => {
    const vacio = view([conexion('horno', 'Horno', sinBase)]);
    expect(filterAndGroup(projectRows(vacio), NO_CONNECTION_FILTER, projects)).toEqual([]);
    expect(nombres(filterAndGroup(projectRows(vacio), { ...NO_CONNECTION_FILTER, sinBase: true }, projects))).toEqual([['Horno', ['Horno']]]);
    const completo = view([conexion('horno', 'Horno', sinBase)], { servidoresCompletos: [{ projectId: 'horno', host: 'db', mcp: 'x' }] });
    expect(nombres(filterAndGroup(projectRows(completo), NO_CONNECTION_FILTER, projects))).toEqual([['Horno', ['Horno']]]);
    expect(projectRows(completo)[0]!.tieneMcp).toBe(true);
  });
});
