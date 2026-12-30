// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { Toggle } from './Toggle';

function Harness({ initial = false, disabled = false }: { initial?: boolean; disabled?: boolean }) {
  const [on, setOn] = useState(initial);
  return (
    <label>
      <Toggle label="Exigir SSL" checked={on} onChange={setOn} disabled={disabled} />
      Exigir SSL
    </label>
  );
}

describe('Toggle', () => {
  it('es un interruptor accesible (role="switch" + aria-checked), no una casilla', () => {
    render(<Harness />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    const toggle = screen.getByRole('switch', { name: 'Exigir SSL' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(toggle).not.toBeChecked();
  });

  it('se activa con clic, con el texto de su etiqueta y con el teclado (Espacio y Enter)', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const toggle = screen.getByRole('switch');
    await user.click(toggle);
    expect(toggle).toBeChecked();
    await user.click(screen.getByText('Exigir SSL', { selector: 'label' }));
    expect(toggle).not.toBeChecked();
    toggle.focus();
    await user.keyboard(' ');
    expect(toggle).toBeChecked();
    await user.keyboard('{Enter}');
    expect(toggle).not.toBeChecked();
  });

  it('deshabilitado no cambia', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Toggle label="x" checked={false} onChange={onChange} disabled />);
    await user.click(screen.getByRole('switch'));
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole('switch')).toBeDisabled();
  });
});
