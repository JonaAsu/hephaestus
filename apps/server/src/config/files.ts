import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import {
  ConfigError,
  type AgentPatch,
  parseAgentsConfig,
  parseSeedsConfig,
  type AgentsConfig,
  type SeedsConfig,
} from '@aisd/core';
import { applySeedsEdit, SeedsDriftError, type SeedsEdit } from './seeds-edit';

async function readJson(path: string): Promise<unknown> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      const example = basename(path).replace(/\.json$/, '.example.json');
      throw new ConfigError(path, [`el archivo no existe. Copiá ${example} a ${basename(path)} y ajustalo.`]);
    }
    throw error;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new ConfigError(path, [`JSON inválido: ${(error as Error).message}`]);
  }
}

export async function loadAgentsConfig(path: string): Promise<AgentsConfig> {
  return parseAgentsConfig(await readJson(path), path);
}

export async function loadSeedsConfig(path: string): Promise<SeedsConfig> {
  return parseSeedsConfig(await readJson(path), path);
}

export type ProviderBlock = Record<string, unknown>;
export type OpenCodeProviders = Record<string, ProviderBlock>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Valida el `opencode.json` del dashboard: el bloque `providers` (OpenCode 2) o `provider` (el de la versión 1, que se
 * sigue aceptando y se convierte al despachar). Una clave de API debe ser una referencia `{env:NOMBRE}`: un valor
 * literal quedaría escrito en un archivo y viajaría en el entorno de cada run.
 */
export function parseOpenCodeProviders(raw: unknown, source = 'opencode.json'): OpenCodeProviders {
  const problems: string[] = [];
  if (!isRecord(raw)) throw new ConfigError(source, ['debe ser un objeto JSON']);
  const result: OpenCodeProviders = {};
  for (const key of ['provider', 'providers'] as const) {
    const provider = raw[key];
    if (provider === undefined) continue;
    if (!isRecord(provider)) throw new ConfigError(source, [`"${key}" debe ser un objeto`]);
    for (const [name, block] of Object.entries(provider)) {
      if (!isRecord(block)) {
        problems.push(`${key}.${name}: debe ser un objeto`);
        continue;
      }
      for (const campo of ['options', 'settings'] as const) {
        const values = block[campo];
        if (values !== undefined && !isRecord(values)) problems.push(`${key}.${name}.${campo}: debe ser un objeto`);
        const apiKey = isRecord(values) ? values['apiKey'] : undefined;
        if (apiKey !== undefined && !(typeof apiKey === 'string' && /^\{env:[A-Za-z_][A-Za-z0-9_]*\}$/.test(apiKey))) {
          problems.push(`${key}.${name}.${campo}.apiKey: usá una referencia {env:NOMBRE_DE_LA_VARIABLE}, no el valor de la clave`);
        }
      }
      result[name] = block; // si está en los dos, gana `providers`
    }
  }
  if (problems.length > 0) throw new ConfigError(source, problems);
  return result;
}

/** El archivo es opcional: sin él solo funcionan los proveedores que OpenCode trae de fábrica o los declarados con `baseURL`. */
export async function loadOpenCodeProviders(path: string): Promise<OpenCodeProviders> {
  if (!existsSync(path)) return {};
  return parseOpenCodeProviders(await readJson(path), path);
}

/**
 * Aplica un cambio acotado (nombre, modelos, rol por defecto, conexión activa) a un agente de `agents.json` y lo guarda de forma
 * atómica (archivo temporal + rename). Se vuelve a validar el archivo COMPLETO antes de escribir: si el
 * resultado no es válido no se toca el original.
 */
export async function patchAgentsFile(path: string, agentId: string, patch: AgentPatch): Promise<void> {
  const raw = await readJson(path);
  if (!isRecord(raw) || !Array.isArray(raw['agentes'])) throw new ConfigError(path, ['no tiene la lista "agentes"']);
  const entry = raw['agentes'].find((a): a is Record<string, unknown> => isRecord(a) && a['id'] === agentId);
  if (entry === undefined) throw new ConfigError(path, [`el agente "${agentId}" no está en el archivo`]);

  if (patch.nombre !== undefined) entry['nombre'] = patch.nombre;
  if (patch.conexion !== undefined) {
    if (!isRecord(entry['api'])) throw new ConfigError(path, [`el agente "${agentId}" no tiene el bloque "api"`]);
    entry['conexion'] = patch.conexion;
  }
  if (patch.modelos !== undefined) {
    // Los modelos se editan en la conexión que quede activa.
    if (entry['conexion'] === 'api' && isRecord(entry['api'])) entry['api']['modelos'] = patch.modelos;
    else entry['modelos'] = patch.modelos;
  }
  if (patch.rolDefault !== undefined) {
    if (patch.rolDefault === null) delete entry['rolDefault'];
    else entry['rolDefault'] = patch.rolDefault;
  }
  for (const key of ['modeloDefault', 'esfuerzoDefault', 'permisosDefault', 'respaldo'] as const) {
    const value = patch[key];
    if (value === null) delete entry[key];
    else if (value !== undefined) entry[key] = value;
  }
  parseAgentsConfig(raw, path); // lanza ConfigError si quedó inválido

  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

/**
 * Aplica una edición a `seeds.json` y lo guarda de forma atómica (temporal + rename), validando el archivo
 * COMPLETO antes de escribir: si queda inválido (p. ej. sin dominios) no se toca el original. Un archivo roto
 * o ausente nunca se pisa a ciegas: roto = error; ausente = se arma desde `snapshot` (lo que hay en la base).
 * Si el archivo se desfasó de la base (se editó a mano) y la edición no encuentra su objetivo, el archivo se
 * regenera completo desde `snapshot`.
 */
export async function editSeedsFile(path: string, edit: SeedsEdit, snapshot: () => Promise<SeedsConfig>): Promise<void> {
  let base: SeedsConfig;
  try {
    base = parseSeedsConfig(await readJson(path), path);
  } catch (error) {
    // Ausente: se arma desde la base. Roto: se deja tal cual y se informa (no se pisa lo que alguien escribió).
    const ausente = error instanceof ConfigError && error.problems.some((p) => p.includes('el archivo no existe'));
    if (!ausente) throw error;
    base = await snapshot();
  }

  let next: SeedsConfig;
  try {
    next = applySeedsEdit(base, edit);
  } catch (error) {
    if (!(error instanceof SeedsDriftError)) throw error;
    next = await snapshot();
  }
  parseSeedsConfig(next, path); // lanza ConfigError si quedó inválido

  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}
