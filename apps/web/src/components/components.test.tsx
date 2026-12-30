// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from './ConfirmDialog';
import { Menu } from './Menu';
import { Modal } from './Modal';

function Harness({ onClose = vi.fn() }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Abrir</button>
      {open && (
        <Modal
          title="Mi diálogo"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
        >
          <label>
            Nombre <input data-autofocus />
          </label>
          <button>Guardar</button>
        </Modal>
      )}
    </>
  );
}

describe('Modal', () => {
  it('se anuncia como diálogo modal con su título y manda el foco al campo marcado', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));

    const dialog = screen.getByRole('dialog', { name: 'Mi diálogo' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByLabelText('Nombre')).toHaveFocus();
  });

  it('Escape lo cierra y devuelve el foco a quien lo abrió', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.keyboard('{Escape}');

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Abrir' })).toHaveFocus();
  });

  it('el foco queda atrapado: Tab desde el último elemento vuelve al primero, y Shift+Tab al revés', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));

    const close = screen.getByRole('button', { name: 'Cerrar' });
    const save = screen.getByRole('button', { name: 'Guardar' });
    save.focus();
    await user.tab();
    expect(close).toHaveFocus(); // dio la vuelta al principio, no salió al resto de la página
    await user.tab({ shift: true });
    expect(save).toHaveFocus();
  });

  it('click fuera del panel lo cierra; un click dentro no', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.click(screen.getByLabelText('Nombre'));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByTestId('modal-fondo'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('arrastrar desde un campo y soltar fuera NO lo cierra (seleccionar texto no es cerrar)', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness onClose={onClose} />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.pointer([{ keys: '[MouseLeft>]', target: screen.getByLabelText('Nombre') }, { keys: '[/MouseLeft]', target: screen.getByTestId('modal-fondo') }]);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('una confirmación final no se cierra con un click fuera', async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();
    render(<ConfirmDialog title="¿Seguro?" message="Se pierde el avance." confirmLabel="Sí" onConfirm={vi.fn()} onCancel={onCancel} />);
    await user.click(screen.getByTestId('modal-fondo'));
    expect(onCancel).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('el botón de cerrar funciona', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole('button', { name: 'Abrir' }));
    await user.click(screen.getByRole('button', { name: 'Cerrar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('ConfirmDialog', () => {
  it('foco inicial en Cancelar (la opción segura) y los botones llaman a su callback', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(<ConfirmDialog title="¿Seguro?" message="Se pierde el avance." confirmLabel="Sí, empezar" onConfirm={onConfirm} onCancel={onCancel} />);

    expect(screen.getByRole('button', { name: 'Cancelar' })).toHaveFocus();
    expect(screen.getByText('Se pierde el avance.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Sí, empezar' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });
});

describe('Menu', () => {
  const items = (a = vi.fn(), b = vi.fn()) => [
    { label: 'Editar', onSelect: a },
    { label: 'Borrar', onSelect: b },
    { label: 'Deshabilitada', onSelect: vi.fn(), disabled: true },
  ];

  it('está cerrado al principio y se anuncia con aria-haspopup/aria-expanded', async () => {
    const user = userEvent.setup();
    render(<Menu label="Acciones" items={items()} />);
    const trigger = screen.getByRole('button', { name: 'Acciones' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('menu')).toBeNull();

    await user.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByRole('menuitem')).toHaveLength(3);
  });

  it('al abrir enfoca la primera opción habilitada y las flechas se mueven en círculo saltando las deshabilitadas', async () => {
    const user = userEvent.setup();
    render(<Menu label="Acciones" items={items()} />);
    await user.click(screen.getByRole('button', { name: 'Acciones' }));

    expect(screen.getByRole('menuitem', { name: 'Editar' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Borrar' })).toHaveFocus();
    await user.keyboard('{ArrowDown}'); // la deshabilitada se salta
    expect(screen.getByRole('menuitem', { name: 'Editar' })).toHaveFocus();
    await user.keyboard('{ArrowUp}');
    expect(screen.getByRole('menuitem', { name: 'Borrar' })).toHaveFocus();
  });

  it('elegir una opción la ejecuta y cierra el menú', async () => {
    const user = userEvent.setup();
    const edit = vi.fn();
    render(<Menu label="Acciones" items={items(edit)} />);
    await user.click(screen.getByRole('button', { name: 'Acciones' }));
    await user.click(screen.getByRole('menuitem', { name: 'Editar' }));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('Escape y click fuera lo cierran; Escape devuelve el foco al botón', async () => {
    const user = userEvent.setup();
    render(<Menu label="Acciones" items={items()} />);
    const trigger = screen.getByRole('button', { name: 'Acciones' });

    await user.click(trigger);
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    await user.click(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('una opción deshabilitada no se ejecuta', async () => {
    const user = userEvent.setup();
    const disabled = vi.fn();
    render(<Menu label="Acciones" items={[{ label: 'Nada', onSelect: disabled, disabled: true }, { label: 'Algo', onSelect: vi.fn() }]} />);
    await user.click(screen.getByRole('button', { name: 'Acciones' }));
    await user.click(screen.getByRole('menuitem', { name: 'Nada' }));
    expect(disabled).not.toHaveBeenCalled();
  });

  it('sin opciones no dibuja nada (una tarjeta ejecutando no muestra un menú vacío)', () => {
    const { container } = render(<Menu label="Acciones" items={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
