import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_TEMPLATES, SUGGESTIONS_INSTRUCTION, type ProjectComponent } from '@aisd/core';
import { affectedComponents, buildPrompt, CAMBIOS_HEADING, componentAccess, CRITERIOS_HEADING, DIRECT_ROLE, PEDIDO_HEADING } from './prompt';

const horno: ProjectComponent = { id: 'c1', projectId: 'p', nombre: 'horno', tipo: 'api', cwd: '/tmp/horno', url: null, verificacion: null } as ProjectComponent;
const task = (over: Partial<{ titulo: string; descripcion: string; promptMejorado: string | null }> = {}) => ({
  titulo: 'Pan',
  descripcion: '¿Cuánto tarda el horno?',
  promptMejorado: null,
  componentIds: [],
  ...over,
});
const build = (rol: string, over: Parameters<typeof task>[0] = {}, extra: { handoff?: string; contexto?: string; template?: string | null } = {}) =>
  buildPrompt({ task: task(over), step: { rol }, template: extra.template ?? null, projectComponents: [horno], ...(extra.handoff === undefined ? {} : { handoff: extra.handoff }), ...(extra.contexto === undefined ? {} : { contexto: extra.contexto }) });

describe('componentAccess: carpetas además del cwd', () => {
  const comp = (id: string, cwd: string) => ({ ...horno, id, nombre: id, cwd });
  const api = comp('api', '/p/api');
  const front = comp('front', '/p/front');
  const docs = comp('docs', '/p/docs');
  const todos = [api, front, docs];
  const access = (componentIds: string[], cwd: string, components = todos, exists: (path: string) => boolean = () => true) => componentAccess({ componentIds }, components, cwd, exists);
  const ids = (list: readonly { id: string }[]) => list.map((c) => c.id);

  it('la tarea declara componentes: esos son de trabajo y el resto, de solo lectura', () => {
    const { trabajo, lectura } = access(['api', 'front'], '/p/api');
    expect(ids(trabajo)).toEqual(['front']);
    expect(ids(lectura)).toEqual(['docs']);
  });

  it('sin declarar ninguno, todos son de trabajo: no se le prohíbe nada que hoy pueda hacer', () => {
    const { trabajo, lectura } = access([], '/p/api');
    expect(ids(trabajo)).toEqual(['front', 'docs']);
    expect(lectura).toEqual([]);
  });

  it('un componente que se solapa con una carpeta de trabajo no queda de solo lectura (prohibiría escribir donde debe)', () => {
    const padre = comp('padre', '/p');
    const hijo = comp('hijo', '/p/api/sub');
    const { lectura } = access(['api'], '/p/api', [api, padre, hijo, front]);
    expect(ids(lectura)).toEqual(['front']);
  });

  it('una carpeta parecida por prefijo no se confunde con estar adentro', () => {
    expect(ids(access(['api'], '/p/api', [api, comp('api2', '/p/api2')]).lectura)).toEqual(['api2']);
  });

  it('omite las carpetas que no existen y las repetidas', () => {
    const repetido = comp('front2', '/p/front');
    const { trabajo, lectura } = access(['api'], '/p/api', [api, front, repetido, docs], (path) => path !== '/p/docs');
    expect(trabajo).toEqual([]);
    expect(ids(lectura)).toEqual(['front']);
  });
});

describe('buildPrompt: otros componentes de solo lectura', () => {
  it('los nombra al final con su carpeta; sin ninguno no agrega nada', () => {
    const base = { task: task(), step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno] };
    expect(buildPrompt({ ...base, lectura: [] })).toBe('¿Cuánto tarda el horno?');
    const text = buildPrompt({ ...base, mapa: 'M', lectura: [{ ...horno, nombre: 'molino', cwd: '/tmp/molino' }] });
    expect(text).toMatch(/## Mapa del código\n\nM\n\n## Otros componentes del proyecto \(solo lectura\)\n\n.*no los modifiques:\n- molino \(api\): \/tmp\/molino$/);
  });
});

describe('buildPrompt: pasos siguientes', () => {
  it('se piden aparte del pedido, al final de todo, y solo si la tarea lo marca', () => {
    const base = { task: task(), step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno] };
    expect(buildPrompt(base)).toBe('¿Cuánto tarda el horno?');
    expect(buildPrompt({ ...base, sugerencias: false })).toBe('¿Cuánto tarda el horno?');
    const text = buildPrompt({ ...base, mapa: 'M', sugerencias: true });
    expect(text.startsWith('¿Cuánto tarda el horno?\n\n## Mapa del código')).toBe(true);
    expect(text.endsWith(SUGGESTIONS_INSTRUCTION)).toBe(true);
  });
});

describe('buildPrompt: mapa del código', () => {
  const withMapa = (mapa: string | null | undefined) => buildPrompt({ task: task(), step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno], ...(mapa === undefined ? {} : { mapa }) });

  it('va al final, después del pedido, y sin mapa (o en blanco) no agrega nada', () => {
    const text = withMapa('# Mapa de horno\n- src/: 3 archivos');
    expect(text).toMatch(/^¿Cuánto tarda el horno\?\n\n## Mapa del código\n\n# Mapa de horno\n- src\/: 3 archivos$/);
    expect(withMapa(undefined)).toBe('¿Cuánto tarda el horno?');
    expect(withMapa(null)).toBe('¿Cuánto tarda el horno?');
    expect(withMapa('  \n ')).toBe('¿Cuánto tarda el horno?');
  });

  it('queda después de la memoria de sesiones', () => {
    const text = buildPrompt({ task: task(), step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno], memoria: 'se decidió X', mapa: 'M' });
    expect(text.indexOf('## Memoria de sesiones anteriores')).toBeLessThan(text.indexOf('## Mapa del código'));
  });
});

describe('buildPrompt: sin plantilla, desde otro directorio', () => {
  const vitrina = { ...horno, id: 'c2', nombre: 'vitrina', tipo: 'front', cwd: '/tmp/vitrina' } as ProjectComponent;
  const directo = (componentIds: string[], cwd: string | undefined) =>
    buildPrompt({ task: { ...task(), componentIds }, step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno, vitrina], ...(cwd === undefined ? {} : { cwd }), handoff: '## Resultado del paso 1' });

  it('si la sesión arranca fuera del componente de la tarea, el prompt dice cuál es y dónde está', () => {
    // Caso real: la sesión vinculada vive en la API y la tarea es del front.
    const text = directo(['c2'], '/tmp/horno');
    expect(text).toBe('¿Cuánto tarda el horno?\n\n## Componentes\n\nEstás trabajando desde /tmp/horno. La tarea es sobre:\n- vitrina (front): /tmp/vitrina\n\n## Resultado del paso 1');
  });

  it('con varios componentes los lista todos, también el del directorio actual', () => {
    expect(directo(['c1', 'c2'], '/tmp/horno')).toContain('La tarea es sobre:\n- horno (api): /tmp/horno\n- vitrina (front): /tmp/vitrina');
  });

  it('en el directorio del único componente, o sin conocer el directorio (vista previa), el pedido va tal cual', () => {
    expect(directo(['c2'], '/tmp/vitrina')).toBe('¿Cuánto tarda el horno?\n\n## Resultado del paso 1');
    expect(directo(['c2'], undefined)).toBe('¿Cuánto tarda el horno?\n\n## Resultado del paso 1');
  });
});

describe('affectedComponents', () => {
  const otro = { ...horno, id: 'c2', nombre: 'otro' };
  it('los declarados por la tarea o, si no declara ninguno, todos', () => {
    expect(affectedComponents({ componentIds: ['c2'] }, [horno, otro]).map((c) => c.nombre)).toEqual(['otro']);
    expect(affectedComponents({ componentIds: [] }, [horno, otro]).map((c) => c.nombre)).toEqual(['horno', 'otro']);
    expect(affectedComponents({ componentIds: ['no-existe'] }, [horno, otro])).toHaveLength(2);
  });
});

describe('buildPrompt', () => {
  it('ningún rol inicial pierde el pedido, aunque su plantilla no use {{descripcion}}', () => {
    for (const rol of Object.keys(DEFAULT_ROLE_TEMPLATES)) expect(build(rol), rol).toContain('¿Cuánto tarda el horno?');
    const revisar = build('revisar');
    expect(revisar).toContain(`${PEDIDO_HEADING}\n\n¿Cuánto tarda el horno?`);
    expect(revisar.indexOf('Buscá bugs')).toBeLessThan(revisar.indexOf(PEDIDO_HEADING)); // al final, después del marco del rol
  });

  it('una plantilla que sí usa {{descripcion}} no lo duplica', () => {
    const text = build('implementar');
    expect(text.split('¿Cuánto tarda el horno?')).toHaveLength(2);
    expect(text).not.toContain(PEDIDO_HEADING);
    expect(text).toContain('- horno (api): /tmp/horno');
  });

  it('un paso de cambios pedidos en una revisión: el comentario es el pedido y la tarea original va como contexto', () => {
    const handoff = '## Resultado del paso 1 de 2 (implementar, fake)\nlisto';
    const text = buildPrompt({
      task: task({ promptMejorado: 'Objetivo: medir el horno.' }),
      step: { rol: DIRECT_ROLE, instrucciones: '  Usá grados Celsius.  ' },
      template: null,
      projectComponents: [horno],
      handoff,
    });
    expect(text.startsWith(`${CAMBIOS_HEADING} de «Pan»`)).toBe(true);
    expect(text.indexOf('Usá grados Celsius.')).toBeLessThan(text.indexOf('## La tarea original (contexto)'));
    expect(text).toContain('## La tarea original (contexto)\n\nObjetivo: medir el horno.');
    expect(text).toContain('- horno (api): /tmp/horno');
    expect(text.split(handoff)).toHaveLength(2); // lo del paso anterior llega una vez
    // Sin instrucciones (o en blanco) es un paso normal.
    expect(buildPrompt({ task: task(), step: { rol: DIRECT_ROLE, instrucciones: '  ' }, template: null, projectComponents: [horno] })).toBe('¿Cuánto tarda el horno?');
  });

  it('sin plantilla: el pedido tal cual, sin título ni marco de rol', () => {
    expect(build(DIRECT_ROLE)).toBe('¿Cuánto tarda el horno?');
    expect(build(DIRECT_ROLE, { descripcion: '' })).toBe('Pan'); // sin descripción, al menos el título
  });

  it('el prompt mejorado reemplaza a la descripción con y sin plantilla (se complementan, no se pisan)', () => {
    const mejorado = { promptMejorado: 'Objetivo: medir el horno.' };
    expect(build(DIRECT_ROLE, mejorado)).toBe('Objetivo: medir el horno.');
    expect(build('revisar', mejorado)).toContain(`${PEDIDO_HEADING}\n\nObjetivo: medir el horno.`);
    expect(build('implementar', mejorado)).toContain('Objetivo: medir el horno.');
    for (const rol of [DIRECT_ROLE, 'revisar', 'implementar']) expect(build(rol, mejorado)).not.toContain('¿Cuánto tarda');
  });

  it('el resultado del paso anterior y el contexto llegan también sin plantilla, una sola vez', () => {
    const handoff = '## Resultado del paso 1 de 2 (implementar, fake)\nlisto';
    const direct = build(DIRECT_ROLE, {}, { handoff, contexto: '# Despensa' });
    expect(direct).toBe(`¿Cuánto tarda el horno?\n\n${handoff}\n\n## Contexto del proyecto (nota de tus notas)\n\n# Despensa`);
    expect(build('revisar', {}, { handoff }).split(handoff)).toHaveLength(2); // revisar ya lo usa: no se repite
    expect(build('implementar', {}, { handoff }).split(handoff)).toHaveLength(2); // implementar no lo usa: se agrega
  });

  it('una plantilla propia del usuario también recibe el pedido si se olvida de {{descripcion}}', () => {
    expect(build('seguridad', {}, { template: 'Auditá {{titulo}}.' })).toBe(`Auditá Pan.\n\n${PEDIDO_HEADING}\n\n¿Cuánto tarda el horno?`);
  });

  it('sin paso anterior, la línea de {{handoff}} no deja un hueco; el pedido no se toca', () => {
    expect(build('revisar')).not.toMatch(/\n{3,}/);
    expect(build('revisar')).toMatch(/^Revisá el trabajo del paso anterior para la tarea: Pan\n\nBuscá bugs/);
    expect(build(DIRECT_ROLE, { descripcion: 'uno\n\n\n\ndos' })).toBe('uno\n\n\n\ndos');
  });
});

describe('criterios de aceptación', () => {
  const task = { titulo: 'Amasar', descripcion: 'Hacé la masa.', promptMejorado: null, componentIds: [], criterios: '- La masa leva.\n- No se pega.' };

  it('viajan en todo paso de agente, después del pedido: sin plantilla, con plantilla y al revisar', () => {
    const directo = buildPrompt({ task, step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno] });
    expect(directo).toContain(`${CRITERIOS_HEADING}\n\nLa tarea está terminada solo si se cumple todo esto.`);
    expect(directo.indexOf('Hacé la masa.')).toBeLessThan(directo.indexOf('- La masa leva.'));
    expect(buildPrompt({ task, step: { rol: 'implementar' }, template: 'Tarea: {{titulo}}\n\n{{descripcion}}', projectComponents: [horno] })).toContain('- No se pega.');
    const revision = buildPrompt({ task, step: { rol: 'revisar' }, template: 'Revisá {{titulo}}\n\n{{handoff}}', projectComponents: [horno], handoff: '## Resultado', veredicto: true });
    expect(revision).toContain('- La masa leva.');
    // El veredicto sigue siendo lo último: es lo que lee el pipeline.
    expect(revision.indexOf(CRITERIOS_HEADING)).toBeLessThan(revision.indexOf('## Veredicto'));
  });

  it('también en una corrección y en los cambios pedidos; sin criterios no aparece el encabezado', () => {
    expect(buildPrompt({ task, step: { rol: DIRECT_ROLE, correccion: 'FAIL' }, template: null, projectComponents: [horno] })).toContain('- La masa leva.');
    expect(buildPrompt({ task, step: { rol: DIRECT_ROLE, instrucciones: 'Más sal.' }, template: null, projectComponents: [horno] })).toContain('- La masa leva.');
    expect(buildPrompt({ task: { ...task, criterios: '  ' }, step: { rol: DIRECT_ROLE }, template: null, projectComponents: [horno] })).not.toContain(CRITERIOS_HEADING);
  });
});
