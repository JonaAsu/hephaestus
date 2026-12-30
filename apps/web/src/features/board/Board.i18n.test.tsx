// @vitest-environment jsdom
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi, makeCard, makeRun } from '../../test/fake-api';
import { expectNoMissingTranslations, useEnglish } from '../../test/i18n';
import { renderWithClient } from '../../test/render';
import { BoardPage } from './BoardPage';
import { COLUMNS, cardActions } from './board-model';
import { NewTaskModal } from './NewTaskModal';
import { validateTaskForm, EMPTY_FORM } from './task-form';
import { t } from '../../i18n';
import { TASK_ESTADOS } from '@aisd/core/states';

beforeEach(() => {
  window.location.hash = '';
  window.localStorage.clear();
});
afterEach(() => vi.unstubAllGlobals());

async function renderBoard(cards = [makeCard()], overrides = {}) {
  installFakeApi({ board: cards, ...overrides });
  const view = renderWithClient(<BoardPage />);
  await screen.findByRole('region', { name: 'Backlog' });
  if (cards.length > 0) await screen.findByRole('article', { name: cards[0]!.titulo });
  return view;
}

describe('Board en inglés', () => {
  useEnglish();

  it('dibuja cabecera, columnas y tarjetas en inglés', async () => {
    await renderBoard([
      makeCard({ titulo: 'Queued one', estado: 'encolada', enqueuedAt: 1, totalPasos: 3 }),
      makeCard({ titulo: 'No agent', estado: 'backlog', paso: null, totalPasos: 0 }),
      makeCard({ titulo: 'Finished', estado: 'hecha', ultimoRun: makeRun() }),
      makeCard({ titulo: 'Broken', estado: 'fallida' }),
    ]);
    expect(screen.getByRole('heading', { name: 'Board' })).toBeInTheDocument();
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(
      expect.arrayContaining(['Backlog', 'Ready', 'Queued', 'Running', 'Review', 'Done', 'Failed']),
    );
    expect(screen.getByRole('button', { name: '+ New task' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change status' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Link' })).toBeDisabled();
    expect(screen.getByPlaceholderText('Search…')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Queued one' })).getByText('#1 in queue')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'Queued one' })).getByText('step 1/3')).toBeInTheDocument();
    expect(within(screen.getByRole('article', { name: 'No agent' })).getByText('no agent')).toBeInTheDocument();
    expect(within(column('Done')).getByRole('button', { name: 'Archive all' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('el estado vacío y la selección usan plurales en inglés', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'A', estado: 'lista' }), makeCard({ titulo: 'B', estado: 'lista' })]);
    await user.click(screen.getByRole('switch', { name: 'Select: A' }));
    expect(screen.getByRole('status')).toHaveTextContent('1 selected');
    await user.click(screen.getByRole('switch', { name: 'Select: B' }));
    await user.click(screen.getByRole('button', { name: 'Link' }));
    const dialog = screen.getByRole('dialog', { name: 'Link tasks' });
    expect(within(dialog).getByRole('button', { name: 'Move B up' })).toBeInTheDocument();
    expect(within(dialog).getByRole('listitem', { name: '#1: A' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Link in this order' })).toBeInTheDocument();
    expect(within(dialog).getByText(/one at a time, in this order/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('el filtro por proyecto y la vista de lista en inglés', async () => {
    const { user } = await renderBoard([
      makeCard({ titulo: 'Oven', estado: 'hecha', ultimoRun: makeRun() }),
      makeCard({ titulo: 'Pantry', estado: 'encolada', enqueuedAt: 1 }),
    ]);
    expect(screen.getByRole('combobox', { name: 'Filter by project' })).toHaveValue('All projects');
    expect(screen.getByRole('group', { name: 'Board view' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'List' }));
    const list = screen.getByRole('region', { name: 'Task list' });
    expect(within(list).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Title/), expect.stringMatching(/^Status/), 'Agent / step', 'Queue', 'Last run', expect.stringMatching(/^Updated/)]),
    );
    expect(within(screen.getByRole('row', { name: 'Oven' })).getByText('Done')).toBeInTheDocument();
    expect(within(screen.getByRole('row', { name: 'Pantry' })).getByText(/#1 in queue/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Actions for Oven' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('muestra el aviso de tablero vacío', async () => {
    await renderBoard([]);
    expect(await screen.findByText(/There are no tasks yet/)).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('el menú de cada estado ofrece sus acciones en inglés', async () => {
    for (const estado of TASK_ESTADOS) {
      const actions = cardActions(estado);
      for (const action of actions) {
        expect(t(action.etiqueta), action.etiqueta).not.toBe(action.etiqueta);
        if (action.confirmar) expect(t(action.confirmar)).not.toBe(action.confirmar);
      }
    }
    for (const column of COLUMNS) expect(t(column.titulo)).not.toBe('');
    expectNoMissingTranslations();
  });

  it('el menú de una tarjeta lista muestra Edit / Enqueue / Back to backlog', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Menu card', estado: 'lista' })]);
    await user.click(screen.getByRole('button', { name: 'Actions for Menu card' }));
    for (const name of ['Edit', 'Back to backlog', 'Enqueue']) expect(screen.getByRole('menuitem', { name })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('pedir confirmación en una fallida usa el diálogo en inglés', async () => {
    const { user } = await renderBoard([makeCard({ titulo: 'Bad one', estado: 'fallida' })]);
    await user.click(screen.getByRole('button', { name: 'Actions for Bad one' }));
    await user.click(screen.getByRole('menuitem', { name: 'Start over' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Step progress will be discarded');
    expect(within(dialog).getByRole('button', { name: 'Yes, continue' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('el cajón de la tarea habla inglés', async () => {
    const { user } = await renderBoard([
      makeCard({ id: 'D1', titulo: 'Drawer card', estado: 'hecha', relacion: { id: 'g1', orden: 1, total: 2 }, programadaAt: null, ultimoRun: makeRun() }),
    ]);
    await user.click(screen.getByRole('button', { name: 'Drawer card' }));
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('Steps')).toBeInTheDocument());
    expect(within(dialog).getByText('done')).toBeInTheDocument();
    expect(within(dialog).getByText(/Linked: runs 1 of 2/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Remove from link' })).toBeInTheDocument();
    expect(within(dialog).getByText('No description.')).toBeInTheDocument();
    expect(within(dialog).getByText('Runs')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Reopen' })).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});

const column = (name: string) => screen.getByRole('region', { name });

describe('NewTaskModal en inglés', () => {
  useEnglish();

  async function open() {
    const api = installFakeApi({});
    const view = renderWithClient(<NewTaskModal onClose={vi.fn()} onSaved={vi.fn()} />);
    // El dominio es un selector (en inglés, «Domain»); se espera a que lleguen proyectos, agentes y plantillas.
    await screen.findByRole('combobox', { name: 'Domain' });
    await waitFor(() => {
      const paths = api.calls.map((c) => c.path);
      for (const path of ['/api/v1/projects', '/api/v1/agents', '/api/v1/roles']) expect(paths).toContain(path);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    return view;
  }

  it('muestra etiquetas y botones en inglés y valida en inglés', async () => {
    const { user } = await open();
    expect(screen.getByRole('dialog', { name: 'New task' })).toBeInTheDocument();
    for (const name of ['Cancel', 'Save to Backlog', 'Save as Ready', 'Save and enqueue']) expect(screen.getByRole('button', { name })).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Improve prompt' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Save and enqueue' }));
    expect(await screen.findByText('Choose a project.')).toBeInTheDocument();
    expect(screen.getByText('Enter a title.')).toBeInTheDocument();
    expect(screen.getByText('Choose an agent so it can be enqueued.')).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('al elegir agente aparecen el selector de plantilla y la vista previa en inglés', async () => {
    const { user } = await open();
    await user.type(screen.getByLabelText('Title'), 'Hello');
    await user.click(screen.getByLabelText('Agent'));
    await user.click(within(screen.getByRole('listbox', { name: 'Agent' })).getByRole('option', { name: /^Claude Code/ }));
    expect(await screen.findByRole('region', { name: 'What the agent receives in step 1' })).toBeInTheDocument();
    await user.click(screen.getByLabelText('Template'));
    expect(within(screen.getByRole('listbox', { name: 'Template' })).getByRole('option', { name: /No template/ })).toBeInTheDocument();
    expect(screen.getByText('Next steps (pipeline)')).toBeInTheDocument();
    expect(screen.getByText('Target session')).toBeInTheDocument();
    expectNoMissingTranslations();
  });

  it('agregar pasos y permisos usa textos en inglés', async () => {
    const { user } = await open();
    await user.click(screen.getByLabelText('Agent'));
    await user.click(within(screen.getByRole('listbox', { name: 'Agent' })).getByRole('option', { name: /^Claude Code/ }));
    await user.click(screen.getByRole('button', { name: '+ Add step' }));
    const step = screen.getByRole('listitem', { name: 'Step 2' });
    expect(within(step).getByRole('button', { name: 'Move step 2 up' })).toBeInTheDocument();
    expect(within(step).getByRole('button', { name: 'Remove step 2' })).toBeInTheDocument();
    expect(screen.getByLabelText('Permissions')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Permissions'));
    expect(within(screen.getByRole('listbox', { name: 'Permissions' })).getByRole('option', { name: /Automatic/ })).toBeInTheDocument();
    expectNoMissingTranslations();
  });
});

describe('validateTaskForm en inglés', () => {
  useEnglish();

  it('los mensajes salen en inglés, con parámetros', () => {
    const errors = validateTaskForm(
      { ...EMPTY_FORM, agentId: 'claude', rol: 'r', modelo: 'm', budget: '0', programada: 'x', extras: [{ agentId: '', rol: '', modelo: '', esfuerzo: '', permisos: '' }] },
      { requireStep: true },
    );
    expect(errors.projectId).toBe('Choose a project.');
    expect(errors.budget).toBe('Must be a number greater than 0.');
    expect(errors.programada).toBe('Invalid date and time.');
    expect(errors.pasos).toBe('Step 2: choose the agent, template and model.');
    expectNoMissingTranslations();
  });
});
