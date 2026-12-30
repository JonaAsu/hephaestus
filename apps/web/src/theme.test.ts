import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = ['paleta.css', 'index.css'].map((name) => readFileSync(resolve(import.meta.dirname, name), 'utf8')).join('\n');
const colorTokens = [...css.matchAll(/--color-([\w-]+)\s*:/g)].map((m) => m[1]!);

/**
 * En Tailwind v4 un token `--color-foo` crea utilidades `text-foo`, `bg-foo`, `border-foo`… Si `foo`
 * coincide con el nombre de una utilidad de TEXTO existente (`text-base`, `text-sm`, `text-center`…), esa
 * utilidad pasa a ser un COLOR y el estilo original desaparece sin ningún error. Pasó de verdad: un
 * `--color-base` dejó invisibles todos los títulos con `text-base` (texto oscuro sobre fondo oscuro).
 */
const TEXT_UTILITY_NAMES = [
  'xs', 'sm', 'base', 'lg', 'xl', '2xl', '3xl', '4xl', '5xl', '6xl', '7xl', '8xl', '9xl',
  'left', 'center', 'right', 'justify', 'start', 'end',
  'wrap', 'nowrap', 'balance', 'pretty', 'clip', 'ellipsis',
  'inherit', 'current', 'transparent',
];

describe('tokens de color del tema', () => {
  it('declara tokens (el parseo del CSS funciona)', () => {
    expect(colorTokens).toEqual(expect.arrayContaining(['canvas', 'panel', 'ink', 'amber']));
  });

  it.each(TEXT_UTILITY_NAMES)('ningún token se llama "%s" (chocaría con la utilidad de texto homónima)', (name) => {
    expect(colorTokens).not.toContain(name);
  });

  it('el CSS no referencia un token de color que no existe', () => {
    const used = [...css.matchAll(/var\(--color-([\w-]+)\)/g)].map((m) => m[1]!);
    for (const name of used) expect(colorTokens, `var(--color-${name})`).toContain(name);
  });
});

describe('contraste de los tres temas (WCAG AA)', () => {
  const block = (start: string): Record<string, string> => {
    const from = css.indexOf(start);
    expect(from, start).toBeGreaterThan(-1);
    return Object.fromEntries([...css.slice(from, css.indexOf('\n}', from)).matchAll(/--color-([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
  };
  const base = block('@theme static {');
  const themes = { fragua: base, claro: { ...base, ...block("[data-tema='claro'] {") }, oscuro: { ...base, ...block("[data-tema='oscuro'] {") } };
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string): number => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };

  it.each(Object.entries(themes))('%s: el texto se lee sobre cada superficie y el foco se distingue', (_name, c) => {
    const low: string[] = [];
    const check = (fg: string, bg: string, min: number): void => {
      const ratio = contrast(c[fg]!, c[bg]!);
      if (ratio < min) low.push(`${fg} sobre ${bg}: ${ratio.toFixed(2)}`);
    };
    for (const bg of ['canvas', 'panel', 'card', 'raised']) {
      for (const fg of ['ink', 'ink-soft', 'ink-mute', 'amber-text', 'ok', 'warn', 'bad', 'run', 'alta', 'lista', 'revision']) check(fg, bg, 4.5);
      check('focus', bg, 3);
    }
    for (const tone of ['ok', 'warn', 'bad', 'run']) check(tone, `${tone}-bg`, 4.5);
    check('on-amber', 'amber', 4.5);
    check('ink', 'amber-bg', 4.5);
    expect(low).toEqual([]);
  });
});
