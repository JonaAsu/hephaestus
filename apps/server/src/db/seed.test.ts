import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROLE_TEMPLATES, DEFAULT_TEMPLATES, parseSeedsConfig, type Repos } from '@aisd/core';
import { applySeeds, SAVED_PROMPTS_SEEDED_KEY, seedTemplates, TEMPLATES_SEEDED_KEY } from './seed';
import { openMemoryDatabase } from './test-helpers';

const seeds = parseSeedsConfig({
  dominios: [
    {
      nombre: 'Trabajo',
      color: '#7fb5ff',
      proyectos: [
        {
          nombre: 'mi-api',
          descripcion: 'API principal',
          componentes: [
            { nombre: 'api', tipo: 'api', cwd: '/tmp/mi-api' },
            { nombre: 'web', tipo: 'front', cwd: '/tmp/mi-web' },
          ],
        },
      ],
    },
    { nombre: 'Personal', color: '#c9a6ff' },
  ],
});

describe('applySeeds', () => {
  let opened: ReturnType<typeof openMemoryDatabase>;
  let repos: Repos;
  beforeEach(() => {
    opened = openMemoryDatabase();
    repos = opened.uow.repos;
  });
  afterEach(() => opened.close());

  it('crea dominios, proyectos y componentes y reporta cuántos son nuevos', async () => {
    const report = await applySeeds(repos, seeds);
    expect(report).toMatchObject({ dominios: 2, proyectos: 1, componentes: 2 });

    const domains = await repos.domains.list();
    expect(domains.map((d) => [d.nombre, d.orden])).toEqual([
      ['Trabajo', 0],
      ['Personal', 1],
    ]);
    const project = (await repos.projects.list())[0]!;
    expect(project.descripcion).toBe('API principal');
    expect(await repos.components.listByProject(project.id)).toHaveLength(2);
  });

  it('es idempotente: correrlo de nuevo no duplica ni crea nada', async () => {
    await applySeeds(repos, seeds);
    const again = await applySeeds(repos, seeds);
    expect(again).toMatchObject({ dominios: 0, proyectos: 0, componentes: 0 });
    expect(await repos.domains.list()).toHaveLength(2);
    expect(await repos.projects.list()).toHaveLength(1);
  });

  it('agrega solo lo nuevo cuando seeds.json crece', async () => {
    await applySeeds(repos, seeds);
    const grown = parseSeedsConfig({
      dominios: [
        {
          nombre: 'Trabajo',
          color: '#7fb5ff',
          proyectos: [
            {
              nombre: 'mi-api',
              componentes: [
                { nombre: 'api', tipo: 'api', cwd: '/tmp/mi-api' },
                { nombre: 'web', tipo: 'front', cwd: '/tmp/mi-web' },
                { nombre: 'worker', tipo: 'otro', cwd: '/tmp/mi-worker' },
              ],
            },
            { nombre: 'otro-proyecto' },
          ],
        },
        { nombre: 'Personal', color: '#c9a6ff' },
      ],
    });
    const report = await applySeeds(repos, grown);
    expect(report).toMatchObject({ dominios: 0, proyectos: 1, componentes: 1 });
  });

  it('no pisa un cwd que el usuario cambió a mano', async () => {
    await applySeeds(repos, seeds);
    // Un seed no es una sincronización: lo existente (por nombre) no se modifica.
    const changed = parseSeedsConfig({
      dominios: [{ nombre: 'Trabajo', color: '#000000', proyectos: [{ nombre: 'mi-api', componentes: [{ nombre: 'api', tipo: 'api', cwd: '/OTRO' }] }] }],
    });
    await applySeeds(repos, changed);
    const project = (await repos.projects.list())[0]!;
    expect((await repos.components.findByNombre(project.id, 'api'))?.cwd).toBe('/tmp/mi-api');
  });
});

describe('seedTemplates', () => {
  it('siembra las plantillas iniciales (las de rol y las de texto fijo) una sola vez: una borrada no vuelve', async () => {
    const opened = openMemoryDatabase();
    try {
      const repos = opened.uow.repos;
      expect(await seedTemplates(repos)).toBe(DEFAULT_TEMPLATES.length);
      expect((await repos.roleTemplates.get('implementar'))?.titulo).toBe('Implementar');
      expect((await repos.roleTemplates.get('seguridad'))?.plantilla).toMatch(/auditoría de seguridad/);
      await repos.roleTemplates.remove('seguridad');
      await repos.roleTemplates.remove('revisar');
      expect(await seedTemplates(repos)).toBe(0);
      expect(await repos.roleTemplates.list()).toHaveLength(DEFAULT_TEMPLATES.length - 2);
    } finally {
      opened.close();
    }
  });

  it('en una base de antes de unificar no re-siembra los prompts iniciales (ya se sembraron y quizás se borraron)', async () => {
    const opened = openMemoryDatabase();
    try {
      const repos = opened.uow.repos;
      await repos.settings.set(SAVED_PROMPTS_SEEDED_KEY, 'true');
      expect(await seedTemplates(repos)).toBe(Object.keys(DEFAULT_ROLE_TEMPLATES).length);
      expect(await repos.roleTemplates.get('seguridad')).toBeNull();
      expect(await repos.settings.get(TEMPLATES_SEEDED_KEY)).toBe('true');
    } finally {
      opened.close();
    }
  });
});
