// @vitest-environment jsdom
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultSettings } from '@aisd/core';
import { claudeAgent, codexAgent, installFakeApi, makeCard, makeSession, projectBlog, projectTienda, type FakeApi } from '../../test/fake-api';
import { renderWithClient } from '../../test/render';
import { optionsOf, pickOption } from '../../test/controls';
import { NewTaskModal } from './NewTaskModal';

let api: FakeApi;
afterEach(() => vi.unstubAllGlobals());

async function open(props: Partial<React.ComponentProps<typeof NewTaskModal>> = {}, overrides = {}) {
  api = installFakeApi(overrides);
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const view = renderWithClient(<NewTaskModal onClose={onClose} onSaved={onSaved} {...props} />);
  // Los datos del formulario (proyectos, agentes, plantillas) llegan de la API justo después de abrirlo.
  await waitFor(() => {
    const paths = api.calls.map((c) => c.path);
    for (const path of ['/api/v1/projects', '/api/v1/agents', '/api/v1/roles']) expect(paths).toContain(path);
  });
  await screen.findByRole('combobox', { name: 'Dominio' });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { ...view, onClose, onSaved };
}

type User = Awaited<ReturnType<typeof open>>['user'];
const escapar = (texto: string) => texto.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Abre el buscador `campo` (la lista queda abierta). */
const abrir = (user: User, campo: string) => user.click(screen.getByLabelText(campo));
/** Abre el buscador `campo` y elige la opción cuyo nombre empieza con `opcion`. */
const elegir = async (user: User, campo: string, opcion: string) => {
  await abrir(user, campo);
  // Espera la opción: los proyectos, agentes y plantillas llegan de la API un instante después de abrir el diálogo.
  await user.click(await within(screen.getByRole('listbox', { name: campo })).findByRole('option', { name: new RegExp(`^${escapar(opcion)}`) }));
};

const fillBasics = async (user: Awaited<ReturnType<typeof open>>['user'], titulo = 'Mi tarea') => {
  await user.type(screen.getByLabelText('Título'), titulo);
  await elegir(user, 'Proyecto', 'tienda');
};

describe('NewTaskModal — creación', () => {
  it('es un diálogo "Nueva tarea" con el foco en el título', async () => {
    await open();
    expect(screen.getByRole('dialog', { name: 'Nueva tarea' })).toBeInTheDocument();
    expect(screen.getByLabelText('Título')).toHaveFocus();
  });

  it('el dominio es un selector con buscador (como en el Tablero) que filtra los proyectos', async () => {
    const { user } = await open();
    expect(await optionsOf(user, 'Dominio')).toEqual(['Todos los dominios', 'Interno', 'Personal']);
    await user.keyboard('{Escape}');
    await elegir(user, 'Proyecto', 'blog'); // sin dominio elegido, están todos

    await pickOption(user, 'Dominio', 'Interno');
    await abrir(user, 'Proyecto');
    expect(screen.queryByRole('option', { name: /^blog/ })).toBeNull();
    expect(screen.getByRole('option', { name: /^tienda/ })).toBeInTheDocument();

    await pickOption(user, 'Dominio', 'Todos los dominios');
    await abrir(user, 'Proyecto');
    expect(screen.getByRole('option', { name: /^blog/ })).toBeInTheDocument();
  });

  it('elegir un proyecto NO acota la lista: se puede cambiar a un proyecto de otro dominio', async () => {
    const { user } = await open();
    await elegir(user, 'Proyecto', 'tienda');
    await abrir(user, 'Proyecto');
    expect(screen.getByRole('option', { name: /^blog/ })).toBeInTheDocument();
  });

  it('elegir un dominio distinto suelta el proyecto de otro dominio (y sus componentes)', async () => {
    const { user } = await open();
    await elegir(user, 'Proyecto', 'tienda');
    expect(screen.getByRole('group', { name: 'Componentes afectados' })).toBeInTheDocument();
    await pickOption(user, 'Dominio', 'Interno'); // el suyo: se conserva
    expect(screen.getByRole('group', { name: 'Componentes afectados' })).toBeInTheDocument();
    await pickOption(user, 'Dominio', 'Personal');
    expect(screen.queryByRole('group', { name: 'Componentes afectados' })).toBeNull();
  });

  it('elegir proyecto muestra sus componentes, y cambiar de proyecto limpia los elegidos', async () => {
    const { user } = await open();
    expect(screen.queryByRole('group', { name: 'Componentes afectados' })).toBeNull();

    await elegir(user, 'Proyecto', 'tienda');
    const group = screen.getByRole('group', { name: 'Componentes afectados' });
    await user.click(within(group).getByRole('switch', { name: /api-tienda/ }));
    expect(within(group).getByRole('switch', { name: /api-tienda/ })).toBeChecked();

    await elegir(user, 'Proyecto', 'blog');
    expect(within(screen.getByRole('group', { name: 'Componentes afectados' })).getByRole('switch', { name: /api-blog/ })).not.toBeChecked();
  });

  it('elegir agente carga su primer modelo y su rol por defecto; sin agente, esos campos quedan deshabilitados', async () => {
    const { user } = await open();
    expect(screen.getByLabelText('Modelo')).toBeDisabled();
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Sin plantilla'); // la plantilla se elige aunque todavía no haya agente

    await elegir(user, 'Agente', 'Claude Code');
    expect(screen.getByLabelText('Agente')).toHaveValue('Claude Code');
    expect(screen.getByLabelText('Modelo')).toHaveValue('haiku');
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Implementar');
    expect(screen.getByLabelText('Esfuerzo')).toBeEnabled();

    await elegir(user, 'Agente', 'Codex CLI');
    expect(screen.getByLabelText('Modelo')).toHaveValue('gpt-6-luna');
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Revisar'); // el rol por defecto de ese agente
  });

  it('muestra la sesión vinculada al proyecto como destino por defecto', async () => {
    const { user } = await open({}, {
      sessions: [makeSession({ sessionRef: 'vinc', titulo: 'Sesión de Tienda', vinculos: [{ bindingId: 'b', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] })],
    });
    await elegir(user, 'Proyecto', 'tienda');
    await elegir(user, 'Agente', 'Claude Code');
    expect(await screen.findByLabelText('Sesión destino')).toHaveAttribute('placeholder', 'Vinculada al proyecto: Sesión de Tienda');
    await abrir(user, 'Sesión destino');
    expect(await screen.findByRole('option', { name: /Vinculada al proyecto: Sesión de Tienda/ })).toBeInTheDocument();
  });

  describe('ejecutar en una copia (fork)', () => {
    const fork = () => screen.queryByRole('switch', { name: /Ejecutar en una copia de la sesión/ });

    it('solo aparece cuando hay una sesión elegida o vinculada al proyecto', async () => {
      const { user } = await open({}, { sessions: [makeSession({ sessionRef: 's1', titulo: 'Una', vinculos: [] })] });
      await elegir(user, 'Proyecto', 'tienda');
      await elegir(user, 'Agente', 'Claude Code');
      expect(fork()).toBeNull(); // ni elegida ni vinculada: no hay nada que copiar

      await elegir(user, 'Sesión destino', 'Una');
      expect(fork()).toBeInTheDocument();
    });

    it('también aparece si el proyecto tiene una sesión vinculada, aunque no se elija otra', async () => {
      const { user } = await open({}, {
        sessions: [makeSession({ sessionRef: 'v', vinculos: [{ bindingId: 'b', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] })],
      });
      await elegir(user, 'Proyecto', 'tienda');
      await elegir(user, 'Agente', 'Claude Code');
      expect(await screen.findByRole('switch', { name: /Ejecutar en una copia de la sesión/ })).toBeInTheDocument();
    });

    it('se envía en el paso al guardar', async () => {
      const { user, onSaved } = await open({}, { sessions: [makeSession({ sessionRef: 's1', titulo: 'Una' })] });
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Sesión destino', 'Una');
      await user.click(fork()!);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(api.writes()[0]!.body).toMatchObject({ paso: { sessionRef: 's1', fork: true } });
    });

    it('no se ofrece a un agente que no puede copiar sesiones, aunque haya una vinculada', async () => {
      const { user } = await open({}, {
        sessions: [makeSession({ agentId: 'codex', sessionRef: 'v', vinculos: [{ bindingId: 'b', projectId: 'p-tienda', proyecto: 'tienda', dominio: null }] })],
      });
      await elegir(user, 'Proyecto', 'tienda');
      await elegir(user, 'Agente', 'Codex CLI');
      await abrir(user, 'Sesión destino');
      await screen.findByRole('option', { name: /Vinculada al proyecto/ });
      expect(fork()).toBeNull();
    });

    it('al cambiar de agente se limpia (la sesión elegida ya no aplica)', async () => {
      const { user } = await open({}, { sessions: [makeSession({ sessionRef: 's1', titulo: 'Una' })] });
      await elegir(user, 'Proyecto', 'tienda');
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Sesión destino', 'Una');
      await user.click(fork()!);
      await elegir(user, 'Agente', 'Codex CLI');
      expect(fork()).toBeNull();
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Sesión destino', 'Una');
      expect(fork()).not.toBeChecked();
    });
  });

  describe('presupuesto en USD según el agente', () => {
    it('se ofrece a quien informa costos y se reemplaza por un aviso en quien no', async () => {
      const { user } = await open();
      await elegir(user, 'Agente', 'Claude Code');
      expect(screen.getByLabelText('Presupuesto máximo (USD)')).toBeInTheDocument();
      await elegir(user, 'Agente', 'Codex CLI');
      expect(screen.queryByLabelText('Presupuesto máximo (USD)')).toBeNull();
      expect(screen.getByText(/no admite un tope en USD/)).toBeInTheDocument();
    });

    it('al pasar a un agente sin costos se descarta el tope que ya estaba escrito', async () => {
      const { user, onSaved } = await open();
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await user.type(screen.getByLabelText('Presupuesto máximo (USD)'), '2');
      await elegir(user, 'Agente', 'Codex CLI');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(api.writes()[0]!.body).toMatchObject({ paso: { agentId: 'codex' } });
      expect((api.writes()[0]!.body as { paso: Record<string, unknown> }).paso).not.toHaveProperty('budgetUsd');
    });
  });

  it('«Repetir cada N días» viaja con la tarea', async () => {
    const { user, onSaved } = await open();
    await fillBasics(user);
    await user.click(screen.getByText('Más opciones: sesión, programación y presupuesto'));
    await user.type(screen.getByLabelText('Repetir cada cuántos días'), '7');
    await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.writes()[0]!.body).toMatchObject({ repetirCadaDias: 7 });
  });

  it('los criterios de aceptación viajan con la tarea; vacíos no viajan', async () => {
    const { user, onSaved } = await open();
    await fillBasics(user);
    await user.type(screen.getByLabelText('Criterios de aceptación (opcional)'), 'La masa leva.');
    await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(api.writes()[0]!.body).toMatchObject({ criterios: 'La masa leva.' });
  });

  describe('armar el pipeline: guardados y propuesta', () => {
    const guardado = {
      id: 'pl-1',
      nombre: 'Implementar y revisar',
      descripcion: '',
      updatedAt: 1,
      pasos: [
        { tipo: 'agente' as const, agentId: 'claude', rol: 'implementar', modelo: 'opus', esfuerzo: 'high', permisos: null },
        { tipo: 'revision' as const, agentId: 'codex', rol: 'revisar', modelo: 'gpt-6-luna', esfuerzo: null, permisos: null },
      ],
    };

    it('aplicar un pipeline guardado llena el agente y los pasos siguientes', async () => {
      const { user, onSaved } = await open({}, { pipelines: [guardado] });
      await fillBasics(user);
      await elegir(user, 'Pipeline guardado', 'Implementar y revisar');
      expect(screen.getByLabelText('Agente')).toHaveValue('Claude Code');
      expect(screen.getByLabelText('Agente del paso 2')).toHaveValue('Codex CLI');
      expect(screen.getByRole('switch', { name: 'Su veredicto decide (paso 2)' })).toBeChecked();

      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      const body = api.writes()[0]!.body as { pasos: Array<Record<string, unknown>> };
      expect(body.pasos).toMatchObject([{ agentId: 'claude', modelo: 'opus', esfuerzo: 'high' }, { tipo: 'revision', agentId: 'codex' }]);
    });

    it('guardar el pipeline del formulario lo manda con sus pasos y queda elegido', async () => {
      const { user } = await open();
      await fillBasics(user);
      expect(screen.getByRole('button', { name: 'Guardar este pipeline…' })).toBeDisabled(); // todavía sin agente
      await elegir(user, 'Agente', 'Claude Code');
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await user.click(screen.getByRole('button', { name: 'Guardar este pipeline…' }));
      await user.type(screen.getByLabelText('Nombre del pipeline'), 'Con revisión{Enter}');
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      const write = api.writes()[0]!;
      expect(write.path).toBe('/api/v1/pipelines');
      expect(write.body).toMatchObject({ nombre: 'Con revisión', pasos: [{ tipo: 'agente', agentId: 'claude' }, { tipo: 'revision', agentId: 'codex' }] });
      expect(await screen.findByText('Pipeline «Con revisión» guardado.')).toBeInTheDocument();
    });

    it('«Proponer pipeline» aplica la propuesta y muestra su motivo y sus avisos; no guarda nada', async () => {
      const plan = { motivo: 'Toca lógica: conviene revisarlo.', avisos: ['Paso 1: claude no tiene el modelo «x»; se usa opus.'], pasos: guardado.pasos };
      const { user } = await open({}, { pipelinePlan: plan });
      expect(screen.getByRole('button', { name: 'Proponer pipeline' })).toBeDisabled(); // sin proyecto ni texto
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Proponer pipeline' }));
      expect(await screen.findByText('Toca lógica: conviene revisarlo.')).toBeInTheDocument();
      expect(screen.getByText(/claude no tiene el modelo/)).toBeInTheDocument();
      expect(screen.getByLabelText('Agente del paso 2')).toHaveValue('Codex CLI');
      expect(api.writes()).toHaveLength(0);
      const call = api.calls.find((c) => c.path === '/api/v1/pipelines/proponer')!;
      expect(call.body).toMatchObject({ titulo: 'Mi tarea' });
    });

    it('si el motor falla, se muestra su mensaje y el formulario queda como estaba', async () => {
      const { user } = await open();
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Proponer pipeline' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('El servidor de mejora no está configurado.');
    });

    it('un pipeline guardado con un agente que ya no existe no se aplica a medias', async () => {
      const viejo = { ...guardado, pasos: [{ ...guardado.pasos[0]!, agentId: 'gemini' }] };
      const { user } = await open({}, { pipelines: [viejo] });
      await elegir(user, 'Pipeline guardado', 'Implementar y revisar');
      expect(await screen.findByText(/gemini ya no está entre los agentes configurados/)).toBeInTheDocument();
      expect(screen.getByLabelText('Agente')).not.toHaveValue('Claude Code');
    });
  });

  describe('pipeline (pasos siguientes)', () => {
    const start = async (overrides = {}) => {
      const view = await open({}, overrides);
      await fillBasics(view.user);
      await elegir(view.user, 'Agente', 'Claude Code');
      return view;
    };

    it('solo se ofrece cuando el paso 1 tiene agente', async () => {
      const { user } = await open();
      expect(screen.queryByRole('button', { name: '+ Agregar paso' })).toBeNull();
      await elegir(user, 'Agente', 'Claude Code');
      expect(screen.getByRole('button', { name: '+ Agregar paso' })).toBeInTheDocument();
    });

    it('agregar un paso propone OTRO agente y el rol "revisar" (lo habitual: implementar → revisar)', async () => {
      const { user } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      expect(screen.getByLabelText('Agente del paso 2')).toHaveValue('Codex CLI');
      expect(screen.getByLabelText('Plantilla del paso 2')).toHaveValue('Revisar');
      expect(screen.getByLabelText('Modelo del paso 2')).toHaveValue('gpt-6-luna');
    });

    it('agregar una verificación: no pide agente, muestra qué comando correría y viaja como paso de verificación', async () => {
      const conComando = { ...projectTienda, componentes: projectTienda.componentes.map((c) => (c.id === 'c-api' ? { ...c, verificacion: 'pnpm test' } : c)) };
      const { user, onSaved } = await start({ projects: [conComando, projectBlog] });
      await user.click(screen.getByRole('button', { name: '+ Agregar verificación' }));
      const paso = screen.getByRole('listitem', { name: 'Paso 2' });
      expect(within(paso).getByText('verificación')).toBeInTheDocument();
      expect(within(paso).getByText('pnpm test')).toBeInTheDocument();
      expect(screen.queryByLabelText('Agente del paso 2')).toBeNull();

      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      const body = api.writes()[0]!.body as { pasos: unknown[] };
      expect(body.pasos[1]).toEqual({ tipo: 'verificacion' });
    });

    it('un paso «revisar» arranca con el veredicto encendido y viaja como revisión; apagado, como paso común', async () => {
      const { user, onSaved } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      const veredicto = screen.getByRole('switch', { name: 'Su veredicto decide (paso 2)' });
      expect(veredicto).toBeChecked();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await user.click(screen.getByRole('switch', { name: 'Su veredicto decide (paso 3)' }));

      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      const body = api.writes()[0]!.body as { pasos: Array<Record<string, unknown>> };
      expect(body.pasos[1]).toMatchObject({ tipo: 'revision', rol: 'revisar' });
      expect(body.pasos[2]).not.toHaveProperty('tipo');
    });

    it('una verificación sin ningún comando cargado avisa dónde cargarlo', async () => {
      const { user } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar verificación' }));
      expect(within(screen.getByRole('listitem', { name: 'Paso 2' })).getByRole('status')).toHaveTextContent(/Ningún componente de la tarea tiene un comando de verificación/);
    });

    it('un paso de revisión arranca en solo lectura («Planificar»); otra plantilla vuelve a los permisos del agente', async () => {
      const codex = { ...codexAgent, permisosDefault: 'automatico' as const };
      const { user, onSaved } = await start({ agents: [claudeAgent, codex] });
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      // Caso real: Codex con «Automático» por defecto revisaba sin sandbox.
      expect(screen.getByLabelText('Permisos del paso 2')).toHaveValue('Planificar');
      await elegir(user, 'Plantilla del paso 2', 'tests');
      expect(screen.getByLabelText('Permisos del paso 2')).toHaveValue('Automático');
      await elegir(user, 'Plantilla del paso 2', 'Revisar');
      await elegir(user, 'Agente del paso 2', 'Claude Code');
      expect(screen.getByLabelText('Permisos del paso 2')).toHaveValue('Planificar');
      // Se puede cambiar a mano y eso es lo que se guarda.
      await elegir(user, 'Permisos del paso 2', 'Edición');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      const body = api.writes()[0]!.body as { pasos: Array<Record<string, unknown>> };
      expect(body.pasos[1]).toMatchObject({ agentId: 'claude', rol: 'revisar', permisos: 'edicion' });
    });

    it('un agente sin «Planificar» conserva sus permisos en un paso de revisión', async () => {
      const codex = { ...codexAgent, permisosDefault: 'automatico' as const, capacidades: { ...codexAgent.capacidades, modosPermiso: ['manual', 'automatico'] as const } };
      const { user } = await start({ agents: [claudeAgent, codex] });
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      expect(screen.getByLabelText('Permisos del paso 2')).toHaveValue('Automático');
    });

    it('cambiar el agente de un paso reinicia su modelo y esfuerzo', async () => {
      const { user } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await elegir(user, 'Esfuerzo del paso 2', 'high');
      await elegir(user, 'Agente del paso 2', 'Claude Code');
      expect(screen.getByLabelText('Modelo del paso 2')).toHaveValue('haiku');
      expect(screen.getByLabelText('Esfuerzo del paso 2')).toHaveValue('Por defecto');
    });

    it('guarda y encola un pipeline de dos pasos: manda "pasos" en orden, sin "paso"', async () => {
      const { user, onSaved } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());

      const body = api.writes()[0]!.body as { paso?: unknown; pasos: Array<Record<string, unknown>> };
      expect(body).not.toHaveProperty('paso');
      expect(body.pasos.map((p) => [p.agentId, p.rol])).toEqual([['claude', 'implementar'], ['codex', 'revisar']]);
    });

    it('reordenar y quitar pasos', async () => {
      const { user } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await elegir(user, 'Plantilla del paso 3', 'tests');
      expect(screen.getByRole('button', { name: 'Subir paso 2' })).toBeDisabled(); // el primero de los extras no sube más
      expect(screen.getByRole('button', { name: 'Bajar paso 3' })).toBeDisabled();

      await user.click(screen.getByRole('button', { name: 'Subir paso 3' }));
      expect(screen.getByLabelText('Plantilla del paso 2')).toHaveValue('tests');
      expect(screen.getByLabelText('Plantilla del paso 3')).toHaveValue('Revisar');

      await user.click(screen.getByRole('button', { name: 'Quitar paso 2' }));
      expect(screen.queryByLabelText('Plantilla del paso 3')).toBeNull();
      expect(screen.getByLabelText('Plantilla del paso 2')).toHaveValue('Revisar');
    });

    it('un paso incompleto se marca y no se llama al servidor', async () => {
      const { user, onSaved } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await elegir(user, 'Agente del paso 2', 'Agente…'); // sin agente el paso queda incompleto (el rol ya no puede quedar vacío)
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      expect(await screen.findByText('Paso 2: elegí el agente, la plantilla y el modelo.')).toBeInTheDocument();
      expect(api.writes()).toHaveLength(0);
      expect(onSaved).not.toHaveBeenCalled();
    });

    it('quitar el agente del paso 1 descarta el pipeline', async () => {
      const { user } = await start();
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await elegir(user, 'Agente', 'Sin agente');
      expect(screen.queryByLabelText('Agente del paso 2')).toBeNull();
      await elegir(user, 'Agente', 'Claude Code');
      expect(screen.queryByLabelText('Agente del paso 2')).toBeNull();
    });

    it('no deja pasar de 10 pasos', async () => {
      const { user } = await start();
      for (let i = 0; i < 9; i++) await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      expect(screen.getByRole('button', { name: '+ Agregar paso' })).toBeDisabled();
      expect(screen.getByLabelText('Agente del paso 10')).toBeInTheDocument();
    });

    it('al editar una tarea con pipeline se precarga completo y se guarda con "pasos"', async () => {
      const step = (orden: number, agentId: string, rol: string) => ({ id: `s${orden}`, orden, agentId, rol, modelo: orden === 1 ? 'opus' : 'gpt-6-luna', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const, vueltas: 0, corrigiendo: false, instrucciones: null, estado: 'pendiente' as const });
      const pipeline = makeCard({ id: 'P1', titulo: 'Con pipeline', estado: 'lista', totalPasos: 2, pasos: [step(1, 'claude', 'implementar'), step(2, 'codex', 'revisar')], paso: step(1, 'claude', 'implementar') });
      const { user, onSaved } = await open({ card: pipeline }, { board: [pipeline] });
      expect(screen.getByLabelText('Agente del paso 2')).toHaveValue('Codex CLI');
      expect(screen.getByLabelText('Plantilla del paso 2')).toHaveValue('Revisar');

      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      const body = api.writes()[0]!.body as { pasos: Array<Record<string, unknown>> };
      expect(body.pasos.map((p) => p.agentId)).toEqual(['claude', 'codex']);
    });
  });

  describe('mapa del código', () => {
    const mapa = 'Darle al agente el mapa del código';

    it('viene apagado sin el ajuste y se puede prender a mano en esa tarea', async () => {
      const { user } = await open();
      const toggle = await screen.findByRole('switch', { name: mapa });
      expect(toggle).not.toBeChecked();
      await user.click(toggle);
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).toMatchObject({ usarMapa: true });
    });

    it('con el ajuste viene marcado y se puede quitar en esa tarea', async () => {
      const { user } = await open({}, { settings: { ...defaultSettings(), mapaProyecto: true } });
      const toggle = await screen.findByRole('switch', { name: mapa });
      await waitFor(() => expect(toggle).toBeChecked());
      await user.click(toggle);
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).toMatchObject({ usarMapa: false });
    });
  });

  describe('pasos siguientes', () => {
    const nombre = 'Pedirle al agente los pasos siguientes';

    it('viene encendido por defecto y se puede apagar en esa tarea', async () => {
      const { user } = await open();
      const toggle = await screen.findByRole('switch', { name: nombre });
      await waitFor(() => expect(toggle).toBeChecked());
      await user.click(toggle);
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).toMatchObject({ pedirSugerencias: false });
    });

    it('con el ajuste apagado viene apagado', async () => {
      await open({}, { settings: { ...defaultSettings(), sugerenciasTarea: false } });
      expect(await screen.findByRole('switch', { name: nombre })).not.toBeChecked();
    });
  });

  describe('revisar antes de dar por hecha', () => {
    const revisar = 'Revisar los cambios antes de darla por hecha';

    it('una tarea nueva lo toma del ajuste y lo manda al crearla', async () => {
      const { user } = await open({}, { settings: { ...defaultSettings(), revisarCambios: true } });
      await waitFor(() => expect(screen.getByRole('switch', { name: revisar })).toBeChecked());
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).toMatchObject({ revisarCambios: true });
    });

    it('sin el ajuste viene apagado; se puede prender a mano', async () => {
      const { user } = await open();
      const toggle = await screen.findByRole('switch', { name: revisar });
      expect(toggle).not.toBeChecked();
      await user.click(toggle);
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).toMatchObject({ revisarCambios: true });
    });

    it('al editar respeta el de la tarea y no arrastra los pasos de cambios pedidos al pipeline', async () => {
      const step = (orden: number, instrucciones: string | null) => ({ id: `s${orden}`, orden, agentId: 'claude', rol: orden === 1 ? 'implementar' : 'directo', modelo: 'opus', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const, vueltas: 0, corrigiendo: false, instrucciones, estado: 'ok' as const });
      const reviewed = makeCard({ id: 'R1', titulo: 'Revisada', estado: 'revision', revisarCambios: true, totalPasos: 2, pasos: [step(1, null), step(2, 'Que diga Guardar.')], paso: step(1, null) });
      const { user, onSaved } = await open({ card: reviewed }, { board: [reviewed] });
      expect(screen.getByRole('switch', { name: revisar })).toBeChecked();
      expect(screen.queryByLabelText('Agente del paso 2')).toBeNull();
      await user.click(screen.getByRole('switch', { name: revisar }));
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(api.writes()[0]!.body).toMatchObject({ revisarCambios: false, paso: { agentId: 'claude', rol: 'implementar' } });
    });
  });

  describe('permisos del agente', () => {
    it('con un agente que declara modos, se elige y viaja en el paso; por defecto no viaja (manual)', async () => {
      const { user } = await open();
      await fillBasics(user);
      expect(screen.queryByLabelText('Permisos')).toBeNull(); // sin agente no hay selector
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Permisos', 'Automático');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));

      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect((api.writes()[0]!.body as { paso: { permisos?: string } }).paso).toMatchObject({ permisos: 'automatico' });
    });

    it('un agente sin modos declarados no ofrece el selector', async () => {
      const codex = { ...codexAgent, capacidades: { ...codexAgent.capacidades, modosPermiso: [] } };
      const { user } = await open({}, { agents: [codex] });
      await fillBasics(user);
      await elegir(user, 'Agente', 'Codex CLI');
      expect(screen.queryByLabelText('Permisos')).toBeNull();
    });

    it('al guardar sin tocar Permisos, el paso no lleva el campo', async () => {
      const { user } = await open();
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect((api.writes()[0]!.body as { paso: object }).paso).not.toHaveProperty('permisos');
    });
  });

  describe('programación', () => {
    it('la hora elegida viaja como programadaAt (epoch-ms de la hora local) y "Quitar" la borra', async () => {
      const { user } = await open();
      await fillBasics(user, 'Nocturna');
      fireEvent.change(screen.getByLabelText('Programar para'), { target: { value: '2026-11-15T22:30' } });
      expect(screen.getByRole('button', { name: 'Quitar' })).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));

      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect((api.writes()[0]!.body as { programadaAt: number }).programadaAt).toBe(new Date(2026, 10, 15, 22, 30).getTime());
    });

    it('sin hora no viaja el campo', async () => {
      const { user } = await open();
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).not.toHaveProperty('programadaAt');
    });
  });

  describe('plantillas opcionales y prompt final', () => {
    it('sin rol por defecto del agente queda «Sin plantilla»; cada rol explica qué pasa con la descripción', async () => {
      const { user } = await open({}, { agents: [{ ...claudeAgent, rolDefault: null }] });
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Sin plantilla');
      expect(screen.getByText(/recibe la descripción \(o el prompt mejorado\) tal cual/)).toBeInTheDocument();
      await elegir(user, 'Plantilla', 'Revisar');
      expect(screen.getByText(/Para pasos siguientes: trabaja sobre el resultado del paso anterior/)).toBeInTheDocument();
      await elegir(user, 'Plantilla', 'Implementar');
      expect(screen.queryByText(/Para pasos siguientes|tal cual, sin plantilla/)).toBeNull();
    });

    it('«Mejorar descripción» manda el rol del paso 1 y los de los pasos siguientes', async () => {
      const { user } = await open();
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await user.click(screen.getByRole('button', { name: '+ Agregar paso' }));
      await user.type(screen.getByLabelText(/Descripción/), 'medir el horno');
      await user.click(screen.getByRole('button', { name: 'Mejorar descripción' }));
      await waitFor(() => expect(api.find('POST', '/api/v1/prompt/mejorar')).toHaveLength(1));
      expect(api.find('POST', '/api/v1/prompt/mejorar')[0]!.body).toMatchObject({ rol: 'implementar', otrosRoles: ['revisar'] });
    });

    it('con plantilla, la vista previa en vivo muestra lo que recibe el agente y sigue a la descripción mejorada', async () => {
      const { user } = await open();
      await fillBasics(user, 'Pan');
      await elegir(user, 'Agente', 'Claude Code'); // trae «implementar»
      await user.type(screen.getByLabelText(/Descripción/), 'medir el horno');
      const panel = await screen.findByRole('region', { name: 'Lo que recibe el agente en el paso 1' });
      await waitFor(() => expect(panel).toHaveTextContent('Tarea: Pan'));
      await waitFor(() => expect(within(panel).getByText('medir el horno').tagName).toBe('MARK')); // lo propio, resaltado
      expect(screen.queryByRole('button', { name: /Ver prompt final/ })).toBeNull(); // ya no hace falta pedirla
      expect(api.writes()).toHaveLength(0); // armarla no crea nada

      await user.click(screen.getByRole('button', { name: 'Mejorar descripción' }));
      await screen.findByLabelText(/Descripción mejorada/);
      await waitFor(() => expect(panel).toHaveTextContent('MEJORADO: medir el horno'));
    });
  });

  describe('según la plantilla elegida', () => {
    it('un prompt fijo se muestra completo y oculta la descripción y la mejora; las indicaciones son opcionales', async () => {
      const { user } = await open();
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Plantilla', 'Auditoría de seguridad');
      const fijo = await screen.findByRole('region', { name: 'Lo que recibe el agente en el paso 1' });
      await waitFor(() => expect(fijo).toHaveTextContent('Auditá la seguridad del proyecto.'));
      expect(screen.getByText(/Prompt fijo: el agente recibe este texto tal cual/)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Descripción|Indicaciones/)).toBeNull();
      expect(screen.queryByRole('button', { name: /Mejorar/ })).toBeNull();
      expect(screen.queryByRole('combobox', { name: 'Usar prompt guardado' })).toBeNull(); // no es un selector aparte

      await user.click(screen.getByRole('button', { name: 'Agregar indicaciones (opcional)' }));
      await user.type(screen.getByLabelText(/Indicaciones \(opcional\)/), 'solo el módulo de pagos');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.writes()).toHaveLength(1));
      expect(api.writes()[0]!.body).toMatchObject({ descripcion: 'solo el módulo de pagos', paso: { rol: 'seguridad' } });
    });

    it('con un prompt fijo, lo ya escrito no se esconde: queda como indicaciones', async () => {
      const { user } = await open();
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await user.type(screen.getByLabelText(/Descripción/), 'el módulo de pagos');
      await elegir(user, 'Plantilla', 'Auditoría de seguridad');
      expect(screen.getByLabelText(/Indicaciones \(opcional\)/)).toHaveValue('el módulo de pagos');
    });

    it('una plantilla para empezar se ve ya completa: título, descripción y componentes reales, sin variables sueltas', async () => {
      // La «implementar» inicial, con sus componentes.
      const { user } = await open({}, { roles: [{ rol: 'implementar', titulo: 'Implementar', descripcion: '', plantilla: 'Tarea: {{titulo}}\n\n{{descripcion}}\n\nComponentes afectados:\n{{componentes}}' }] });
      await fillBasics(user); // «Mi tarea» en tienda
      await elegir(user, 'Agente', 'Claude Code'); // trae «implementar»
      await user.type(screen.getByLabelText(/Descripción · abajo ves dónde va/), 'agregar el carrito');
      const panel = await screen.findByRole('region', { name: 'Lo que recibe el agente en el paso 1' });
      await waitFor(() => expect(panel).toHaveTextContent('Tarea: Mi tarea'));
      await waitFor(() => expect(panel).toHaveTextContent('agregar el carrito'));
      expect(panel).toHaveTextContent('- api-tienda (api): /x/projects/Interno/api-tienda');
      expect(panel).not.toHaveTextContent('{{');
      expect(within(panel).getByText(/Sin componentes marcados/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Mejorar descripción' })).toBeInTheDocument();

      await user.click(within(screen.getByRole('group', { name: 'Componentes afectados' })).getByRole('switch', { name: /api-tienda/ }));
      await waitFor(() => expect(panel).not.toHaveTextContent('- tienda (front)'));
      expect(within(panel).queryByText(/Sin componentes marcados/)).toBeNull();
    });

    it('una plantilla para pasos siguientes como paso 1 explica qué pasa y sugiere usarla como paso 2', async () => {
      const { user } = await open();
      await fillBasics(user, 'Pan');
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Plantilla', 'Revisar');
      await user.type(screen.getByLabelText(/Descripción/), 'el login');
      const panel = await screen.findByRole('region', { name: 'Lo que recibe el agente en el paso 1' });
      await waitFor(() => expect(panel).toHaveTextContent('Lo que pide la tarea el login')); // al final, como pedido
      expect(panel).not.toHaveTextContent('{{handoff}}'); // en el paso 1 no hay paso anterior
      expect(within(panel).getByText(/agregala con «\+ Agregar paso»/)).toBeInTheDocument();
    });

    it('sin plantilla, la descripción es el prompt y la mejora lo convierte en uno', async () => {
      const { user } = await open();
      await fillBasics(user);
      expect(screen.getByLabelText(/Descripción · es el prompt que recibe el agente/)).toBeInTheDocument();
      expect(screen.queryByRole('region', { name: /seleccionad/ })).toBeNull();
      expect(screen.getByRole('button', { name: 'Mejorar prompt' })).toBeInTheDocument();
    });
  });

  describe('mejorar prompt (modelo local)', () => {
    it('convierte la descripción, muestra el resultado editable y guarda AMBOS textos', async () => {
      const { user } = await open();
      await fillBasics(user, 'Login');
      expect(screen.getByRole('button', { name: 'Mejorar prompt' })).toBeDisabled(); // sin descripción
      await user.type(screen.getByLabelText(/Descripción/), 'arreglar el login');
      await user.click(screen.getByRole('button', { name: 'Mejorar prompt' }));

      const mejorado = await screen.findByLabelText(/Prompt mejorado/);
      expect(mejorado).toHaveValue('MEJORADO: arreglar el login');
      expect(screen.getByLabelText(/Descripción \(original/)).toHaveValue('arreglar el login'); // el original queda a la vista

      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      await waitFor(() => expect(api.find('POST', '/api/v1/tasks')).toHaveLength(1));
      expect(api.find('POST', '/api/v1/tasks')[0]!.body).toMatchObject({ descripcion: 'arreglar el login', promptMejorado: 'MEJORADO: arreglar el login' });
    });

    it('regenerar SIEMPRE parte de la descripción original, no del prompt ya mejorado', async () => {
      const { user } = await open();
      await fillBasics(user);
      await user.type(screen.getByLabelText(/Descripción/), 'texto original');
      await user.click(screen.getByRole('button', { name: 'Mejorar prompt' }));
      await screen.findByLabelText(/Prompt mejorado/);

      await user.click(screen.getByRole('button', { name: 'Regenerar desde el original' }));
      await waitFor(() => expect(api.find('POST', '/api/v1/prompt/mejorar')).toHaveLength(2));
      const bodies = api.find('POST', '/api/v1/prompt/mejorar').map((c) => (c.body as { descripcion: string }).descripcion);
      expect(bodies).toEqual(['texto original', 'texto original']); // nunca manda el mejorado
      expect(screen.getByLabelText(/Prompt mejorado/)).toHaveValue('MEJORADO: texto original');
    });

    it('"Quitar" descarta la mejora y al editar manda null para borrarla', async () => {
      const card = makeCard({ id: 'E9', titulo: 'Con mejora', estado: 'lista', descripcion: 'orig', promptMejorado: 'MEJORADO: orig' });
      const { user } = await open({ card }, { board: [card] });
      // Su paso usa la plantilla «implementar»: lo mejorado es la descripción que va dentro de ella.
      expect(screen.getByLabelText(/Descripción mejorada/)).toHaveValue('MEJORADO: orig'); // precargado al editar

      await user.click(screen.getByRole('button', { name: 'Quitar (volver al original)' }));
      expect(screen.queryByLabelText(/Descripción mejorada/)).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      await waitFor(() => expect(api.find('PATCH', '/api/v1/tasks/E9')).toHaveLength(1));
      expect((api.find('PATCH', '/api/v1/tasks/E9')[0]!.body as { promptMejorado: null }).promptMejorado).toBeNull();
    });

    it('si el servidor local falla, el error se muestra y la descripción queda intacta', async () => {
      const { user } = await open({}, { failures: { 'POST /api/v1/prompt/mejorar': { status: 502, message: 'El servidor local de mejora (http://127.0.0.1:1234) no se pudo conectar. ¿LM Studio u Ollama está corriendo?' } } });
      await fillBasics(user);
      await user.type(screen.getByLabelText(/Descripción/), 'algo');
      await user.click(screen.getByRole('button', { name: 'Mejorar prompt' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(/LM Studio u Ollama/);
      expect(screen.getByLabelText(/Descripción/)).toHaveValue('algo');
      expect(screen.queryByLabelText(/Prompt mejorado/)).toBeNull();
    });
  });

  describe('validación', () => {
    it('"Guardar y encolar" vacío marca título, proyecto y agente, sin llamar al servidor', async () => {
      const { user, onSaved } = await open();
      await user.click(screen.getByRole('button', { name: 'Guardar y encolar' }));

      expect(screen.getByText('Escribí un título.')).toBeInTheDocument();
      expect(screen.getByText('Elegí un proyecto.')).toBeInTheDocument();
      expect(screen.getByText(/Elegí un agente para poder encolarla/)).toBeInTheDocument();
      expect(screen.getByLabelText('Título')).toHaveAttribute('aria-invalid', 'true');
      expect(api.writes()).toHaveLength(0);
      expect(onSaved).not.toHaveBeenCalled();
    });

    it('el presupuesto inválido se marca', async () => {
      const { user } = await open();
      await fillBasics(user);
      await user.type(screen.getByLabelText(/Presupuesto/), 'mucho');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
      expect(screen.getByText('Debe ser un número mayor que 0.')).toBeInTheDocument();
      expect(api.writes()).toHaveLength(0);
    });

    it('con agente elegido, el modelo vacío también se exige', async () => {
      // El selector no permite dejar el modelo vacío: solo pasa con una tarea guardada sin modelo.
      const sinModelo = makeCard({ id: 'M1', titulo: 'Sin modelo', paso: { id: 's', agentId: 'claude', rol: 'implementar', modelo: '', esfuerzo: null, sessionRef: null, budgetUsd: null, fork: false, permisos: null, tipo: 'agente' as const } });
      const { user } = await open({ card: sinModelo }, { board: [sinModelo] });
      await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
      expect(screen.getByText('Indicá el modelo.')).toBeInTheDocument();
    });
  });

  describe('guardado', () => {
    it('en Backlog sin agente: solo crea, sin transiciones y sin paso', async () => {
      const { user, onSaved } = await open();
      await fillBasics(user, 'Solo idea');
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith({}));
      const writes = api.writes();
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({ method: 'POST', path: '/api/v1/tasks', body: { projectId: 'p-tienda', titulo: 'Solo idea' } });
      expect(writes[0]!.body).not.toHaveProperty('paso');
    });

    it('en Lista: crea y la pasa a lista', async () => {
      const { user, onSaved } = await open();
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await user.click(screen.getByRole('button', { name: 'Guardar en Lista' }));

      await waitFor(() => expect(onSaved).toHaveBeenCalled());
      expect(api.writes().map((w) => [w.method, w.path, (w.body as { to?: string } | undefined)?.to])).toEqual([
        ['POST', '/api/v1/tasks', undefined],
        ['POST', '/api/v1/tasks/nueva-1/transition', 'lista'],
      ]);
    });

    it('"Guardar y encolar" crea, pasa por Lista y encola, mandando el paso completo', async () => {
      const { user, onSaved } = await open({}, { sessions: [makeSession({ sessionRef: 'elegida', titulo: 'Elegida' })] });
      await fillBasics(user, 'Hacer algo');
      await user.type(screen.getByLabelText(/Descripción/), 'Detalle del trabajo');
      await user.click(within(screen.getByRole('group', { name: 'Componentes afectados' })).getByRole('switch', { name: /api-tienda/ }));
      await elegir(user, 'Agente', 'Claude Code');
      await elegir(user, 'Esfuerzo', 'high');
      await user.type(screen.getByLabelText(/Presupuesto/), '0.75');
      await elegir(user, 'Sesión destino', 'Elegida');
      await user.click(screen.getByRole('button', { name: 'Guardar y encolar' }));

      await waitFor(() => expect(onSaved).toHaveBeenCalledWith({}));
      const writes = api.writes();
      expect(writes[0]!.body).toEqual({
        projectId: 'p-tienda',
        titulo: 'Hacer algo',
        descripcion: 'Detalle del trabajo',
        componentIds: ['c-api'],
        revisarCambios: false,
        usarMapa: false,
        pedirSugerencias: true,
        aislar: false,
        paso: { agentId: 'claude', rol: 'implementar', modelo: 'haiku', esfuerzo: 'high', sessionRef: 'elegida', budgetUsd: 0.75 },
      });
      expect(writes.slice(1).map((w) => (w.body as { to: string }).to)).toEqual(['lista', 'encolada']);
    });

    it('si falla un paso posterior (encolar), la tarea YA creada no se pierde: se avisa y se refresca', async () => {
      const { user, onSaved } = await open({}, {
        failures: { 'POST /api/v1/tasks/nueva-1/transition': { status: 400, message: 'El proyecto no tiene componentes con directorio' } },
      });
      await fillBasics(user);
      await elegir(user, 'Agente', 'Claude Code');
      await user.click(screen.getByRole('button', { name: 'Guardar y encolar' }));

      await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
      expect(onSaved.mock.calls[0]![0].aviso).toMatch(/La tarea se creó pero no se pudo encolar: El proyecto no tiene componentes/);
      expect(api.state.board).toHaveLength(1); // la tarea quedó creada
    });

    it('si el servidor rechaza la creación, el error se muestra dentro del modal y no se cierra', async () => {
      const { user, onSaved } = await open({}, { failures: { 'POST /api/v1/tasks': { status: 400, message: 'Esfuerzo "ultra" inválido para "claude"' } } });
      await fillBasics(user);
      await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Esfuerzo "ultra" inválido');
      expect(onSaved).not.toHaveBeenCalled();
      expect(screen.getByRole('dialog', { name: 'Nueva tarea' })).toBeInTheDocument();
      expect(screen.getByLabelText('Título')).toHaveValue('Mi tarea'); // no se pierde lo escrito
    });

    it('Cancelar y Escape cierran sin guardar nada', async () => {
      const { user, onClose } = await open();
      await user.click(screen.getByRole('button', { name: 'Cancelar' }));
      await user.keyboard('{Escape}');
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(api.writes()).toHaveLength(0);
    });

    it('Enter en un campo NO guarda: hay varios destinos posibles y no se adivina', async () => {
      const { user, onSaved } = await open();
      await fillBasics(user);
      await user.type(screen.getByLabelText('Título'), '{Enter}');
      expect(api.writes()).toHaveLength(0);
      expect(onSaved).not.toHaveBeenCalled();
    });
  });
});

describe('NewTaskModal — edición', () => {
  const card = () =>
    makeCard({
      id: 'E1',
      titulo: 'Original',
      descripcion: 'Descripción original',
      estado: 'lista',
      componentIds: ['c-web'],
      paso: { id: 's', agentId: 'claude', rol: 'implementar', modelo: 'opus', esfuerzo: 'high', sessionRef: null, budgetUsd: 2, fork: false, permisos: null, tipo: 'agente' as const },
    });

  it('el proyecto no se puede cambiar al editar (el servidor no lo permite): campo y dominios deshabilitados', async () => {
    await open({ card: card() }, { board: [card()] });
    expect(screen.getByLabelText('Proyecto')).toBeDisabled();
    expect(screen.getByRole('combobox', { name: 'Dominio' })).toBeDisabled();
    expect(screen.getByText(/no se puede cambiar al editar/)).toBeInTheDocument();
  });

  it('precarga todo desde la tarjeta y se llama "Editar tarea"', async () => {
    await open({ card: card() }, { board: [card()] });
    expect(screen.getByRole('dialog', { name: 'Editar tarea' })).toBeInTheDocument();
    expect(screen.getByLabelText('Título')).toHaveValue('Original');
    expect(screen.getByLabelText(/Descripción/)).toHaveValue('Descripción original');
    expect(screen.getByLabelText('Proyecto')).toHaveValue('tienda');
    expect(screen.getByLabelText('Agente')).toHaveValue('Claude Code');
    expect(screen.getByLabelText('Modelo')).toHaveValue('opus');
    expect(screen.getByLabelText('Esfuerzo')).toHaveValue('high');
    expect(screen.getByLabelText(/Presupuesto/)).toHaveValue('2');
    expect(within(screen.getByRole('group', { name: 'Componentes afectados' })).getByRole('switch', { name: /tienda front/ })).toBeChecked();
  });

  it('solo ofrece "Guardar cambios" y manda un PATCH (sin crear ni transicionar)', async () => {
    const { user, onSaved } = await open({ card: card() }, { board: [card()] });
    expect(screen.queryByRole('button', { name: 'Guardar y encolar' })).toBeNull();

    await user.clear(screen.getByLabelText('Título'));
    await user.type(screen.getByLabelText('Título'), 'Renombrada');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const writes = api.writes();
    expect(writes).toHaveLength(1);
    expect(writes[0]).toMatchObject({ method: 'PATCH', path: '/api/v1/tasks/E1' });
    expect(writes[0]!.body).toMatchObject({
      titulo: 'Renombrada',
      componentIds: ['c-web'],
      paso: { agentId: 'claude', rol: 'implementar', modelo: 'opus', esfuerzo: 'high', budgetUsd: 2 },
    });
  });

  it('quitar el agente manda paso null (la tarea queda sin agente)', async () => {
    const { user } = await open({ card: card() }, { board: [card()] });
    await elegir(user, 'Agente', 'Sin agente');
    await user.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => expect(api.writes()).toHaveLength(1));
    expect(api.writes()[0]!.body).toMatchObject({ paso: null });
  });
});

describe('NewTaskModal — valores por defecto', () => {
  const claudeConDefaults = { ...claudeAgent, modeloDefault: 'sonnet', esfuerzoDefault: 'high', permisosDefault: 'automatico' as const };

  it('con un agente por defecto llega armado y resumido en una línea; «Cambiar» muestra los campos', async () => {
    const { user } = await open({}, { agents: [claudeConDefaults, codexAgent], settings: { ...defaultSettings(), tareaAgente: 'claude' } });
    const resumen = await screen.findByRole('group', { name: 'Agente elegido' });
    expect(resumen).toHaveTextContent('Claude Code');
    expect(resumen).toHaveTextContent('sonnet');
    expect(resumen).toHaveTextContent('esfuerzo high');
    expect(resumen).toHaveTextContent('permisos: Automático');
    expect(resumen).toHaveTextContent('predeterminado');
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Implementar');
    expect(screen.queryByLabelText('Modelo')).toBeNull();
    await user.click(within(resumen).getByRole('button', { name: 'Cambiar' }));
    expect(screen.getByLabelText('Modelo')).toHaveValue('sonnet');
    expect(screen.getByText('Esta es tu configuración predeterminada para tareas nuevas.')).toBeInTheDocument();
  });

  it('se guarda directo con lo predeterminado, sin tocar el bloque del agente', async () => {
    const { user } = await open({}, { agents: [claudeConDefaults], settings: { ...defaultSettings(), tareaAgente: 'claude' } });
    await screen.findByRole('group', { name: 'Agente elegido' });
    await elegir(user, 'Proyecto', 'tienda');
    await user.type(screen.getByLabelText('Título'), 'Con defaults');
    await user.click(screen.getByRole('button', { name: 'Guardar en Backlog' }));
    await waitFor(() => expect(api.find('POST', '/api/v1/tasks')).toHaveLength(1));
    expect(api.find('POST', '/api/v1/tasks')[0]!.body).toMatchObject({ paso: { agentId: 'claude', modelo: 'sonnet', esfuerzo: 'high', permisos: 'automatico', rol: 'implementar' } });
  });

  it('«Usar como predeterminado» guarda el agente (ajuste) y su modelo, esfuerzo y permisos', async () => {
    const { user } = await open();
    await elegir(user, 'Agente', 'Codex CLI');
    await user.click(screen.getByRole('button', { name: 'Usar como predeterminado' }));
    await waitFor(() => expect(api.find('PATCH', '/api/v1/settings')).toHaveLength(1));
    expect(api.find('PATCH', '/api/v1/agents/codex')[0]!.body).toEqual({ modeloDefault: 'gpt-6-luna', esfuerzoDefault: null, permisosDefault: null });
    expect(api.find('PATCH', '/api/v1/settings')[0]!.body).toEqual({ tareaAgente: 'codex' });
  });

  it('sin agente por defecto el bloque llega abierto, para elegirlo', async () => {
    await open();
    expect(await screen.findByLabelText('Agente')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Agente elegido' })).toBeNull();
  });
});

describe('NewTaskModal — selector de plantilla', () => {
  it('agrupa sin plantilla, de paso y prompts fijos, con para qué sirve cada una', async () => {
    const { user } = await open({}, {
      roles: [
        { rol: 'implementar', titulo: 'Implementar', descripcion: 'Hace lo pedido', plantilla: 'Tarea: {{titulo}}\n\n{{descripcion}}' },
        { rol: 'horno', titulo: 'Revisar el horno', descripcion: 'Chequeo completo', plantilla: 'Revisá el horno.' },
      ],
    });
    await abrir(user, 'Plantilla');
    const list = screen.getByRole('listbox', { name: 'Plantilla' });
    expect(within(list).getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Sin plantilla', 'Para empezar una tarea', 'Prompts fijos']);
    expect(within(within(list).getByRole('group', { name: 'Prompts fijos' })).getByRole('option', { name: /Revisar el horno/ })).toHaveTextContent('Chequeo completo');
    await user.type(screen.getByRole('searchbox', { name: 'Buscar plantilla' }), 'horno{Enter}');
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Revisar el horno');
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('prompt fijo');
    await waitFor(() => expect(screen.getByRole('region', { name: 'Lo que recibe el agente en el paso 1' })).toHaveTextContent('Revisá el horno.'));
  });

  it('la plantilla elegida a mano se respeta al elegir o cambiar de agente', async () => {
    const { user } = await open();
    await elegir(user, 'Plantilla', 'Auditoría de seguridad');
    await elegir(user, 'Agente', 'Claude Code'); // su plantilla por defecto es «implementar»
    expect(screen.getByLabelText('Plantilla')).toHaveTextContent('Auditoría de seguridad');
  });

  it('Escape cierra la lista sin cerrar el diálogo', async () => {
    const { user, onClose } = await open();
    await abrir(user, 'Plantilla');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: 'Plantilla' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});
