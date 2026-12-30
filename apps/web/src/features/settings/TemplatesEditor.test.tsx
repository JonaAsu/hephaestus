// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_ROLE_TEMPLATES } from '@aisd/core';
import { claudeAgent, installFakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { kindOf, nombreProblem, suggestNombre, TemplatesEditor } from './TemplatesEditor';

afterEach(() => vi.unstubAllGlobals());

const roles = [
  { rol: 'implementar', titulo: 'Implementar', descripcion: 'Hace lo pedido', plantilla: 'Tarea: {{titulo}}' },
  { rol: 'revisar', titulo: 'Revisar', descripcion: '', plantilla: 'Revisá:\n{{handoff}}' },
  { rol: 'horno', titulo: 'Revisar el horno', descripcion: 'chequeo', plantilla: 'Revisá el horno con cuidado.' },
];

async function renderEditor(overrides = {}) {
  const api = installFakeApi({ roles, agents: [claudeAgent], ...overrides });
  const view = renderWithClient(<TemplatesEditor />);
  await screen.findByRole('rowheader', { name: /Implementar/ });
  return { ...view, api };
}

const block = (name: string) => screen.getByRole('region', { name });

describe('TemplatesEditor — dos bloques con listas', () => {
  it('separa plantillas de paso (con variables) y prompts fijos, cada uno con su «Nuevo»', async () => {
    await renderEditor();
    const paso = block('Plantillas de paso');
    const fijo = block('Prompts fijos');
    expect(within(paso).getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Implementarimplementar', 'Revisarrevisar']);
    expect(within(fijo).getAllByRole('rowheader').map((r) => r.textContent)).toEqual(['Revisar el hornohorno']);
    expect(within(paso).getByRole('button', { name: '+ Nueva plantilla de paso' })).toBeInTheDocument();
    expect(within(fijo).getByRole('button', { name: '+ Nuevo prompt fijo' })).toBeInTheDocument();
  });

  it('la lista no muestra el texto: se ve con «Ver / editar»; se marca el uso por defecto de un agente', async () => {
    await renderEditor();
    expect(screen.queryByRole('textbox')).toBeNull();
    const fila = screen.getByRole('row', { name: /Implementar/ });
    expect(within(fila).getByText('por defecto de Claude Code')).toBeInTheDocument();
    expect(within(fila).getByText('Hace lo pedido')).toBeInTheDocument();
    expect(within(fila).getByRole('button', { name: 'Eliminar Implementar' })).toBeDisabled(); // la usa un agente
  });

  it('los bloques se pliegan', async () => {
    const { user } = await renderEditor();
    const toggle = within(block('Prompts fijos')).getByRole('button', { name: /Prompts fijos/, expanded: true });
    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(within(block('Prompts fijos')).queryByRole('table')).toBeNull();
  });

  it('eliminar pide confirmación y manda DELETE', async () => {
    const { user, api } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Eliminar Revisar el horno' }));
    const dialog = screen.getByRole('dialog', { name: 'Eliminar plantilla' });
    expect(dialog).toHaveTextContent('No se puede deshacer');
    await user.click(within(dialog).getByRole('button', { name: 'Eliminar' }));
    await waitFor(() => expect(api.find('DELETE', '/api/v1/roles/horno')).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('region', { name: 'Prompts fijos' })).toHaveTextContent('No hay prompts fijos.'));
  });
});

describe('TemplatesEditor — ver / editar', () => {
  it('abre el texto en un diálogo; Guardar se habilita con un cambio y manda todo', async () => {
    const { user, api } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Ver o editar Revisar el horno' }));
    const dialog = screen.getByRole('dialog', { name: 'Editar «Revisar el horno»' });
    expect(within(dialog).getByText('horno')).toBeInTheDocument(); // el nombre no es editable
    const save = within(dialog).getByRole('button', { name: 'Guardar cambios' });
    expect(save).toBeDisabled();
    await user.type(within(dialog).getByLabelText('Texto del prompt'), ' Dos veces.');
    await user.click(save);
    await waitFor(() => expect(api.find('PUT', '/api/v1/roles/horno')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/roles/horno')[0]!.body).toEqual({ plantilla: 'Revisá el horno con cuidado. Dos veces.', titulo: 'Revisar el horno', descripcion: 'chequeo' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('«Restaurar inicial» solo en las que tienen inicial', async () => {
    const { user } = await renderEditor();
    await user.click(screen.getByRole('button', { name: 'Ver o editar Implementar' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Restaurar inicial' }));
    expect(within(dialog).getByLabelText('Plantilla')).toHaveValue(DEFAULT_ROLE_TEMPLATES['implementar']);
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    await user.click(screen.getByRole('button', { name: 'Ver o editar Revisar el horno' }));
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Restaurar inicial' })).toBeNull();
  });
});

describe('TemplatesEditor — nueva', () => {
  it('plantilla de paso: inserta variables en el cursor, sugiere el nombre y crea', async () => {
    const { user, api } = await renderEditor();
    await user.click(screen.getByRole('button', { name: '+ Nueva plantilla de paso' }));
    const dialog = screen.getByRole('dialog', { name: 'Nueva plantilla de paso' });
    await user.type(within(dialog).getByLabelText('Título'), 'Revisión del Horno');
    expect(within(dialog).getByLabelText('Nombre')).toHaveValue('revision-del-horno');
    await user.type(within(dialog).getByLabelText('Plantilla'), 'Revisá: ');
    await user.click(within(within(dialog).getByRole('group', { name: 'Insertar variable' })).getByRole('button', { name: '{{handoff}}' }));
    expect(within(dialog).getByLabelText('Plantilla')).toHaveValue('Revisá: {{handoff}}');
    expect(within(dialog).getByText(/No usa \{\{descripcion\}\}/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Crear' }));
    await waitFor(() => expect(api.find('PUT', '/api/v1/roles/revision-del-horno')).toHaveLength(1));
    expect(api.find('PUT', '/api/v1/roles/revision-del-horno')[0]!.body).toEqual({ plantilla: 'Revisá: {{handoff}}', titulo: 'Revisión del Horno', descripcion: '' });
  });

  it('prompt fijo: sin botones de variables; si el texto usa variables avisa en qué bloque queda', async () => {
    const { user } = await renderEditor();
    await user.click(screen.getByRole('button', { name: '+ Nuevo prompt fijo' }));
    const dialog = screen.getByRole('dialog', { name: 'Nuevo prompt fijo' });
    expect(within(dialog).queryByRole('group', { name: 'Insertar variable' })).toBeNull();
    await user.type(within(dialog).getByLabelText('Texto del prompt'), 'Mirá {{{{titulo}}');
    expect(within(dialog).getByRole('note')).toHaveTextContent('se va a guardar como plantilla de paso');
  });

  it('valida el nombre (formato, reservado, repetido) y Cancelar no crea nada', async () => {
    const { user, api } = await renderEditor();
    await user.click(screen.getByRole('button', { name: '+ Nuevo prompt fijo' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Nombre'), 'horno');
    expect(within(dialog).getByText(/Ya hay una plantilla/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Crear' })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancelar' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.writes()).toHaveLength(0);
  });
});

describe('nombres y tipos de plantilla', () => {
  it('suggestNombre pasa el título a kebab-case sin acentos', () => {
    expect(suggestNombre('Revisión de Seguridad!')).toBe('revision-de-seguridad');
    expect(suggestNombre('  ')).toBe('');
  });

  it('nombreProblem rechaza mayúsculas, el reservado «directo» y los repetidos', () => {
    expect(nombreProblem('', [])).toBeNull();
    expect(nombreProblem('Mal Nombre', [])).toMatch(/Solo minúsculas/);
    expect(nombreProblem('directo', [])).toMatch(/reservado/);
    expect(nombreProblem('horno', ['horno'])).toMatch(/Ya hay/);
    expect(nombreProblem('2da-revision', [])).toBeNull();
  });

  it('kindOf: con alguna variable es de paso; sin variables, prompt fijo', () => {
    expect(kindOf('{{handoff}}')).toBe('paso');
    expect(kindOf('Texto {llaves} sueltas')).toBe('fijo');
  });
});
