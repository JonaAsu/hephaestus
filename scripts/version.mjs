#!/usr/bin/env node
// Versionado x.y.z del monorepo: una sola versión para todos los package.json, y el CHANGELOG como registro.
//
//   node scripts/version.mjs patch|minor|major   sube la versión y cierra [Unreleased] con la fecha de hoy
//   node scripts/version.mjs --check             falla si los package.json o el CHANGELOG están desalineados
//   (--root <dir> para operar sobre otro árbol; --date YYYY-MM-DD para fijar la fecha)
//
// x = versión mayor (cambios que rompen), y = funcionalidades nuevas (z vuelve a 0), z = parches de bugs.
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

function parseArgs(argv) {
  const opts = { root: resolve(import.meta.dirname, '..'), date: new Date().toISOString().slice(0, 10), action: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') opts.root = resolve(argv[++i]);
    else if (arg === '--date') opts.date = argv[++i];
    else if (arg === '--check') opts.action = 'check';
    else if (['patch', 'minor', 'major'].includes(arg)) opts.action = arg;
    else throw new Error(`Argumento desconocido: ${arg}`);
  }
  if (opts.action === null) throw new Error('Uso: version.mjs patch|minor|major | --check');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.date)) throw new Error(`Fecha inválida: ${opts.date}`);
  return opts;
}

/** El package.json raíz y los de cada workspace (apps/*, packages/*). */
function packageFiles(root) {
  const files = [join(root, 'package.json')];
  for (const group of ['apps', 'packages']) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name, 'package.json');
      if (existsSync(file)) files.push(file);
    }
  }
  return files;
}

const readVersion = (file) => JSON.parse(readFileSync(file, 'utf8')).version;

/** Secciones `## [x.y.z]` del CHANGELOG, en orden (la primera es la más nueva). */
function releasedVersions(changelog) {
  return [...changelog.matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map((m) => m[1]);
}

/** Texto de la sección [Unreleased] (sin el encabezado). */
function unreleasedBody(changelog) {
  const m = /^## \[Unreleased\][^\n]*\n([\s\S]*?)(?=^## \[|$(?![\s\S]))/m.exec(changelog);
  return m === null ? null : m[1];
}

export function check(root) {
  const errors = [];
  const files = packageFiles(root);
  const rootVersion = readVersion(files[0]);
  if (typeof rootVersion !== 'string' || !SEMVER.test(rootVersion)) errors.push(`package.json raíz: versión inválida "${rootVersion}" (se espera x.y.z)`);
  for (const file of files.slice(1)) {
    const v = readVersion(file);
    if (v !== rootVersion) errors.push(`${file.slice(root.length + 1)}: versión ${v}, la raíz dice ${rootVersion}`);
  }
  const changelog = readFileSync(join(root, 'CHANGELOG.md'), 'utf8');
  if (unreleasedBody(changelog) === null) errors.push('CHANGELOG.md: falta la sección ## [Unreleased]');
  const latest = releasedVersions(changelog)[0];
  if (latest !== rootVersion) errors.push(`CHANGELOG.md: la última versión publicada es ${latest ?? '(ninguna)'}, el package.json dice ${rootVersion}`);
  return errors;
}

export function bump(root, kind, date) {
  const errors = check(root);
  if (errors.length > 0) throw new Error(`Antes de subir la versión hay que alinearla:\n  ${errors.join('\n  ')}`);
  const files = packageFiles(root);
  const [major, minor, patch] = SEMVER.exec(readVersion(files[0])).slice(1).map(Number);
  const next = kind === 'major' ? `${major + 1}.0.0` : kind === 'minor' ? `${major}.${minor + 1}.0` : `${major}.${minor}.${patch + 1}`;

  const changelogPath = join(root, 'CHANGELOG.md');
  const changelog = readFileSync(changelogPath, 'utf8');
  if (unreleasedBody(changelog).trim() === '') throw new Error('[Unreleased] está vacío: no hay nada que versionar.');
  writeFileSync(changelogPath, changelog.replace(/^## \[Unreleased\][^\n]*\n/m, `## [Unreleased]\n\n## [${next}] - ${date}\n`));

  // Se reescribe solo el campo version, conservando el formato del archivo.
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    writeFileSync(file, text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${next}$2`));
  }
  return next;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.action === 'check') {
      const errors = check(opts.root);
      if (errors.length > 0) {
        console.error(`✗ Versionado desalineado:\n  ${errors.join('\n  ')}`);
        process.exit(1);
      }
      console.log(`✓ versión ${readVersion(join(opts.root, 'package.json'))} alineada en package.json y CHANGELOG`);
    } else {
      const next = bump(opts.root, opts.action, opts.date);
      console.log(`✓ versión ${next}: package.json actualizados y [Unreleased] cerrado en el CHANGELOG. Revisá el diff y commiteá.`);
    }
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
