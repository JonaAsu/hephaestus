// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SearchSelect, type SearchOption } from './SearchSelect';
import { matches, sinAcentos } from '../lib/text';

const options: SearchOption[] = [
  { id: 'p1', label: 'api-tienda', hint: 'Interno', color: '#7fb5ff' },
  { id: 'p2', label: 'calificación', hint: 'Interno', color: '#7fb5ff' },
  { id: 'p3', label: 'blog', hint: 'Personal', color: '#c9a6ff' },
];

function mount(over: Partial<React.ComponentProps<typeof SearchSelect>> = {}) {
  const onPick = vi.fn();
  render(<SearchSelect options={options} label="Vincular a un proyecto" placeholder="Vincular a proyecto…" onPick={onPick} {...over} />);
  return { onPick, user: userEvent.setup(), input: screen.getByRole('combobox', { name: 'Vincular a un proyecto' }) };
}

describe('sinAcentos / matches', () => {
  it('ignora mayúsculas y acentos en ambos lados', () => {
    expect(sinAcentos('Calificación')).toBe('calificacion');
    expect(matches('calificación', 'CALIFICACION')).toBe(true);
    expect(matches('auditoria', 'auditoría')).toBe(true);
    expect(matches('blog', 'tienda')).toBe(false);
    expect(matches('lo que sea', '  ')).toBe(true);
  });
});

describe('SearchSelect', () => {
  it('cerrado al inicio; el foco abre la lista completa con nombre y contexto', async () => {
    const { user, input } = mount();
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    const list = screen.getByRole('listbox');
    expect(within(list).getAllByRole('option')).toHaveLength(3);
    expect(within(list).getByRole('option', { name: /calificación.*Interno/ })).toBeInTheDocument();
  });

  it('escribir filtra ignorando mayúsculas y acentos, por nombre y por dominio', async () => {
    const { user, input } = mount();
    await user.type(input, 'CALIFICACION');
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    await user.clear(input);
    await user.type(input, 'personal'); // por el hint (dominio)
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /blog/ })).toBeInTheDocument();
    await user.clear(input);
    await user.type(input, 'zzz');
    expect(screen.getByText('Sin coincidencias.')).toBeInTheDocument();
    expect(within(screen.getByRole('listbox')).queryAllByRole('option')).toHaveLength(0);
  });

  it('elegir con click llama a onPick y la lista SIGUE ABIERTA, con el texto y el foco en el campo', async () => {
    const { user, input, onPick } = mount();
    await user.type(input, 'blo');
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /blog/ }));
    expect(onPick).toHaveBeenCalledExactlyOnceWith('p3');
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    expect(input).toHaveValue('blo'); // el texto buscado se conserva
    expect(input).toHaveFocus();
  });

  it('se pueden elegir varias opciones seguidas sin reabrir (click y Enter)', async () => {
    const { user, input, onPick } = mount();
    await user.click(input);
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /api-tienda/ }));
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /blog/ }));
    await user.keyboard('{Enter}'); // la activa (la que el ratón dejó marcada) también se elige con el teclado
    expect(onPick.mock.calls.map((c) => c[0])).toEqual(['p1', 'p3', 'p3']);
    expect(input).toHaveAttribute('aria-expanded', 'true');
  });

  it('solo Escape o salir del campo la cierran', async () => {
    const { user, input } = mount();
    await user.click(input);
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /blog/ }));
    expect(input).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'true');
    await user.tab();
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('teclado: ↓/↑ recorren (con vuelta) y Enter elige la activa', async () => {
    const { user, input, onPick } = mount();
    await user.click(input);
    await user.keyboard('{ArrowDown}{ArrowDown}'); // de la 1ª activa a la 3ª
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /blog/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowDown}'); // vuelta al principio
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /api-tienda/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{ArrowUp}{Enter}');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('p3');
  });

  it('Enter con la lista cerrada NO elige nada (un Enter suelto no vincula)', async () => {
    const { user, input, onPick } = mount();
    await user.click(input);
    await user.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    await user.keyboard('{Enter}');
    expect(onPick).not.toHaveBeenCalled();
  });

  it('salir del campo (blur) cierra la lista', async () => {
    const { user, input } = mount();
    await user.click(input);
    await user.tab();
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('deshabilitado no abre', async () => {
    const { user, input } = mount({ disabled: true });
    expect(input).toBeDisabled();
    await user.click(input);
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('con más de 50 coincidencias recorta y lo dice', async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, label: `proyecto-${String(i).padStart(2, '0')}` }));
    const { user, input } = mount({ options: many });
    await user.click(input);
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(50);
    expect(screen.getByText(/… y 10 más/)).toBeInTheDocument();
  });

  it('editar el texto reinicia la opción activa a la PRIMERA coincidencia', async () => {
    const { user, input, onPick } = mount();
    await user.click(input);
    await user.keyboard('{ArrowDown}'); // activa = calificación (índice 1)
    await user.type(input, 'i'); // siguen coincidiendo api-tienda y calificación: la activa debe volver a la primera
    expect(within(screen.getByRole('listbox')).getByRole('option', { name: /api-tienda/ })).toHaveAttribute('aria-selected', 'true');
    await user.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledExactlyOnceWith('p1');
  });

  describe('modo selector (con value)', () => {
    function mountSelector(value = 'p2') {
      const onPick = vi.fn();
      const onKeyDown = vi.fn();
      render(
        <div onKeyDown={onKeyDown}>
          <SearchSelect options={options} label="Proyecto" placeholder="Elegí un proyecto…" value={value} onPick={onPick} />
        </div>,
      );
      return { onPick, onKeyDown, user: userEvent.setup(), input: screen.getByRole('combobox', { name: 'Proyecto' }) };
    }

    it('cerrado muestra el nombre de la opción elegida; abierto, la lista completa (sin filtrar por ese nombre)', async () => {
      const { user, input } = mountSelector();
      expect(input).toHaveValue('calificación');
      await user.click(input);
      expect(input).toHaveValue('');
      expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(3);
    });

    it('elegir llama a onPick y CIERRA la lista', async () => {
      const { user, input, onPick } = mountSelector();
      await user.type(input, 'blo');
      await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /blog/ }));
      expect(onPick).toHaveBeenCalledExactlyOnceWith('p3');
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByRole('listbox')).toBeNull();
    });

    it('sin coincidencia con value muestra el placeholder', () => {
      const { input } = mountSelector('');
      expect(input).toHaveValue('');
      expect(input).toHaveAttribute('placeholder', 'Elegí un proyecto…');
    });

    it('Escape con la lista abierta la cierra sin propagarse (no cierra el modal que la contiene)', async () => {
      const { user, input, onKeyDown } = mountSelector();
      await user.click(input);
      await user.keyboard('{Escape}');
      expect(input).toHaveAttribute('aria-expanded', 'false');
      expect(onKeyDown).not.toHaveBeenCalled();
      await user.keyboard('{Escape}'); // ya cerrada: sí se propaga
      expect(onKeyDown).toHaveBeenCalled();
    });
  });
});
