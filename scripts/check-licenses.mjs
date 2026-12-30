#!/usr/bin/env node
/**
 * Auditoría de licencias de las dependencias instaladas.
 *
 * `pnpm licenses` omite en silencio los paquetes con una licencia no estándar (p. ej. "SEE LICENSE IN …"), así que
 * esta revisión lee el `package.json` de CADA paquete instalado y falla ante cualquier licencia que no esté en la
 * lista permitida ni sea una excepción documentada acá abajo. Distingue producción de desarrollo (las herramientas de
 * build no se distribuyen con el proyecto).
 *
 *   node scripts/check-licenses.mjs            revisa y sale con 1 si algo no está permitido
 *   node scripts/check-licenses.mjs --notice   además escribe THIRD_PARTY_NOTICES.md (dependencias de producción)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');

/** Licencias permisivas: se pueden usar y combinar con otras sin condiciones relevantes. */
const ALLOWED = new Set(['MIT', 'MIT-0', 'ISC', 'BSD-2-Clause', 'BSD-3-Clause', 'Apache-2.0', '0BSD', 'BlueOak-1.0.0', 'CC0-1.0', 'Unlicense', 'Python-2.0']);

/**
 * Excepciones REVISADAS A MANO. Cada una dice por qué es aceptable y dónde aplica; una excepción sin motivo no entra.
 * `scope`: 'prod' | 'dev' | 'any'.
 */
const EXCEPTIONS = [
  {
    name: '@anthropic-ai/claude-agent-sdk',
    match: /^SEE LICENSE/i,
    scope: 'any',
    reason:
      'Software propietario de Anthropic ("All rights reserved", sujeto a sus Legal Agreements). NO forma parte del proyecto: es una dependencia OPCIONAL (peer) que cada persona instala bajo los términos de Anthropic y que el adaptador de Claude Code carga solo al usarlo; aparece como dependencia de desarrollo para el typecheck y las pruebas. Documentado en README, docs/AGENTES.md y THIRD_PARTY_NOTICES.md.',
  },
  {
    name: /^@anthropic-ai\/claude-agent-sdk-/,
    match: /^SEE LICENSE/i,
    scope: 'any',
    reason: 'Binario específico de plataforma del mismo SDK propietario de Anthropic (ver arriba).',
  },
  { name: 'caniuse-lite', match: /^CC-BY-4\.0$/, scope: 'dev', reason: 'Datos de compatibilidad de navegadores usados solo por las herramientas de build; no se distribuyen.' },
  { name: /^lightningcss/, match: /^MPL-2\.0$/, scope: 'dev', reason: 'Compilador de CSS de Tailwind, solo en build. MPL-2.0 es copyleft de archivo y no se redistribuye ni se modifica.' },
];

// --- lectura de paquetes instalados ---------------------------------------------------------------
const pnpmDir = join(root, 'node_modules', '.pnpm');
if (!existsSync(pnpmDir)) {
  console.error('No hay node_modules/.pnpm: corré `pnpm install` primero.');
  process.exit(2);
}

/** name@version de todo lo que cuelga de las dependencias de PRODUCCIÓN de los paquetes del monorepo. */
function productionSet() {
  const out = execFileSync('pnpm', ['-r', 'list', '--prod', '--json', '--depth', 'Infinity'], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const set = new Set();
  const walk = (deps) => {
    for (const [name, info] of Object.entries(deps ?? {})) {
      if (info.version && !info.version.startsWith('link:')) set.add(`${name}@${info.version.replace(/\(.*$/, '')}`);
      walk(info.dependencies);
    }
  };
  for (const pkg of JSON.parse(out)) walk({ ...pkg.dependencies, ...pkg.optionalDependencies });
  return set;
}

function licenseOf(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map((l) => l.type ?? l).join(' OR ');
  return 'SIN LICENCIA DECLARADA';
}

/** "(MIT OR Apache-2.0)": basta una alternativa permitida; "A AND B": hacen falta todas. */
function expressionAllowed(expression) {
  const text = expression.replace(/[()]/g, ' ').trim();
  if (/\sOR\s/i.test(text)) return text.split(/\sOR\s/i).some((part) => expressionAllowed(part));
  if (/\sAND\s/i.test(text)) return text.split(/\sAND\s/i).every((part) => expressionAllowed(part));
  return ALLOWED.has(text.trim());
}

const installed = new Map(); // name@version -> { name, version, license }
for (const dir of readdirSync(pnpmDir)) {
  const nm = join(pnpmDir, dir, 'node_modules');
  if (!existsSync(nm)) continue;
  for (const entry of readdirSync(nm)) {
    const names = entry.startsWith('@') ? readdirSync(join(nm, entry)).map((n) => `${entry}/${n}`) : [entry];
    for (const name of names) {
      const file = join(nm, name, 'package.json');
      if (!existsSync(file)) continue;
      let pkg;
      try {
        pkg = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        continue;
      }
      if (pkg.name !== name || !pkg.version) continue; // enlaces simbólicos a otros paquetes del store
      installed.set(`${name}@${pkg.version}`, { name, version: pkg.version, license: licenseOf(pkg) });
    }
  }
}

const prod = productionSet();
const problems = [];
const usedExceptions = new Map();
const counts = { prod: new Map(), dev: new Map() };

for (const [key, pkg] of installed) {
  const scope = prod.has(key) ? 'prod' : 'dev';
  counts[scope].set(pkg.license, (counts[scope].get(pkg.license) ?? 0) + 1);
  if (expressionAllowed(pkg.license)) continue;
  const exception = EXCEPTIONS.find((e) => (typeof e.name === 'string' ? e.name === pkg.name : e.name.test(pkg.name)) && e.match.test(pkg.license) && (e.scope === 'any' || e.scope === scope));
  if (exception) {
    usedExceptions.set(pkg.name, exception.reason);
    continue;
  }
  problems.push({ ...pkg, scope });
}

console.log(`Licencias: ${installed.size} paquetes instalados (${[...installed.keys()].filter((k) => prod.has(k)).length} de producción)`);
for (const scope of ['prod', 'dev']) {
  console.log(`  ${scope === 'prod' ? 'producción' : 'desarrollo '}: ${[...counts[scope]].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ×${n}`).join(', ')}`);
}
for (const [name, reason] of usedExceptions) console.log(`  excepción revisada: ${name} — ${reason}`);

if (process.argv.includes('--notice')) {
  const rows = [...installed.entries()].filter(([k]) => prod.has(k)).map(([, p]) => p).sort((a, b) => a.name.localeCompare(b.name));
  const lines = [
    '# Avisos de terceros',
    '',
    'Este proyecto está bajo licencia GNU AGPL v3 (ver `LICENSE`), que cubre **solo su propio código**. Depende de los paquetes de abajo,',
    'cada uno bajo su propia licencia. Generado con `node scripts/check-licenses.mjs --notice`.',
    '',
    '## Atención: software propietario',
    '',
    '- **`@anthropic-ai/claude-agent-sdk`** (y su binario de plataforma) NO es de código abierto: © Anthropic PBC, todos los derechos reservados,',
    '  sujeto a sus [Legal Agreements](https://code.claude.com/docs/en/legal-and-compliance). **No forma parte de este proyecto ni se incluye en él**:',
    '  es una dependencia opcional que cada persona instala por su cuenta y bajo los términos de Anthropic, y el adaptador de Claude Code la carga solo',
    '  al usarla (sin ella, el resto de los agentes funciona). Quien copie, bifurque o redistribuya este proyecto es responsable de cumplir esos',
    '  términos en lo que distribuya; esta licencia no los modifica ni concede ningún derecho sobre ese paquete.',
    '',
    '## Dependencias de producción',
    '',
    '| Paquete | Versión | Licencia |',
    '| --- | --- | --- |',
    ...rows.map((p) => `| ${p.name} | ${p.version} | ${p.license} |`),
    '',
  ];
  writeFileSync(join(root, 'THIRD_PARTY_NOTICES.md'), lines.join('\n'));
  console.log(`  escrito THIRD_PARTY_NOTICES.md (${rows.length} paquetes de producción)`);
}

// --- la licencia propia: todos los package.json del monorepo declaran la de la raíz ----------------
const ownLicense = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).license;
const workspaceDirs = ['apps', 'packages'].flatMap((d) => (existsSync(join(root, d)) ? readdirSync(join(root, d)).map((n) => join(d, n)) : []));
const ownMismatch = workspaceDirs.filter((d) => existsSync(join(root, d, 'package.json')) && JSON.parse(readFileSync(join(root, d, 'package.json'), 'utf8')).license !== ownLicense);
if (ownMismatch.length > 0) {
  console.error(`\nLa licencia de la raíz es ${ownLicense} pero estos package.json declaran otra: ${ownMismatch.join(', ')}`);
  process.exit(1);
}

if (problems.length > 0) {
  console.error('\nLicencias NO permitidas (agregá una excepción revisada en scripts/check-licenses.mjs solo si de verdad es aceptable):');
  for (const p of problems) console.error(`  [${p.scope}] ${p.name}@${p.version}: ${p.license}`);
  process.exit(1);
}
console.log('licencias OK');
