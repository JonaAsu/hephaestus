import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Elige una opción de un `Select` (buscador): abre el combobox por su nombre accesible y hace clic en la opción. */
export async function pickOption(user: UserEvent, combobox: string | RegExp, option: string | RegExp): Promise<void> {
  const field = await screen.findByRole('combobox', { name: combobox });
  await user.click(field);
  const list = await screen.findByRole('listbox', { name: typeof combobox === 'string' ? combobox : undefined });
  const wanted = typeof option === 'string' ? new RegExp(`^${escape(option)}`) : option;
  await user.click(await within(list).findByRole('option', { name: wanted }));
}

/** Los textos de las opciones que ofrece un `Select`, abriéndolo. */
export async function optionsOf(user: UserEvent, combobox: string | RegExp): Promise<string[]> {
  await user.click(await screen.findByRole('combobox', { name: combobox }));
  const list = await screen.findByRole('listbox');
  return within(list).getAllByRole('option').map((o) => o.textContent ?? '');
}
