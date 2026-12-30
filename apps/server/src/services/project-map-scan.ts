import { createHash } from 'node:crypto';
import { lstat, open, readFile } from 'node:fs/promises';
import { basename, join, posix } from 'node:path';
import type { FileDescription } from '@aisd/core';
import { headCommit, listRepoFiles, SECRET_PATH } from './git';
import type { DescribeCandidate, DescribeResult } from './project-map-describe';

/**
 * Escaneo de un componente para armar su mapa: qué archivos tiene, qué exporta cada uno, qué importa de lo suyo y qué
 * rutas y tablas declara. Todo mecánico (sin modelo, sin tokens) y por patrones, no con un compilador: encuentra la
 * mayoría de las conexiones, no todas. Solo lee archivos regulares del repo (nunca un enlace simbólico) y de cada uno
 * saca nombres, no contenido; los que parecen secretos ni se abren.
 */

/** Archivos que se leen para sacar exports/imports (el resto solo se lista). */
const MAX_READ_FILES = 3_000;
/** Archivos que entran a la lista (más que eso casi siempre son datos o dependencias vendorizadas). */
const MAX_LISTED_FILES = 20_000;
const MAX_FILE_BYTES = 200_000;
const MAX_MAP_CHARS = 150_000;
const MAX_INDEX_CHARS = 3_000;
const MAX_EXPORTS = 6;
const MAX_IMPORTS = 8;
const MAX_ENDPOINTS = 200;
const MAX_HUBS = 12;
/** Archivos más cortos que esto no se describen: el nombre y lo que exportan alcanzan. */
const MIN_DESCRIBED_LINES = 5;

const SKIP = /(^|\/)(node_modules|vendor|dist|build|coverage|\.next|\.nuxt|__pycache__|\.venv|storage\/framework)\//;
const LOCKFILES = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|composer\.lock|poetry\.lock|Cargo\.lock|Gemfile\.lock|go\.sum)$/;
const MINIFIED = /\.(min\.(js|css)|map|lock)$/;

type Lang = 'ts' | 'js' | 'php' | 'py' | 'sql' | 'vue';

const LANG_OF: Record<string, Lang> = {
  '.ts': 'ts',
  '.tsx': 'ts',
  '.mts': 'ts',
  '.cts': 'ts',
  '.js': 'js',
  '.jsx': 'js',
  '.mjs': 'js',
  '.cjs': 'js',
  '.vue': 'vue',
  '.php': 'php',
  '.py': 'py',
  '.sql': 'sql',
};

const extOf = (path: string): string => {
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? '' : name.slice(dot).toLowerCase();
};

export interface FileInfo {
  path: string;
  lang: Lang | null;
  lines: number;
  exports: string[];
  /** Archivos del mismo componente que este importa (rutas ya resueltas). */
  imports: string[];
  /** Cuántos archivos del componente lo importan. */
  importedBy: number;
  /** Huella del contenido leído; vacía si no se leyó (no es código, o es demasiado grande). */
  hash: string;
  /** Qué hace, según un agente; ver `descripciones`. */
  descripcion?: string;
}

export interface Endpoint {
  metodo: string;
  ruta: string;
  archivo: string;
}

export interface ScanResult {
  commit: string | null;
  archivos: number;
  /** Descripciones vigentes por ruta (las reutilizadas más las nuevas); se guardan para la próxima vez. */
  descripciones: Record<string, FileDescription>;
  /** Por qué no se describió todo, si pasó. */
  aviso?: string;
  /** Resumen corto para el prompt (sin la línea con la ruta del mapa completo: la agrega quien lo entrega). */
  indice: string;
  mapa: string;
}

async function readHead(path: string): Promise<string> {
  const handle = await open(path, 'r');
  try {
    const buffer = Buffer.alloc(MAX_FILE_BYTES);
    const { bytesRead } = await handle.read(buffer, 0, MAX_FILE_BYTES, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}

/** Primeros caracteres de un archivo regular del componente (nunca un enlace simbólico); vacío si no se puede leer. */
export async function readExcerpt(cwd: string, path: string): Promise<string> {
  const absolute = join(cwd, path);
  const stat = await lstat(absolute).catch(() => null);
  if (stat === null || !stat.isFile() || stat.isSymbolicLink()) return '';
  return readHead(absolute).catch(() => '');
}

const unique = <T>(items: readonly T[]): T[] => [...new Set(items)];

/** Lo que importa un archivo JS/TS/Vue: las rutas relativas tal cual figuran (las resuelve `resolveLocal`). */
function jsImports(text: string): string[] {
  const found: string[] = [];
  const pattern = /(?:\bimport|\bexport)\s[^'"`;]*?\bfrom\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]\s*\)|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const match of text.matchAll(pattern)) {
    const spec = match[1] ?? match[2] ?? match[3] ?? match[4];
    if (spec !== undefined && spec.startsWith('.')) found.push(spec);
  }
  return unique(found);
}

function jsExports(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/\bexport\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|interface|type|enum|abstract class)\s+([A-Za-z_$][\w$]*)/g)) names.push(match[1]!);
  if (/\bexport\s+default\b/.test(text) && names.length === 0) names.push('default');
  return unique(names);
}

/** `include`/`require` con ruta literal (relativa o con __DIR__) de un archivo PHP. */
function phpImports(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/\b(?:require|include)(?:_once)?\s*\(?\s*(?:__DIR__\s*\.\s*)?['"]([^'"$]+)['"]/g)) found.push(match[1]!.startsWith('/') ? `.${match[1]}` : match[1]!.startsWith('.') ? match[1]! : `./${match[1]}`);
  return unique(found);
}

function phpExports(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/^\s*(?:final\s+|abstract\s+)?(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/gm)) names.push(match[1]!);
  for (const match of text.matchAll(/^function\s+([A-Za-z_]\w*)/gm)) names.push(match[1]!);
  return unique(names);
}

function pyExports(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/^(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)/gm)) if (!match[1]!.startsWith('_')) names.push(match[1]!);
  return unique(names);
}

function pyImports(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/^from\s+(\.+)([\w.]*)\s+import\b/gm)) {
    const dots = match[1]!.length;
    const rest = match[2]!.replace(/\./g, '/');
    found.push(`${'../'.repeat(Math.max(0, dots - 1)) || './'}${rest}`);
  }
  return unique(found);
}

function sqlTables(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(/\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?[`"[]?([\w.]+)[`"\]]?/gi)) names.push(match[1]!);
  return unique(names);
}

function endpointsOf(lang: Lang, text: string, archivo: string): Endpoint[] {
  const out: Endpoint[] = [];
  const add = (metodo: string, ruta: string) => out.push({ metodo: metodo.toUpperCase(), ruta, archivo });
  if (lang === 'ts' || lang === 'js' || lang === 'vue') {
    for (const m of text.matchAll(/\b(?:app|router|fastify|server|api)\.(get|post|put|patch|delete)\(\s*[`'"]([^`'"]+)[`'"]/g)) add(m[1]!, m[2]!);
  } else if (lang === 'php') {
    for (const m of text.matchAll(/\bRoute::(get|post|put|patch|delete|any)\(\s*['"]([^'"]+)['"]/g)) add(m[1]!, m[2]!);
    for (const m of text.matchAll(/\$(?:app|router|group)->(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)) add(m[1]!, m[2]!);
  } else if (lang === 'py') {
    for (const m of text.matchAll(/@\w+\.(get|post|put|patch|delete|route)\(\s*['"]([^'"]+)['"]/g)) add(m[1]!, m[2]!);
  }
  return out;
}

/** Resuelve un import relativo contra los archivos del componente; null si no es de acá (o no existe). */
export function resolveLocal(from: string, spec: string, files: ReadonlySet<string>): string | null {
  const base = posix.normalize(posix.join(posix.dirname(from), spec));
  if (base.startsWith('..')) return null;
  const stripped = base.replace(/\.(js|mjs|cjs|jsx)$/, ''); // TS importa «./x.js» para leer «x.ts»
  const candidates = [base, ...['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.php', '.py'].flatMap((ext) => [`${base}${ext}`, `${stripped}${ext}`]), ...['.ts', '.tsx', '.js', '.php', '.py'].map((ext) => `${base}/index${ext}`), `${base}/__init__.py`];
  return candidates.find((candidate) => files.has(candidate)) ?? null;
}

function parseFile(lang: Lang, text: string, path: string): { exports: string[]; imports: string[]; endpoints: Endpoint[]; tables: string[] } {
  const endpoints = endpointsOf(lang, text, path);
  switch (lang) {
    case 'ts':
    case 'js':
    case 'vue':
      return { exports: jsExports(text), imports: jsImports(text), endpoints, tables: [] };
    case 'php':
      return { exports: phpExports(text), imports: phpImports(text), endpoints, tables: [] };
    case 'py':
      return { exports: pyExports(text), imports: pyImports(text), endpoints, tables: [] };
    case 'sql':
      return { exports: [], imports: [], endpoints, tables: sqlTables(text) };
  }
}

/** Datos de los manifiestos (`package.json`, `composer.json`): nombre, scripts y dependencias directas. */
async function manifest(cwd: string, files: ReadonlySet<string>): Promise<string[]> {
  const lines: string[] = [];
  if (files.has('package.json')) {
    try {
      const pkg = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8')) as { name?: string; scripts?: Record<string, string>; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      lines.push(`- package.json: ${pkg.name ?? '(sin nombre)'}`);
      const scripts = Object.keys(pkg.scripts ?? {});
      if (scripts.length > 0) lines.push(`  - scripts: ${scripts.slice(0, 15).join(', ')}`);
      const deps = Object.keys(pkg.dependencies ?? {});
      if (deps.length > 0) lines.push(`  - dependencias: ${deps.slice(0, 20).join(', ')}${deps.length > 20 ? `, … (+${deps.length - 20})` : ''}`);
    } catch {
      /* manifiesto ilegible: se omite */
    }
  }
  if (files.has('composer.json')) {
    try {
      const pkg = JSON.parse(await readFile(join(cwd, 'composer.json'), 'utf8')) as { name?: string; require?: Record<string, string> };
      lines.push(`- composer.json: ${pkg.name ?? '(sin nombre)'}`);
      const deps = Object.keys(pkg.require ?? {});
      if (deps.length > 0) lines.push(`  - require: ${deps.slice(0, 20).join(', ')}`);
    } catch {
      /* idem */
    }
  }
  return lines;
}

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

/** Primer segmento de la ruta («src» para «src/a/b.ts»); «.» para los archivos de la raíz. */
const topDir = (path: string): string => (path.includes('/') ? path.slice(0, path.indexOf('/')) : '.');

export function renderMap(input: { nombre: string; commit: string | null; generadaAt: number; files: readonly FileInfo[]; listed: number; endpoints: readonly Endpoint[]; tables: ReadonlyArray<{ nombre: string; archivo: string }>; manifest: readonly string[] }): { indice: string; mapa: string } {
  const { files } = input;
  const when = new Date(input.generadaAt).toISOString().slice(0, 16).replace('T', ' ');
  const header = `${input.nombre} · ${input.listed} archivos${input.commit === null ? '' : ` · commit ${input.commit.slice(0, 10)}`} · generado ${when} UTC`;

  const byLang = new Map<string, number>();
  for (const f of files) byLang.set(f.lang ?? 'otros', (byLang.get(f.lang ?? 'otros') ?? 0) + 1);
  const langs = [...byLang].sort((a, b) => b[1] - a[1]).map(([lang, n]) => `${lang} ×${n}`).join(', ');

  const dirs = new Map<string, FileInfo[]>();
  for (const f of files) dirs.set(topDir(f.path), [...(dirs.get(topDir(f.path)) ?? []), f]);
  const hubs = [...files].filter((f) => f.importedBy > 0).sort((a, b) => b.importedBy - a.importedBy || a.path.localeCompare(b.path)).slice(0, MAX_HUBS);

  // --- índice: lo mínimo para decidir si hace falta el mapa completo ---
  const indice = [
    `# Mapa de ${header}`,
    ...(langs === '' ? [] : [`Lenguajes: ${langs}`]),
    ...input.manifest.filter((l) => !l.startsWith('  ')).slice(0, 3),
    '## Carpetas',
    ...[...dirs]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .slice(0, 15)
      .map(([dir, list]) => `- ${dir === '.' ? '(raíz)' : `${dir}/`}: ${list.length} archivos`),
    ...(hubs.length === 0 ? [] : ['## Más importados', ...hubs.slice(0, 6).map((f) => `- ${f.path} (${f.importedBy})${f.descripcion === undefined ? '' : ` — ${f.descripcion}`}`)]),
    ...(input.endpoints.length === 0 ? [] : [`## Rutas: ${input.endpoints.length} (ver el mapa completo)`]),
    ...(input.tables.length === 0 ? [] : [`## Tablas SQL: ${input.tables.length} (ver el mapa completo)`]),
  ].join('\n');

  // --- mapa completo ---
  const body: string[] = [`# Mapa de ${header}`, '', 'Generado por un escaneo de patrones: encuentra la mayoría de las conexiones, no todas. Ante la duda, el código manda.', ''];
  if (input.manifest.length > 0) body.push('## Manifiestos', ...input.manifest, '');
  body.push('## Estructura', '');
  for (const [dir, list] of [...dirs].sort((a, b) => a[0].localeCompare(b[0]))) {
    body.push(`### ${dir === '.' ? '(raíz)' : `${dir}/`} (${list.length})`);
    for (const f of list) {
      const parts = [`${f.lines} líneas`];
      if (f.exports.length > 0) parts.push(`exporta ${f.exports.slice(0, MAX_EXPORTS).join(', ')}${f.exports.length > MAX_EXPORTS ? ` (+${f.exports.length - MAX_EXPORTS})` : ''}`);
      if (f.imports.length > 0) parts.push(`usa ${f.imports.slice(0, MAX_IMPORTS).join(', ')}${f.imports.length > MAX_IMPORTS ? ` (+${f.imports.length - MAX_IMPORTS})` : ''}`);
      if (f.importedBy > 0) parts.push(`lo importan ${f.importedBy}`);
      body.push(`- ${f.path} — ${f.descripcion === undefined ? '' : `${f.descripcion} — `}${parts.join(' · ')}`);
    }
    body.push('');
  }
  if (hubs.length > 0) body.push('## Archivos más importados', ...hubs.map((f) => `- ${f.path} (${f.importedBy})${f.descripcion === undefined ? '' : ` — ${f.descripcion}`}`), '');
  if (input.endpoints.length > 0) {
    body.push('## Rutas (por patrones)', ...input.endpoints.slice(0, MAX_ENDPOINTS).map((e) => `- ${e.metodo} ${e.ruta} — ${e.archivo}`));
    if (input.endpoints.length > MAX_ENDPOINTS) body.push(`- … (+${input.endpoints.length - MAX_ENDPOINTS} más)`);
    body.push('');
  }
  if (input.tables.length > 0) body.push('## Tablas SQL', ...input.tables.slice(0, MAX_ENDPOINTS).map((t) => `- ${t.nombre} — ${t.archivo}`), '');

  return { indice: clip(indice, MAX_INDEX_CHARS), mapa: clip(body.join('\n'), MAX_MAP_CHARS) };
}

/**
 * Escanea `cwd` (debe estar dentro de un repositorio git). Lanza si no lo está. `now` solo para que los tests sean
 * deterministas.
 */
export async function scanComponent(input: {
  cwd: string;
  nombre: string;
  now?: () => number;
  /** Lo descripto en el escaneo anterior: se reutiliza lo que tenga la misma huella (aunque el archivo haya cambiado de ruta). */
  descripciones?: Readonly<Record<string, FileDescription>>;
  /** Pide descripciones de los archivos que no tienen; sin esto, solo se reutilizan las anteriores. */
  describe?: (files: DescribeCandidate[]) => Promise<DescribeResult>;
}): Promise<ScanResult> {
  const { cwd, nombre } = input;
  const all = (await listRepoFiles(cwd)).filter((path) => !SKIP.test(path) && !LOCKFILES.test(path) && !MINIFIED.test(path) && !SECRET_PATH.test(path));
  const listedPaths = all.slice(0, MAX_LISTED_FILES);
  const fileSet = new Set(listedPaths);

  const infos: FileInfo[] = [];
  const endpoints: Endpoint[] = [];
  const tables: Array<{ nombre: string; archivo: string }> = [];
  let read = 0;
  for (const path of listedPaths) {
    const lang = LANG_OF[extOf(path)] ?? null;
    if (lang === null || read >= MAX_READ_FILES) {
      infos.push({ path, lang, lines: 0, exports: [], imports: [], importedBy: 0, hash: '' });
      continue;
    }
    const absolute = join(cwd, path);
    const stat = await lstat(absolute).catch(() => null);
    if (stat === null || !stat.isFile() || stat.isSymbolicLink()) continue; // enlaces y carpetas: ni se leen ni se listan
    read += 1;
    const text = stat.size > MAX_FILE_BYTES * 4 ? '' : await readHead(absolute).catch(() => '');
    const parsed = parseFile(lang, text, path);
    endpoints.push(...parsed.endpoints);
    tables.push(...parsed.tables.map((t) => ({ nombre: t, archivo: path })));
    infos.push({
      path,
      lang,
      lines: text === '' ? 0 : text.split('\n').length,
      exports: parsed.exports,
      imports: unique(parsed.imports.flatMap((spec) => resolveLocal(path, spec, fileSet) ?? [])),
      importedBy: 0,
      hash: text === '' ? '' : createHash('sha1').update(text).digest('hex').slice(0, 16),
    });
  }

  const byPath = new Map(infos.map((f) => [f.path, f]));
  for (const f of infos) for (const target of f.imports) {
    const hit = byPath.get(target);
    if (hit !== undefined && hit !== f) hit.importedBy += 1;
  }

  // Descripciones: las anteriores con la misma huella se reutilizan; lo demás (primero lo más importado) se le pide al modelo.
  const previous = input.descripciones ?? {};
  const byHash = new Map(Object.values(previous).map((d) => [d.h, d.d]));
  const descripciones: Record<string, FileDescription> = {};
  const pending: FileInfo[] = [];
  for (const f of infos) {
    if (f.hash === '' || f.lang === null || f.lang === 'sql' || f.lines < MIN_DESCRIBED_LINES) continue;
    const known = previous[f.path]?.h === f.hash ? previous[f.path]!.d : byHash.get(f.hash);
    if (known === undefined) pending.push(f);
    else {
      f.descripcion = known;
      descripciones[f.path] = { h: f.hash, d: known };
    }
  }
  let aviso: string | undefined;
  if (input.describe !== undefined && pending.length > 0) {
    pending.sort((a, b) => b.importedBy - a.importedBy || b.lines - a.lines || a.path.localeCompare(b.path));
    const result = await input.describe(pending.map((f) => ({ path: f.path, hash: f.hash })));
    aviso = result.aviso;
    for (const f of pending) {
      const d = result.descripciones.get(f.path);
      if (d === undefined) continue;
      f.descripcion = d;
      descripciones[f.path] = { h: f.hash, d };
    }
  }

  const generadaAt = input.now?.() ?? Date.now();
  const commit = await headCommit(cwd);
  const { indice, mapa } = renderMap({ nombre, commit, generadaAt, files: infos, listed: infos.length, endpoints, tables, manifest: await manifest(cwd, fileSet) });
  return { commit, archivos: infos.length, descripciones, ...(aviso === undefined ? {} : { aviso }), indice, mapa };
}
