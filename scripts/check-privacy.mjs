#!/usr/bin/env node
/**
 * Revisión de datos antes de publicar: ningún archivo versionado debe contener datos laborales ni personales.
 *
 * Dos clases de reglas:
 *  1. GENERALES (siempre): rutas de home de una persona, IPs privadas, emails, claves con forma de secreto y
 *     bloques de clave privada.
 *  2. LOCALES (solo si existen en esta máquina): los nombres de tus dominios, proyectos y componentes de
 *     `seeds.json`, las carpetas de tus repos y lo que escribas en `.privacy-denylist` (un término por línea).
 *     Así el repositorio público NO necesita nombrar nada sensible para protegerlo: la lista vive solo en tu disco
 *     (archivos gitignoreados). En un clon limpio (CI) corren solo las generales.
 *
 * Revisa lo versionado y lo nuevo no ignorado. Uso: `node scripts/check-privacy.mjs` (sale con 1 si encuentra algo).
 *   --root <dir>         revisa otro repositorio (p. ej. el export público)
 *   --terms-from <dir>   de dónde leer seeds.json y .privacy-denylist (por defecto, el repo revisado)
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

const argValue = (flag) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const root = resolve(argValue('--root') ?? resolve(import.meta.dirname, '..'));
const termsRoot = resolve(argValue('--terms-from') ?? root);
const read = (path) => readFileSync(resolve(root, path), 'utf8');
const readTerms = (path) => readFileSync(resolve(termsRoot, path), 'utf8');

// --- archivos a revisar ------------------------------------------------------------------------------
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n').filter(Boolean);
const files = [...new Set([...git('ls-files'), ...git('ls-files', '--others', '--exclude-standard')])].filter((f) => existsSync(resolve(root, f)));

const BINARY = /\.(png|jpe?g|gif|ico|webp|woff2?|ttf|zip|gz|db|pen)$/i;
const SKIP_FILES = new Set([
  'pnpm-lock.yaml', // metadatos de paquetes públicos: nada propio
  // Tu configuración local: por definición contiene tus rutas y proyectos (en la rama privada se versiona; nunca se publica).
  'seeds.json', 'agents.json', 'opencode.json', '.env', '.privacy-denylist',
]);

// --- reglas generales -------------------------------------------------------------------------------
const GENERAL = [
  { name: 'ruta de home de una persona', re: /(?:\/Users|\/home)\/(?!x\b|user\b|me\b|test\b|tu-usuario\b|runner\b|\$|<|\{|\.\.\.)[A-Za-z][\w.-]{1,30}\//g },
  { name: 'IP privada', re: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g },
  { name: 'email', re: /\b[A-Za-z0-9._%+-]+@(?!example\.(?:com|org)\b|anthropic\.com\b|e2e\b|t\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { name: 'clave con forma de secreto', re: /\b(?:sk-(?!ant-api03-FALSA)[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{20,})\b/g },
  { name: 'clave privada', re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g },
];

/** Marcas que delatan una clave inventada para un test (una clave real no las tiene). */
const FAKE_MARKERS = /FAKE|FALSA|EXAMPLE|DUMMY|never-leak|abcdefghij|del-shell|123456789/i;

// --- reglas locales ---------------------------------------------------------------------------------
/** Palabras demasiado comunes para ser un término de bloqueo (un nombre de proyecto como "api" o "web" no identifica a nadie). */
const COMMON = new Set(['api', 'web', 'app', 'front', 'tests', 'test', 'main', 'src', 'docs', 'punto', 'notificaciones', 'projects', 'desarrollo', 'users']);

function localTerms() {
  const terms = new Set();
  const add = (value) => {
    if (typeof value !== 'string') return;
    const term = value.trim();
    if (term.length >= 4 && !COMMON.has(term.toLowerCase())) terms.add(term);
  };
  if (existsSync(resolve(termsRoot, 'seeds.json'))) {
    try {
      for (const dominio of JSON.parse(readTerms('seeds.json')).dominios ?? []) {
        add(dominio.nombre);
        for (const proyecto of dominio.proyectos ?? []) {
          add(proyecto.nombre);
          for (const componente of proyecto.componentes ?? []) {
            add(componente.nombre);
            add(basename(componente.cwd ?? ''));
          }
        }
      }
    } catch {
      console.warn('aviso: no se pudo leer seeds.json; se omiten sus términos');
    }
  }
  if (existsSync(resolve(termsRoot, '.privacy-denylist'))) {
    for (const line of readTerms('.privacy-denylist').split('\n')) if (line.trim() !== '' && !line.startsWith('#')) add(line);
  }
  return [...terms];
}

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const terms = localTerms();
const localRe = terms.length === 0 ? null : new RegExp(`(?<![A-Za-z0-9])(?:${terms.sort((a, b) => b.length - a.length).map(escape).join('|')})(?![A-Za-z0-9])`, 'gi');

// --- revisión --------------------------------------------------------------------------------------
const findings = [];
for (const file of files) {
  if (BINARY.test(file) || SKIP_FILES.has(file) || file === 'scripts/check-privacy.mjs' || file === 'scripts/check-privacy.test.ts') continue;
  let text;
  try {
    text = read(file);
  } catch {
    continue;
  }
  text.split('\n').forEach((line, index) => {
    for (const rule of GENERAL) {
      for (const match of line.matchAll(rule.re)) {
        // Las claves de PRUEBA (las de los tests del redactor) son obviamente falsas: no cuentan como una fuga.
        if (rule.name.startsWith('clave') && FAKE_MARKERS.test(match[0])) continue;
        findings.push({ file, line: index + 1, rule: rule.name, found: match[0] });
      }
    }
    if (localRe !== null) for (const match of line.matchAll(localRe)) findings.push({ file, line: index + 1, rule: 'término local', found: match[0] });
  });
}

const mode = localRe === null ? 'solo reglas generales (no hay seeds.json ni .privacy-denylist)' : `reglas generales + ${terms.length} términos locales`;
if (findings.length === 0) {
  console.log(`privacidad OK — ${files.length} archivos revisados (${mode})`);
  process.exit(0);
}
const byFile = new Map();
for (const f of findings) byFile.set(f.file, [...(byFile.get(f.file) ?? []), f]);
console.error(`privacidad: ${findings.length} coincidencias en ${byFile.size} archivos (${mode})\n`);
for (const [file, list] of byFile) {
  console.error(file);
  for (const f of list.slice(0, 6)) console.error(`  ${f.line}: [${f.rule}] ${f.found}`);
  if (list.length > 6) console.error(`  … y ${list.length - 6} más`);
}
process.exit(1);
