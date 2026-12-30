// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { Select, type SelectOption } from './Select';

const OPTIONS: SelectOption[] = [
  { value: '', label: 'Cualquiera' },
  { value: 'claude', label: 'Claude Code', hint: 'CLI' },
  { value: 'codex', label: 'Codex CLI', hint: 'CLI' },
  { value: 'ollama', label: 'Ñandú local', hint: 'API' },
];

function Harness({ disabled = false }: { disabled?: boolean }) {
  const [value, setValue] = useState('');
  return <Select label="Agente" value={value} onChange={setValue} options={OPTIONS} disabled={disabled} />;
}

describe('Select (con buscador)', () => {
  it('no es un <select> nativo: es un combobox que muestra la opción elegida y filtra al escribir', async () => {
    const user = userEvent.setup();
    const { container } = render(<Harness />);
    expect(container.querySelector('select')).toBeNull();
    const field = screen.getByRole('combobox', { name: 'Agente' });
    expect(field).toHaveValue('Cualquiera');

    await user.click(field);
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(4);
    await user.type(field, 'nandu'); // sin acentos ni mayúsculas
    expect(within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent)).toEqual(['Ñandú localAPI']);
    await user.clear(field);
    await user.type(field, 'cli'); // también busca por el contexto (hint)
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(2);
  });

  it('elige con el ratón y la lista se cierra', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Agente' });
    await user.click(field);
    await user.click(within(screen.getByRole('listbox')).getByRole('option', { name: /^Claude/ }));
    expect(field).toHaveValue('Claude Code');
    expect(screen.queryByRole('listbox')).toBeNull();

  });

  it('con el teclado: ↓/↑ recorren las opciones, Enter elige y Escape cierra sin elegir', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const field = screen.getByRole('combobox', { name: 'Agente' });
    await user.click(field); // abre con «Cualquiera» activa
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}');
    expect(field).toHaveValue('Codex CLI');
    expect(screen.queryByRole('listbox')).toBeNull();

    await user.click(field);
    expect(screen.getByRole('listbox')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(field).toHaveValue('Codex CLI'); // Escape no cambia lo elegido
  });

  it('sin coincidencias lo dice, y deshabilitado no abre', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Harness />);
    await user.type(screen.getByRole('combobox', { name: 'Agente' }), 'zzz');
    expect(screen.getByText('Sin coincidencias.')).toBeInTheDocument();
    unmount();

    render(<Harness disabled />);
    await user.click(screen.getByRole('combobox', { name: 'Agente' }));
    expect(screen.queryByRole('listbox')).toBeNull();
  });
});
