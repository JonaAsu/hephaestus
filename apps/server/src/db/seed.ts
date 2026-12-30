import { DEFAULT_ROLE_TEMPLATES, DEFAULT_TEMPLATES, type Repos, type SeedsConfig } from '@aisd/core';

export interface SeedReport {
  dominios: number;
  proyectos: number;
  componentes: number;
  roles: number;
}

/**
 * Siembra dominios/proyectos/componentes desde seeds.json. Idempotente: lo que ya existe (por nombre)
 * no se toca ni se duplica, así se puede correr en cada arranque. Devuelve cuántos registros NUEVOS creó.
 */
export async function applySeeds(repos: Repos, seeds: SeedsConfig): Promise<SeedReport> {
  const report: SeedReport = { dominios: 0, proyectos: 0, componentes: 0, roles: 0 };

  for (const [index, dominio] of seeds.dominios.entries()) {
    let domain = await repos.domains.findByNombre(dominio.nombre);
    if (domain === null) {
      domain = await repos.domains.create({ nombre: dominio.nombre, color: dominio.color, orden: index });
      report.dominios += 1;
    }

    for (const proyecto of dominio.proyectos) {
      let project = await repos.projects.findByNombre(domain.id, proyecto.nombre);
      if (project === null) {
        project = await repos.projects.create({
          domainId: domain.id,
          nombre: proyecto.nombre,
          ...(proyecto.descripcion === undefined ? {} : { descripcion: proyecto.descripcion }),
        });
        report.proyectos += 1;
      }

      for (const componente of proyecto.componentes) {
        const existing = await repos.components.findByNombre(project.id, componente.nombre);
        if (existing === null) {
          await repos.components.create({ projectId: project.id, ...componente });
          report.componentes += 1;
        }
      }
    }
  }
  return report;
}

/** Marca (en la tabla de ajustes, fuera de los ajustes visibles) de que las plantillas iniciales ya se sembraron. */
export const TEMPLATES_SEEDED_KEY = 'interno.plantillasIniciales';
/** La marca vieja de cuando los prompts guardados eran aparte: si está, ya se sembraron (y quizás se borraron). */
export const SAVED_PROMPTS_SEEDED_KEY = 'interno.promptsIniciales';

/**
 * Siembra las plantillas iniciales UNA sola vez por base: las que la persona borra no vuelven en el arranque
 * siguiente, y las que editó no se pisan. En una base de antes de unificar, los prompts guardados iniciales ya se
 * sembraron (y la migración los pasó a plantillas): solo se completan las de rol que falten.
 */
export async function seedTemplates(repos: Repos): Promise<number> {
  if ((await repos.settings.get(TEMPLATES_SEEDED_KEY)) !== null) return 0;
  const promptsAlreadySeeded = (await repos.settings.get(SAVED_PROMPTS_SEEDED_KEY)) !== null;
  const defaults = promptsAlreadySeeded ? DEFAULT_TEMPLATES.filter((template) => template.rol in DEFAULT_ROLE_TEMPLATES) : DEFAULT_TEMPLATES;
  const inserted = await repos.roleTemplates.insertMissing(defaults);
  await repos.settings.set(TEMPLATES_SEEDED_KEY, 'true');
  await repos.settings.set(SAVED_PROMPTS_SEEDED_KEY, 'true');
  return inserted;
}
