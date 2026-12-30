import { describe, expect, it } from 'vitest';
import type { SessionView } from '@aisd/core';
import type { ProjectSummary } from '../../api/client';
import { classifySession, CONTEXTO_PESADO, isHeavySession, filterSessions, findSession, formatBytes, groupSessions, isWithin, linkableProjects, matchesSession, normalizePath, visibleOrderSessions } from './sessions-model';

const INTERNO = { id: 'd1', nombre: 'Interno', color: '#7fb5ff', orden: 0 };
const CLIENTES = { id: 'd2', nombre: 'Clientes', color: '#ffc860', orden: 1 };
const INTERNO_REF = { nombre: 'Interno', color: '#7fb5ff' };

const project = (id: string, dominio: typeof INTERNO | null, cwds: string[]): ProjectSummary =>
  ({
    id,
    nombre: id,
    dominio,
    componentes: cwds.map((cwd, i) => ({ id: `${id}-c${i}`, projectId: id, nombre: `c${i}`, tipo: 'api' as const, cwd })),
  }) as unknown as ProjectSummary;

const session = (overrides: Partial<SessionView> = {}): SessionView => ({
  agentId: 'claude',
  archivada: false,
  sessionRef: 's',
  cwd: '/x/projects/Interno',
  ultimaActividad: 1,
  vinculos: [],
  ...overrides,
});

const projects = [
  project('tienda', INTERNO, ['/x/projects/Interno/api-tienda', '/x/projects/Interno/tienda']),
  project('gateway', CLIENTES, ['/x/projects/Clientes/api-pagos']),
];

describe('normalizePath / isWithin', () => {
  it('ignora mayúsculas y barras finales', () => {
    expect(normalizePath('/X/Projects/Interno///')).toBe('/x/projects/interno');
  });

  it('isWithin compara por segmentos: "oficina2" NO está dentro de "interno"', () => {
    expect(isWithin('/x/projects/Interno/api-tienda', '/x/projects/interno')).toBe(true);
    expect(isWithin('/x/projects/interno', '/x/projects/Interno')).toBe(true);
    expect(isWithin('/x/projects/Oficina2', '/x/projects/Interno')).toBe(false);
    expect(isWithin('/x/projects', '/x/projects/Interno')).toBe(false);
  });
});

describe('classifySession', () => {
  it('una sesión de grupo se asocia al dominio cuyos componentes contiene (sin importar mayúsculas)', () => {
    expect(classifySession(session({ cwd: '/x/projects/interno' }), projects)).toEqual(INTERNO_REF); // ruta histórica en minúscula
    expect(classifySession(session({ cwd: '/x/projects/Clientes' }), projects)).toEqual({ nombre: 'Clientes', color: '#ffc860' });
  });

  it('una sesión dentro de un componente también se asocia a su dominio', () => {
    expect(classifySession(session({ cwd: '/x/projects/Interno/api-tienda' }), projects)).toEqual(INTERNO_REF);
  });

  it('el vínculo explícito gana sobre la ubicación', () => {
    const linked = session({
      cwd: '/x/projects/Interno',
      vinculos: [{ bindingId: 'b', projectId: 'gateway', proyecto: 'gateway', dominio: { nombre: 'Clientes', color: '#ffc860' } }],
    });
    expect(classifySession(linked, projects)?.nombre).toBe('Clientes');
  });

  it('con vínculos a varios dominios gana el más frecuente; el empate se resuelve por nombre', () => {
    const v = (dominio: string, n: number) => ({ bindingId: `b${dominio}${n}`, projectId: `p${n}`, proyecto: `p${n}`, dominio: { nombre: dominio, color: '#000' } });
    expect(classifySession(session({ vinculos: [v('Clientes', 1), v('Interno', 2), v('Interno', 3)] }), projects)?.nombre).toBe('Interno');
    expect(classifySession(session({ vinculos: [v('Interno', 1), v('Clientes', 2)] }), projects)?.nombre).toBe('Clientes'); // empate → orden alfabético
  });

  it('una sesión que abarca componentes de VARIOS dominios (p. ej. la raíz) no pertenece a ninguno', () => {
    // Antes ganaba "Interno" solo por tener más proyectos: una sesión general caía en un dominio cualquiera.
    expect(classifySession(session({ cwd: '/x/projects' }), projects)).toBeNull();
    expect(classifySession(session({ cwd: '/x' }), projects)).toBeNull();
  });

  it('con un vínculo explícito, una sesión de la raíz SÍ toma ese dominio', () => {
    const linked = session({ cwd: '/x/projects', vinculos: [{ bindingId: 'b', projectId: 'tienda', proyecto: 'tienda', dominio: { nombre: 'Interno', color: '#7fb5ff' } }] });
    expect(classifySession(linked, projects)?.nombre).toBe('Interno');
  });

  it('una sesión fuera de todo proyecto conocido no se clasifica', () => {
    expect(classifySession(session({ cwd: '/Volumes/wwwroot/Movil' }), projects)).toBeNull();
  });

  it('ignora proyectos sin dominio', () => {
    expect(classifySession(session({ cwd: '/z' }), [project('huerfano', null, ['/z'])])).toBeNull();
  });
});

describe('groupSessions', () => {
  it('agrupa por dominio en el orden de los proyectos y deja "sin clasificar" al final', () => {
    const groups = groupSessions(
      [
        session({ sessionRef: 'ajena', cwd: '/otro/lado' }),
        session({ sessionRef: 'caja1', cwd: '/x/projects/Clientes' }),
        session({ sessionRef: 'of1', cwd: '/x/projects/Interno' }),
        session({ sessionRef: 'of2', cwd: '/x/projects/interno' }),
      ],
      projects,
    );
    expect(groups.map((g) => g.dominio?.nombre ?? null)).toEqual(['Interno', 'Clientes', null]);
    expect(groups[0]!.sessions.map((s) => s.sessionRef)).toEqual(['of1', 'of2']);
    expect(groups[2]!.sessions.map((s) => s.sessionRef)).toEqual(['ajena']);
  });

  it('no devuelve grupos vacíos', () => {
    expect(groupSessions([], projects)).toEqual([]);
    expect(groupSessions([session({ cwd: '/x/projects/Clientes' })], projects)).toHaveLength(1);
  });
});

describe('linkableProjects', () => {
  it('excluye los proyectos a los que la sesión ya está vinculada', () => {
    const linked = session({ vinculos: [{ bindingId: 'b', projectId: 'tienda', proyecto: 'tienda', dominio: null }] });
    expect(linkableProjects(linked, projects).map((p) => p.id)).toEqual(['gateway']);
    expect(linkableProjects(session(), projects)).toHaveLength(2);
  });
});

describe('formatBytes', () => {
  it.each([
    [undefined, ''],
    [500, '500 B'],
    [2048, '2 KB'],
    [5 * 1024 * 1024, '5.0 MB'],
    [288_873_462, '275.5 MB'],
  ])('%s → "%s"', (bytes, expected) => {
    expect(formatBytes(bytes as number | undefined)).toBe(expected);
  });
});

describe('matchesSession / filterSessions', () => {
  const libre = session({ sessionRef: 'a', titulo: 'Auditoría', cwd: '/x/projects/Interno', rama: 'main' });
  const ocupada = session({ sessionRef: 'b', titulo: 'Deploy', cwd: '/x/projects/Clientes', ocupada: { detalle: 'cli' } });
  const vinc = session({ sessionRef: 'c', titulo: 'Pagos', vinculos: [{ bindingId: 'x', projectId: 'gateway', proyecto: 'gateway', dominio: { nombre: 'Clientes', color: '#ffc860' } }] });
  const archi = session({ sessionRef: 'd', titulo: 'Vieja', archivada: true });
  const all = [libre, ocupada, vinc, archi];
  const base = { texto: '', dominio: null, estado: 'todas' as const, archivadas: false, proyecto: null };

  it('matchesSession busca en título, ruta, rama y proyectos sin acentos', () => {
    expect(matchesSession(libre, 'AUDITORIA')).toBe(true);
    expect(matchesSession(libre, 'clientes')).toBe(false);
    expect(matchesSession(vinc, 'gateway')).toBe(true);
    expect(matchesSession(libre, 'main')).toBe(true);
  });

  it('oculta las archivadas salvo que se pidan', () => {
    expect(filterSessions(all, base, projects).map((s) => s.sessionRef)).toEqual(['a', 'b', 'c']);
    expect(filterSessions(all, { ...base, archivadas: true }, projects).map((s) => s.sessionRef)).toContain('d');
  });

  it('filtra por estado y por dominio', () => {
    expect(filterSessions(all, { ...base, estado: 'ocupadas' }, projects).map((s) => s.sessionRef)).toEqual(['b']);
    expect(filterSessions(all, { ...base, estado: 'libres' }, projects).map((s) => s.sessionRef)).toEqual(['a', 'c']);
    expect(filterSessions(all, { ...base, estado: 'vinculadas' }, projects).map((s) => s.sessionRef)).toEqual(['c']);
    expect(filterSessions(all, { ...base, estado: 'sin-vincular' }, projects).map((s) => s.sessionRef)).toEqual(['a', 'b']);
    expect(filterSessions(all, { ...base, dominio: 'Clientes' }, projects).map((s) => s.sessionRef)).toEqual(['b', 'c']);
  });

  it('filtra por proyecto vinculado', () => {
    expect(filterSessions(all, { ...base, proyecto: 'gateway' }, projects).map((s) => s.sessionRef)).toEqual(['c']);
  });
});

describe('visibleOrderSessions / findSession', () => {
  const a = session({ sessionRef: 'a', cwd: '/x/projects/Interno' });
  const b = session({ sessionRef: 'b', cwd: '/x/projects/Clientes' });
  const groups = groupSessions([a, b], projects);

  it('visibleOrderSessions salta los dominios plegados', () => {
    expect(visibleOrderSessions(groups, new Set()).map((s) => s.sessionRef)).toEqual(['a', 'b']);
    expect(visibleOrderSessions(groups, new Set(['Interno'])).map((s) => s.sessionRef)).toEqual(['b']);
  });

  it('findSession devuelve la sesión por su ref', () => {
    expect(findSession([a, b], 'b')?.sessionRef).toBe('b');
    expect(findSession([a, b], 'z')).toBeNull();
    expect(findSession([a, b], null)).toBeNull();
  });
});

describe('isHeavySession', () => {
  it('pesada solo si el contexto medido supera el umbral', () => {
    expect(isHeavySession({})).toBe(false);
    expect(isHeavySession({ contextoTokens: CONTEXTO_PESADO })).toBe(false);
    expect(isHeavySession({ contextoTokens: CONTEXTO_PESADO + 1 })).toBe(true);
  });
});
