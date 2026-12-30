/**
 * Verifica que la interfaz esté completa en todos los idiomas:
 *   1. ningún texto visible en español queda fuera de `t()` (JSX, `placeholder`/`title`/`aria-label`/`alt`/`label` y
 *      cadenas con aspecto de frase en español);
 *   2. cada clave literal de `t()`/`plural()` tiene su traducción en cada idioma, con los mismos `{marcadores}`;
 *   3. los textos que vienen de `packages/core` (ajustes) y de `settings-groups.ts` también.
 *
 * Es una heurística pensada para que un texto nuevo no se cuele sin traducir; lo que no es texto de la interfaz se
 * deja pasar con un comentario `// i18n-ignore: motivo` en la misma línea o en la anterior.
 *
 * Uso: `pnpm i18n` (sale con error si algo falla).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { SETTING_DEFS } from '../packages/core/src/settings';
import { LANGUAGES, SOURCE_LANG, dictionaryOf, type Lang } from '../apps/web/src/i18n/core';
import { SETTINGS_TABS } from '../apps/web/src/features/settings/settings-groups';

const ROOT = new URL('..', import.meta.url).pathname;
const SRC = join(ROOT, 'apps/web/src');
const TEXT_ATTRS = new Set(['placeholder', 'title', 'aria-label', 'alt', 'label', 'aria-description']);
const FUNCTION_WORDS = /\b(de|del|la|las|el|los|un|una|para|por|con|sin|que|se|es|en|al|sus)\b/i;
const DIACRITICS = /[áéíóúñüÁÉÍÓÚÑ¿¡]/;

const problems: string[] = [];
const usedKeys = new Map<string, string>(); // clave → primer lugar donde se usa

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'i18n' || name === 'test' || name === 'node_modules' ? [] : files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) ? [path] : [];
  });
}

const isTranslateCall = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && (['t', 'plural', 'msg', 'tn'].includes(node.expression.text));

function insideTranslateCall(node: ts.Node): boolean {
  for (let current = node.parent; current !== undefined; current = current.parent) if (isTranslateCall(current)) return true;
  return false;
}

/** Una lista de clases de Tailwind (`flex items-center gap-2 text-ink-mute`) no es texto. */
function looksLikeClassList(text: string): boolean {
  const tokens = text.trim().split(/\s+/);
  return tokens.length >= 2 && tokens.filter((token) => /[-:[/]/.test(token)).length >= tokens.length / 2;
}

function looksLikeSpanishText(text: string): boolean {
  const trimmed = text.trim();
  if (!/\p{L}{2,}/u.test(trimmed) || looksLikeClassList(trimmed)) return false;
  if (DIACRITICS.test(trimmed)) return true;
  // Una frase: al menos dos palabras y alguna palabra funcional del español.
  return /\s/.test(trimmed) && /\p{L}/u.test(trimmed) && FUNCTION_WORDS.test(trimmed);
}

function ignored(lines: string[], line: number): boolean {
  return /i18n-ignore/.test(lines[line] ?? '') || /i18n-ignore/.test(lines[line - 1] ?? '');
}

for (const file of files(SRC)) {
  const source = readFileSync(file, 'utf8');
  const lines = source.split('\n');
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const where = (node: ts.Node) => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    return { line, label: `${relative(ROOT, file)}:${line + 1}` };
  };
  const flag = (node: ts.Node, why: string, text: string) => {
    const { line, label } = where(node);
    if (!ignored(lines, line)) problems.push(`${label}  ${why}: ${JSON.stringify(text.trim().slice(0, 70))}`);
  };

  const visit = (node: ts.Node): void => {
    if (isTranslateCall(node)) {
      const keyArgs = node.expression.getText(sf) === 'plural' ? node.arguments.slice(1, 3) : node.arguments.slice(0, 1);
      for (const arg of keyArgs) {
        const literals: ts.Node[] = [];
        const collect = (n: ts.Node): void => {
          if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) literals.push(n);
          else if (ts.isTemplateExpression(n)) flag(n, 'clave dinámica en t(): usá {parámetros}', n.getText(sf));
          else ts.forEachChild(n, collect);
        };
        collect(arg);
        for (const literal of literals) {
          const key = (literal as ts.StringLiteral).text;
          if (!usedKeys.has(key)) usedKeys.set(key, where(literal).label);
        }
      }
    } else if (ts.isJsxText(node)) {
      if (/\p{L}/u.test(node.text)) flag(node, 'texto JSX sin t()', node.text);
    } else if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && TEXT_ATTRS.has(node.name.text) && node.initializer !== undefined) {
      const init = node.initializer;
      const literal = ts.isStringLiteral(init) ? init : ts.isJsxExpression(init) && init.expression !== undefined && ts.isStringLiteral(init.expression) ? init.expression : null;
      if (literal !== null && /\p{L}/u.test(literal.text)) flag(literal, `atributo ${node.name.text} sin t()`, literal.text);
    } else if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) && !insideTranslateCall(node)) {
      const parent = node.parent;
      const skip =
        ts.isImportDeclaration(parent) ||
        ts.isExportDeclaration(parent) ||
        ts.isLiteralTypeNode(parent) ||
        ts.isJsxAttribute(parent) ||
        ts.isPropertyAssignment(parent) && parent.name === node ||
        ts.isElementAccessExpression(parent) ||
        ts.isCaseClause(parent) ||
        (ts.isBinaryExpression(parent) && [ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(parent.operatorToken.kind));
      if (!skip) {
        const text = ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(' ') : (node as ts.StringLiteral).text;
        if (looksLikeSpanishText(text)) flag(node, 'texto en español sin t()', text);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const placeholders = (text: string): string => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const targetLangs: Lang[] = LANGUAGES.map((l) => l.code).filter((code) => code !== SOURCE_LANG);

function requireTranslation(key: string, from: string): void {
  for (const lang of targetLangs) {
    const value = dictionaryOf(lang)[key];
    if (value === undefined) problems.push(`${from}  falta la traducción a «${lang}»: ${JSON.stringify(key.slice(0, 80))}`);
    else if (placeholders(value) !== placeholders(key)) problems.push(`${from}  «${lang}» cambia los {marcadores}: ${JSON.stringify(key.slice(0, 60))}`);
  }
}

for (const [key, from] of usedKeys) requireTranslation(key, from);

// Textos que llegan del servidor (definiciones de los ajustes) y de las pestañas de Configuración.
for (const [name, def] of Object.entries(SETTING_DEFS) as Array<[string, Record<string, unknown>]>) {
  const texts = [def['etiqueta'], def['ayuda'], def['unidad'], def['placeholder']] as unknown[];
  for (const option of (def['opciones'] as Array<{ etiqueta: string }> | undefined) ?? []) texts.push(option.etiqueta);
  const soloSi = def['soloSi'] as { motivo?: string } | undefined;
  if (soloSi?.motivo !== undefined) texts.push(soloSi.motivo);
  for (const text of texts) if (typeof text === 'string' && text !== '') requireTranslation(text, `packages/core/src/settings.ts (${name})`);
}
for (const tab of SETTINGS_TABS) {
  for (const text of [tab.titulo, tab.resumen, tab.ayuda]) requireTranslation(text, `settings-groups.ts (${tab.id})`);
  for (const group of tab.subgrupos ?? []) for (const text of [group.titulo, group.ayuda]) requireTranslation(text, `settings-groups.ts (${tab.id}/${group.id})`);
}

if (problems.length > 0) {
  console.error(`\n✗ i18n: ${problems.length} problema${problems.length === 1 ? '' : 's'}\n`);
  for (const problem of problems) console.error(`  ${problem}`);
  console.error('\nPasá el texto por t() (la clave es el texto en español) y agregá su traducción en apps/web/src/i18n/en/. Lo que no es texto de la interfaz: «// i18n-ignore: motivo».');
  process.exit(1);
}
console.log(`✔ i18n OK — ${usedKeys.size} textos usados, ${targetLangs.length} idioma${targetLangs.length === 1 ? '' : 's'} además del español`);
