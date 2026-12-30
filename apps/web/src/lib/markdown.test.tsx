// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Markdown } from './markdown';

describe('Markdown', () => {
  it('títulos, párrafos y separadores', () => {
    const { container } = render(<Markdown texto={'# Resumen\n\nTodo listo.\n\n---\n\n## Detalle'} />);
    expect(screen.getByText('Resumen')).toHaveClass('font-bold');
    expect(screen.getByText('Todo listo.')).toBeInTheDocument();
    expect(container.querySelector('hr')).toBeInTheDocument();
    expect(screen.getByText('Detalle')).toBeInTheDocument();
  });

  it('estilos en línea: negrita, cursiva, tachado, código y combinaciones', () => {
    render(<Markdown texto={'Quedó **bien**, *casi* ~~mal~~ y `npm test` con [el PR](https://x.test/pr) **[doc](https://x.test/d)**'} />);
    expect(screen.getByText('bien').tagName).toBe('STRONG');
    expect(screen.getByText('casi').tagName).toBe('EM');
    expect(screen.getByText('mal').tagName).toBe('DEL');
    expect(screen.getByText('npm test').tagName).toBe('CODE');
    expect(screen.getByRole('link', { name: 'el PR' })).toHaveAttribute('href', 'https://x.test/pr');
    // negrita alrededor de un enlace: ambos estilos
    expect(screen.getByRole('link', { name: 'doc' }).closest('strong')).not.toBeNull();
  });

  it('un enlace que no es http(s) queda como texto plano (javascript: no se vuelve <a>)', () => {
    render(<Markdown texto={'[click](javascript:alert(1))'} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/javascript:alert/)).toBeInTheDocument();
  });

  it('el HTML del agente es TEXTO, nunca elementos', () => {
    const { container } = render(<Markdown texto={'<img src=x onerror=alert(1)> y <b>crudo</b>'} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('dentro del código en línea no se interpretan otras marcas', () => {
    render(<Markdown texto={'usá `**no-negrita**` así'} />);
    expect(screen.getByText('**no-negrita**').tagName).toBe('CODE');
  });

  it('bloques de código: respetan líneas, no interpretan markdown y muestran el lenguaje', () => {
    const { container } = render(<Markdown texto={'```ts\nconst a = 1;\n// **esto no es negrita**\n```\nfuera'} />);
    const pre = container.querySelector('pre')!;
    expect(pre.textContent).toContain('const a = 1;\n// **esto no es negrita**');
    expect(pre.textContent).toContain('ts');
    expect(container.querySelector('pre strong')).toBeNull();
    expect(screen.getByText('fuera')).toBeInTheDocument();
  });

  it('un bloque de código sin cierre no se traga el render: llega hasta el final', () => {
    const { container } = render(<Markdown texto={'```\nsin cierre'} />);
    expect(container.querySelector('pre')!.textContent).toContain('sin cierre');
  });

  it('listas con viñetas y numeradas, con anidación por indentación', () => {
    const { container } = render(<Markdown texto={'- uno\n- dos\n  - dos.a\n  - dos.b\n- tres\n\n1. primero\n2. segundo'} />);
    const outer = container.querySelector('ul')!;
    expect(outer.querySelectorAll(':scope > li')).toHaveLength(3);
    expect(outer.querySelector('ul')!.textContent).toContain('dos.a');
    const ol = container.querySelector('ol')!;
    expect(ol.querySelectorAll('li')).toHaveLength(2);
    expect(ol.textContent).toContain('segundo');
  });

  it('citas con > (incluso con markdown adentro)', () => {
    const { container } = render(<Markdown texto={'> una **cita**\n> de dos líneas'} />);
    const quote = container.querySelector('blockquote')!;
    expect(quote.textContent).toContain('de dos líneas');
    expect(quote.querySelector('strong')!.textContent).toBe('cita');
  });

  it('tablas: encabezado y filas', () => {
    render(<Markdown texto={'| Archivo | Cambio |\n|---|---|\n| `a.ts` | +10 |\n| b.ts | -2 |'} />);
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Cambio' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(3);
    expect(screen.getByRole('cell', { name: 'a.ts' }).querySelector('code')).not.toBeNull();
  });

  it('líneas seguidas forman un párrafo; la línea en blanco lo corta', () => {
    const { container } = render(<Markdown texto={'una\ndos\n\ntres'} />);
    const parrafos = container.querySelectorAll('p');
    expect(parrafos[0]!.textContent).toBe('una dos');
    expect(parrafos[1]!.textContent).toBe('tres');
  });
});
