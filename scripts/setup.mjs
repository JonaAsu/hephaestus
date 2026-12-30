#!/usr/bin/env node
/**
 * `pnpm configurar`: deja listos tus archivos locales copiando los ejemplos. NUNCA pisa un archivo que ya exista.
 *
 *   .env.example           → .env           variables de entorno y claves
 *   agents.example.json    → agents.json    qué agentes usás
 *   seeds.example.json     → seeds.json     tus dominios y proyectos
 *
 * Los tres están gitignoreados: son tuyos y no se publican. `opencode.json` es opcional (ver opencode.example.json).
 * Uso: node scripts/setup.mjs [--root <dir>]
 */
import { copyFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

const rootFlag = process.argv.indexOf('--root');
const root = resolve(rootFlag >= 0 ? process.argv[rootFlag + 1] : join(import.meta.dirname, '..'));

const FILES = [
  ['.env.example', '.env', 'variables de entorno'],
  ['agents.example.json', 'agents.json', 'tus agentes'],
  ['seeds.example.json', 'seeds.json', 'tus dominios y proyectos'],
];

let missingExample = false;
for (const [example, target, what] of FILES) {
  const from = join(root, example);
  const to = join(root, target);
  if (existsSync(to)) {
    console.log(`= ${target} ya existe (no se toca)`);
  } else if (!existsSync(from)) {
    console.error(`✗ falta ${example}: no se puede crear ${target}`);
    missingExample = true;
  } else {
    copyFileSync(from, to);
    console.log(`+ ${target} creado desde ${example} (${what})`);
  }
}

console.log(`
Siguiente:
  1. Editá seeds.json con tus proyectos y las rutas reales de cada componente.
  2. Dejá en agents.json solo los agentes que vayas a usar.
  3. Poné en .env las claves que necesiten (solo los agentes que las declaren las reciben).
  4. pnpm diagnostico    → te dice qué falta para cada agente, con los pasos exactos
  5. pnpm build && pnpm start`);
process.exit(missingExample ? 1 : 0);
