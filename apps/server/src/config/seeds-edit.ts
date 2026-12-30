import { type SeedsConfig } from '@aisd/core';

/**
 * Ediciones de `seeds.json`, como una función PURA sobre el archivo ya parseado. El archivo identifica
 * todo por NOMBRE (no tiene ids), así que cada edición nombra lo que toca.
 */
export type SeedsEdit =
  | { op: 'addDomain'; nombre: string; color: string }
  | { op: 'editDomain'; nombre: string; nuevo: { nombre?: string; color?: string } }
  | { op: 'removeDomain'; nombre: string }
  | { op: 'addProject'; dominio: string; nombre: string; descripcion?: string }
  | { op: 'editProject'; dominio: string; nombre: string; nuevo: { nombre?: string; descripcion?: string | null } }
  | { op: 'removeProject'; dominio: string; nombre: string }
  /** Mueve el proyecto (con su descripción y sus componentes) al final del dominio `destino`. */
  | { op: 'moveProject'; dominio: string; nombre: string; destino: string }
  | { op: 'addComponent'; dominio: string; proyecto: string; componente: { nombre: string; tipo: 'api' | 'front' | 'otro'; cwd: string; url?: string; verificacion?: string } }
  | { op: 'editComponent'; dominio: string; proyecto: string; nombre: string; nuevo: { nombre?: string; tipo?: 'api' | 'front' | 'otro'; cwd?: string; url?: string | null; verificacion?: string | null } }
  | { op: 'removeComponent'; dominio: string; proyecto: string; nombre: string };

/** El archivo no tiene lo que la edición quiere cambiar (se editó a mano y se desfasó de la base). */
export class SeedsDriftError extends Error {
  constructor(what: string) {
    super(`seeds.json no tiene ${what}`);
    this.name = 'SeedsDriftError';
  }
}

type Domain = SeedsConfig['dominios'][number];
type Project = Domain['proyectos'][number];

/**
 * Aplica la edición y devuelve un archivo NUEVO (no muta el recibido). Agregar algo que ya está es un no-op
 * (idempotente, como el arranque); editar algo que falta lanza `SeedsDriftError`; quitar algo que ya no está
 * es un no-op (el resultado deseado ya se cumple).
 */
export function applySeedsEdit(seeds: SeedsConfig, edit: SeedsEdit): SeedsConfig {
  const next = structuredClone(seeds);

  const domain = (nombre: string): Domain => {
    const found = next.dominios.find((d) => d.nombre === nombre);
    if (found === undefined) throw new SeedsDriftError(`el dominio "${nombre}"`);
    return found;
  };
  const project = (dominio: string, nombre: string): Project => {
    const found = domain(dominio).proyectos.find((p) => p.nombre === nombre);
    if (found === undefined) throw new SeedsDriftError(`el proyecto "${nombre}" en "${dominio}"`);
    return found;
  };

  switch (edit.op) {
    case 'addDomain':
      if (!next.dominios.some((d) => d.nombre === edit.nombre)) next.dominios.push({ nombre: edit.nombre, color: edit.color, proyectos: [] });
      break;
    case 'editDomain': {
      const d = domain(edit.nombre);
      if (edit.nuevo.nombre !== undefined) d.nombre = edit.nuevo.nombre;
      if (edit.nuevo.color !== undefined) d.color = edit.nuevo.color;
      break;
    }
    case 'removeDomain':
      next.dominios = next.dominios.filter((d) => d.nombre !== edit.nombre);
      break;
    case 'addProject': {
      const d = domain(edit.dominio);
      if (!d.proyectos.some((p) => p.nombre === edit.nombre)) {
        d.proyectos.push({ nombre: edit.nombre, ...(edit.descripcion === undefined ? {} : { descripcion: edit.descripcion }), componentes: [] });
      }
      break;
    }
    case 'editProject': {
      const p = project(edit.dominio, edit.nombre);
      if (edit.nuevo.nombre !== undefined) p.nombre = edit.nuevo.nombre;
      if (edit.nuevo.descripcion === null) delete p.descripcion;
      else if (edit.nuevo.descripcion !== undefined) p.descripcion = edit.nuevo.descripcion;
      break;
    }
    case 'removeProject': {
      const d = domain(edit.dominio);
      d.proyectos = d.proyectos.filter((p) => p.nombre !== edit.nombre);
      break;
    }
    case 'moveProject': {
      const origen = domain(edit.dominio);
      const p = project(edit.dominio, edit.nombre);
      const destino = domain(edit.destino);
      if (destino === origen) break;
      // El destino ya tiene uno con ese nombre: el servicio lo rechaza antes; si el archivo se desfasó, no se pisa nada.
      if (destino.proyectos.some((x) => x.nombre === edit.nombre)) throw new SeedsDriftError(`lugar para "${edit.nombre}" en "${edit.destino}" (ya hay uno con ese nombre)`);
      origen.proyectos = origen.proyectos.filter((x) => x !== p);
      destino.proyectos.push(p);
      break;
    }
    case 'addComponent': {
      const p = project(edit.dominio, edit.proyecto);
      if (!p.componentes.some((c) => c.nombre === edit.componente.nombre)) p.componentes.push({ ...edit.componente });
      break;
    }
    case 'editComponent': {
      const p = project(edit.dominio, edit.proyecto);
      const c = p.componentes.find((x) => x.nombre === edit.nombre);
      if (c === undefined) throw new SeedsDriftError(`el componente "${edit.nombre}" en "${edit.proyecto}"`);
      const { url, verificacion, ...rest } = edit.nuevo;
      Object.assign(c, rest);
      if (url === null) delete c.url;
      else if (url !== undefined) c.url = url;
      if (verificacion === null) delete c.verificacion;
      else if (verificacion !== undefined) c.verificacion = verificacion;
      break;
    }
    case 'removeComponent': {
      const p = project(edit.dominio, edit.proyecto);
      p.componentes = p.componentes.filter((c) => c.nombre !== edit.nombre);
      break;
    }
  }
  return next;
}
