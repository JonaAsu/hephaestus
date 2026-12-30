import { Fragment, type ReactNode } from 'react';

/**
 * Render de Markdown SEGURO: construye elementos de React (nunca HTML crudo), así que lo que escribe
 * un agente jamás se interpreta como HTML/script. Cubre lo que los CLIs de agentes emiten de verdad:
 * títulos, listas anidadas, código (en línea y en bloque), negrita/cursiva/tachado, citas, tablas,
 * separadores y enlaces http(s). Lo que no entiende se muestra como texto plano: nunca se pierde nada.
 */

// --- inline ---------------------------------------------------------------------------------------

const INLINE_PATTERNS: Array<{ re: RegExp; render: (m: RegExpMatchArray, inner: ReactNode) => ReactNode }> = [
  // El código va primero: su contenido se respeta tal cual (un ** adentro no es negrita).
  { re: /`([^`]+)`/, render: (m) => <code className="rounded bg-raised px-1 py-px font-mono text-[0.9em] text-amber-soft">{m[1]}</code> },
  {
    re: /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/,
    render: (m, inner) => (
      <a href={m[2]} target="_blank" rel="noreferrer noopener" className="text-run underline decoration-run/40 underline-offset-2 hover:decoration-run">
        {inner}
      </a>
    ),
  },
  { re: /\*\*([^*]+)\*\*/, render: (_m, inner) => <strong className="font-bold text-ink">{inner}</strong> },
  { re: /\*([^*\s][^*]*)\*/, render: (_m, inner) => <em>{inner}</em> },
  { re: /(?<![\w_])_([^_\s][^_]*)_(?![\w_])/, render: (_m, inner) => <em>{inner}</em> },
  { re: /~~([^~]+)~~/, render: (_m, inner) => <del className="text-ink-mute">{inner}</del> },
];

/** Texto con estilos en línea. Busca la marca que empieza antes, la emite y sigue con el resto. */
export function inline(text: string): ReactNode {
  const parts: ReactNode[] = [];
  let rest = text;
  let key = 0;
  while (rest !== '') {
    let first: { index: number; match: RegExpMatchArray; pattern: (typeof INLINE_PATTERNS)[number] } | null = null;
    for (const pattern of INLINE_PATTERNS) {
      const match = rest.match(pattern.re);
      if (match?.index !== undefined && (first === null || match.index < first.index)) first = { index: match.index, match, pattern };
    }
    if (first === null) {
      parts.push(rest);
      break;
    }
    if (first.index > 0) parts.push(rest.slice(0, first.index));
    // El interior también se estiliza (negrita dentro de un enlace…); el código no: se muestra tal cual.
    const innerText = first.match[1] ?? '';
    const inner = first.pattern.re.source.startsWith('`') ? innerText : inline(innerText);
    parts.push(<Fragment key={key++}>{first.pattern.render(first.match, inner)}</Fragment>);
    rest = rest.slice(first.index + first.match[0].length);
  }
  return parts;
}

// --- bloques --------------------------------------------------------------------------------------

interface ListItem {
  texto: string;
  ordered: boolean;
  level: number;
}

const LIST_RE = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING_RE = /^(#{1,6})\s+(.*)$/;
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const TABLE_SEP_RE = /^\s*\|?[\s:|-]+\|?\s*$/;

const splitRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());

/** Ítems consecutivos de lista → árbol por indentación (2 espacios = un nivel). */
function renderList(items: ListItem[], key: number): ReactNode {
  const render = (level: number, from: number, to: number): ReactNode => {
    const nodes: ReactNode[] = [];
    let i = from;
    while (i < to) {
      const item = items[i]!;
      let childEnd = i + 1;
      while (childEnd < to && items[childEnd]!.level > level) childEnd += 1;
      nodes.push(
        <li key={i} className="my-0.5">
          {inline(item.texto)}
          {childEnd > i + 1 && render(level + 1, i + 1, childEnd)}
        </li>,
      );
      i = childEnd;
    }
    const first = items[from]!;
    return first.ordered ? (
      <ol className="ml-5 list-decimal marker:text-ink-mute">{nodes}</ol>
    ) : (
      <ul className="ml-5 list-disc marker:text-amber/70">{nodes}</ul>
    );
  };
  return <Fragment key={key}>{render(items[0]!.level, 0, items.length)}</Fragment>;
}

/** Markdown completo → elementos React. `texto` es SIEMPRE dato: nunca se interpreta como HTML. */
export function Markdown({ texto }: { texto: string }) {
  const lines = texto.replaceAll('\r\n', '\n').split('\n');
  const blocks: ReactNode[] = [];
  let key = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;

    if (line.trim() === '') {
      i += 1;
      continue;
    }

    const fence = line.match(/^```(\S*)\s*$/);
    if (fence) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i]!)) {
        code.push(lines[i]!);
        i += 1;
      }
      i += 1; // la valla de cierre (o el final)
      blocks.push(
        <pre key={key++} className="overflow-x-auto rounded-lg border border-line bg-panel p-3 font-mono text-xs leading-relaxed text-ink">
          {fence[1] !== '' && <span className="mb-1 block select-none text-[0.625rem] uppercase tracking-wider text-ink-mute">{fence[1]}</span>}
          <code>{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    const heading = line.match(HEADING_RE);
    if (heading) {
      const level = heading[1]!.length;
      const sizes = ['text-lg', 'text-base', 'text-[0.9375rem]', 'text-sm', 'text-sm', 'text-sm'];
      blocks.push(
        <p key={key++} className={`mt-4 font-bold text-amber-soft first:mt-0 ${sizes[level - 1]}`}>
          {inline(heading[2]!)}
        </p>,
      );
      i += 1;
      continue;
    }

    if (HR_RE.test(line)) {
      blocks.push(<hr key={key++} className="my-3 border-line" />);
      i += 1;
      continue;
    }

    if (line.trimStart().startsWith('>')) {
      const quote: string[] = [];
      while (i < lines.length && lines[i]!.trimStart().startsWith('>')) {
        quote.push(lines[i]!.trimStart().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote key={key++} className="border-l-2 border-amber/50 pl-3 text-ink-soft">
          <Markdown texto={quote.join('\n')} />
        </blockquote>,
      );
      continue;
    }

    if (LIST_RE.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length) {
        const m = lines[i]!.match(LIST_RE);
        if (!m) break;
        items.push({ texto: m[3]!, ordered: /\d/.test(m[2]!), level: Math.floor(m[1]!.length / 2) });
        i += 1;
      }
      blocks.push(renderList(items, key++));
      continue;
    }

    if (line.includes('|') && i + 1 < lines.length && lines[i + 1]!.includes('-') && TABLE_SEP_RE.test(lines[i + 1]!)) {
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes('|')) {
        rows.push(splitRow(lines[i]!));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="overflow-x-auto">
          <table className="w-auto border-collapse text-[0.8125rem]">
            <thead>
              <tr>
                {header.map((cell, c) => (
                  <th key={c} className="border border-line bg-raised px-2.5 py-1.5 text-left font-semibold text-ink">
                    {inline(cell)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, r) => (
                <tr key={r}>
                  {row.map((cell, c) => (
                    <td key={c} className="border border-line px-2.5 py-1.5 align-top text-ink-soft">
                      {inline(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Párrafo: líneas seguidas que no son ningún bloque de los de arriba.
    const para: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i]!.trim() !== '' &&
      !lines[i]!.startsWith('```') &&
      !HEADING_RE.test(lines[i]!) &&
      !HR_RE.test(lines[i]!) &&
      !LIST_RE.test(lines[i]!) &&
      !lines[i]!.trimStart().startsWith('>')
    ) {
      para.push(lines[i]!);
      i += 1;
    }
    blocks.push(<p key={key++}>{inline(para.join(' '))}</p>);
  }

  return <div className="min-w-0 space-y-2 [overflow-wrap:anywhere] text-[0.84375rem] leading-relaxed text-ink-soft">{blocks}</div>;
}
