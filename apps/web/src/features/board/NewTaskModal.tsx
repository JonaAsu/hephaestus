import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DIRECT_ROLE, templateUse, type BoardCard } from '@aisd/core';
import { api, ApiError, type ProjectSummary } from '../../api/client';
import { useAgents, useProjects, useRoles, useSessions, useSettings } from '../../api/hooks';
import { Modal } from '../../components/Modal';
import { Toggle } from '../../components/Toggle';
import { SearchSelect } from '../../components/SearchSelect';
import { Select } from '../../components/Select';
import { permisoOptions, PipelineEditor } from './PipelineEditor';
import { PipelineTools } from './PipelineTools';
import { t } from '../../i18n';
import { domainsOf } from '../../lib/domains';
import { roleNote } from '../../lib/roles';
import { permisoLabel, stepDefaults } from '../../lib/agent-defaults';
import { TemplatePicker } from './TemplatePicker';
import { PromptPreview } from './PromptPreview';
import { formatRelative, shortPath } from '../../lib/format';
import {
  EMPTY_FORM,
  buildTaskInput,
  fromLocalInput,
  stepsPayload,
  transitionsFor,
  validateTaskForm,
  valuesFromCard,
  type FormErrors,
  type SaveTarget,
  type TaskFormValues, repeatDays } from './task-form';

const MAX_SESSIONS = 40;
const NO_PROJECTS: ProjectSummary[] = [];
const input = 'w-full rounded-lg border bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber';
const labelClass = 'mb-1 block text-xs font-semibold text-ink-soft';
const comboBase = 'w-full rounded-lg border bg-panel px-3 py-2 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber disabled:opacity-40';

/** La tarea se creó pero un paso posterior (pasar a Lista / encolar) falló: no se debe perder el trabajo. */
class PartialSaveError extends Error {}

export interface SavedInfo {
  /** Aviso a mostrar en el tablero cuando el guardado fue parcial. */
  aviso?: string;
}

interface NewTaskModalProps {
  /** Tarjeta a editar; sin ella, se crea una tarea nueva. */
  card?: BoardCard;
  /** Proyecto sugerido al crear (p. ej. el del filtro actual). */
  defaultProjectId?: string;
  onClose: () => void;
  onSaved: (info: SavedInfo) => void;
}

export function NewTaskModal({ card, defaultProjectId, onClose, onSaved }: NewTaskModalProps) {
  const editing = card !== undefined;
  const agents = useAgents();
  const projects = useProjects();
  const roles = useRoles();

  const [values, setValues] = useState<TaskFormValues>(() => (card ? valuesFromCard(card) : { ...EMPTY_FORM, projectId: defaultProjectId ?? '' }));
  const [errors, setErrors] = useState<FormErrors>({});
  const set = <K extends keyof TaskFormValues>(key: K, value: TaskFormValues[K]) => setValues((v) => ({ ...v, [key]: value }));

  const project = projects.data?.find((p) => p.id === values.projectId);
  const [dominioElegido, setDominioElegido] = useState<string | null>(null);
  const dominios = useMemo(() => domainsOf(projects.data ?? NO_PROJECTS), [projects.data]);
  // El mismo selector con buscador del Tablero. La lista de proyectos solo se acota si la persona eligió un dominio a
  // propósito: elegir un proyecto no fija el dominio (si no, bloquearía el cambio hacia uno de otro dominio).
  const domainOptions = useMemo(
    () => [{ value: '', label: t('Todos los dominios') }, ...dominios.map((d) => ({ value: d.nombre, label: d.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: d.color }} aria-hidden="true" /> }))],
    [dominios],
  );
  const proyectosVisibles = (projects.data ?? []).filter((p) => dominioElegido === null || p.dominio?.nombre === dominioElegido);

  const agent = agents.data?.find((a) => a.id === values.agentId);
  const queryClient = useQueryClient();
  const settings = useSettings({ enabled: !editing });
  const defaultAgentId = settings.data?.valores.tareaAgente ?? '';
  // La plantilla elegida a mano se respeta al cambiar de agente (si no, cada agente trae la suya por defecto).
  const [rolTouched, setRolTouched] = useState(editing);
  // En una tarea nueva con agente por defecto, el bloque del agente se ve resumido en una línea; al editar, completo.
  const [agentOpen, setAgentOpen] = useState(editing);
  const defaultsApplied = useRef(editing);

  // Tarea nueva: se preelige el agente por defecto (Configuración → Ejecución) con su modelo, esfuerzo, permisos y plantilla.
  useEffect(() => {
    if (defaultsApplied.current || agents.data === undefined || !settings.isSuccess) return;
    defaultsApplied.current = true;
    if (settings.data?.valores.revisarCambios === true) set('revisarCambios', true);
    if (settings.data?.valores.mapaProyecto === true) set('usarMapa', true);
    if (settings.data?.valores.sugerenciasTarea === true) set('pedirSugerencias', true);
    const preferred = agents.data.find((a) => a.id === defaultAgentId);
    if (preferred !== undefined && values.agentId === '') pickAgent(preferred.id);
    else setAgentOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo una vez, cuando llegan agentes y ajustes
  }, [agents.data, settings.isSuccess]);

  const defaults = stepDefaults(agent);
  const isDefaultSetup = agent !== undefined && defaultAgentId === agent.id && values.modelo === defaults.modelo && values.esfuerzo === defaults.esfuerzo && values.permisos === defaults.permisos;
  const saveDefaults = useMutation({
    mutationFn: async () => {
      if (agent === undefined) return;
      await api.updateAgent(agent.id, {
        modeloDefault: values.modelo.trim() === '' ? null : values.modelo.trim(),
        esfuerzoDefault: values.esfuerzo === '' ? null : values.esfuerzo,
        permisosDefault: values.permisos === '' ? null : (values.permisos as NonNullable<typeof agent.permisosDefault>),
      });
      await api.updateSettings({ tareaAgente: agent.id });
    },
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: ['agents'] }), queryClient.invalidateQueries({ queryKey: ['settings'] })]);
    },
  });
  const sessions = useSessions(values.agentId);
  const recentSessions = (sessions.data ?? []).slice(0, MAX_SESSIONS);
  const linked = sessions.data?.find((s) => s.vinculos.some((v) => v.projectId === values.projectId));

  function pickAgent(agentId: string): void {
    const next = agents.data?.find((a) => a.id === agentId);
    const d = stepDefaults(next);
    setValues((v) => ({
      ...v,
      agentId,
      modelo: d.modelo,
      // Sin plantilla por defecto del agente, ninguna: la descripción llega tal cual. La elegida a mano se respeta.
      rol: agentId === '' ? (rolTouched ? v.rol : '') : rolTouched && v.rol !== '' ? v.rol : d.rol,
      esfuerzo: d.esfuerzo,
      permisos: d.permisos,
      sessionRef: '',
      fork: false,
      // Sin informe de costos no hay forma de imponer un tope en USD: se descarta el que hubiera.
      budget: next?.capacidades.reporteCosto === false ? '' : v.budget,
      // Sin agente en el paso 1 no hay pipeline.
      extras: agentId === '' ? [] : v.extras,
    }));
  }

  function pickProject(projectId: string): void {
    // Los componentes elegidos pertenecen al proyecto anterior: se limpian.
    setValues((v) => ({ ...v, projectId, componentIds: [] }));
  }

  function toggleComponent(id: string): void {
    set('componentIds', values.componentIds.includes(id) ? values.componentIds.filter((c) => c !== id) : [...values.componentIds, id]);
  }

  const save = useMutation({
    mutationFn: async (target: SaveTarget): Promise<SavedInfo> => {
      if (card) {
        const steps = stepsPayload(values);
        await api.updateTask(card.id, {
          titulo: values.titulo.trim(),
          descripcion: values.descripcion,
          componentIds: values.componentIds,
          promptMejorado: values.promptMejorado.trim() === '' ? null : values.promptMejorado.trim(),
          programadaAt: fromLocalInput(values.programada),
          revisarCambios: values.revisarCambios,
          usarMapa: values.usarMapa,
          pedirSugerencias: values.pedirSugerencias,
          aislar: values.aislar,
          criterios: values.criterios.trim(),
          repetirCadaDias: repeatDays(values),
          // Sin pasos hay que decirlo explícitamente (paso: null) para que el servidor borre los que había.
          ...('paso' in steps || 'pasos' in steps ? steps : { paso: null }),
        });
        return {};
      }
      const task = await api.createTask(buildTaskInput(values));
      try {
        for (const to of transitionsFor(target)) await api.transition(task.id, to);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw new PartialSaveError(
          target === 'encolada'
            ? t('La tarea se creó pero no se pudo encolar: {motivo}', { motivo: reason })
            : t('La tarea se creó pero no se pudo pasar a Lista: {motivo}', { motivo: reason }),
        );
      }
      return {};
    },
    onSuccess: (info) => onSaved(info),
    onError: (error) => {
      // El guardado parcial deja la tarea creada: se cierra el modal y se avisa en el tablero.
      if (error instanceof PartialSaveError) onSaved({ aviso: error.message });
    },
  });

  function submit(target: SaveTarget): void {
    const found = validateTaskForm(values, { requireStep: target === 'encolada' });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    save.mutate(target);
  }


  // Para qué sirve la plantilla del paso 1 (`templateUse`): sin plantilla la descripción es el prompt; una «para empezar»
  // la envuelve; una «para pasos siguientes» espera un paso anterior; un prompt fijo no la necesita (lo que se escriba
  // queda debajo, como indicaciones opcionales).
  const rolActual = values.rol === '' ? DIRECT_ROLE : values.rol;
  const plantilla = rolActual === DIRECT_ROLE ? null : (roles.data?.find((r) => r.rol === rolActual)?.plantilla ?? null);
  const tipoPlantilla: 'directo' | ReturnType<typeof templateUse> = plantilla === null ? 'directo' : templateUse(plantilla);
  const [indicaciones, setIndicaciones] = useState(false);
  // Con un prompt fijo la descripción se oculta, salvo que la persona pida agregar algo o ya haya texto (no se esconde nada escrito).
  const mostrarDescripcion = tipoPlantilla !== 'fijo' || indicaciones || values.descripcion.trim() !== '' || values.promptMejorado !== '';

  // Mejora de prompts: SIEMPRE parte de la descripción original (regenerar no degrada). Ambos textos se guardan.
  const improve = useMutation({
    // Con el rol del primer paso y los de los siguientes, el mejorador escribe solo lo que la plantilla no pone.
    mutationFn: () =>
      api.mejorarPrompt({
        titulo: values.titulo,
        descripcion: values.descripcion,
        ...(values.rol === '' ? {} : { rol: values.rol }),
        ...(values.extras.length === 0 ? {} : { otrosRoles: values.extras.map((s) => s.rol) }),
      }),
    onSuccess: ({ prompt }) => set('promptMejorado', prompt),
  });

  // Vista previa en vivo (con plantilla): lo que recibiría el agente en el paso 1, armado por el servidor.
  const previewInput = {
    titulo: values.titulo,
    descripcion: values.descripcion,
    promptMejorado: values.promptMejorado === '' ? null : values.promptMejorado,
    rol: rolActual,
    ...(values.projectId === '' ? {} : { projectId: values.projectId }),
    ...(values.componentIds.length === 0 ? {} : { componentIds: values.componentIds }),
    ...(values.criterios.trim() === '' ? {} : { criterios: values.criterios.trim() }),
  };
  // Lo propio se resalta en la vista previa: título, pedido y los componentes tal como los lista el prompt.
  const componentesDelPrompt = (project?.componentes ?? []).filter((c) => values.componentIds.length === 0 || values.componentIds.includes(c.id));
  const marcas = [values.titulo, values.promptMejorado || values.descripcion, ...componentesDelPrompt.map((c) => `- ${c.nombre} (${c.tipo}): ${c.cwd}`)];
  const notasVistaPrevia = [
    ...(tipoPlantilla === 'continuar' ? [t('Esta plantilla está pensada para revisar, testear o documentar lo que hizo un paso anterior. Para usarla así, dejá otra como paso 1 y agregala con «+ Agregar paso».')] : []),
    ...(plantilla?.includes('{{componentes}}') === true && project === undefined ? [t('Los componentes salen del proyecto: elegilo más abajo.')] : []),
    ...(plantilla?.includes('{{componentes}}') === true && project !== undefined && values.componentIds.length === 0 ? [t('Sin componentes marcados en «Componentes afectados», van todos los del proyecto.')] : []),
    ...(values.extras.length > 0 ? [t('Los pasos siguientes reciben además el resultado del anterior.')] : []),
  ];

  const serverError = save.error instanceof ApiError ? save.error : save.error instanceof PartialSaveError ? null : save.error;
  const fieldClass = (field: keyof FormErrors) => `${input} ${errors[field] ? 'border-bad' : 'border-line-strong'}`;
  const comboClass = (field?: keyof FormErrors) => `${comboBase} ${field && errors[field] ? 'border-bad' : 'border-line-strong'}`;
  const errorId = (field: string) => `err-${field}`;
  const sessionDefaultLabel = linked ? t('Vinculada al proyecto: {titulo}', { titulo: (linked.titulo ?? linked.sessionRef).slice(0, 40) }) : t('Sesión nueva en el directorio del proyecto');

  return (
    <Modal
      title={editing ? t('Editar tarea') : t('Nueva tarea')}
      widthClass="max-w-5xl"
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay">
            {t('Cancelar')}
          </button>
          {editing ? (
            <button type="button" disabled={save.isPending} onClick={() => submit('backlog')} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
              {save.isPending ? t('Guardando…') : t('Guardar cambios')}
            </button>
          ) : (
            <>
              <button type="button" disabled={save.isPending} onClick={() => submit('backlog')} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50">
                {t('Guardar en Backlog')}
              </button>
              <button type="button" disabled={save.isPending} onClick={() => submit('lista')} className="rounded-lg border border-amber px-4 py-2 text-sm font-semibold text-amber-soft hover:bg-amber/10 disabled:opacity-50">
                {t('Guardar en Lista')}
              </button>
              <button type="button" disabled={save.isPending} onClick={() => submit('encolada')} className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50">
                {save.isPending ? t('Guardando…') : t('Guardar y encolar')}
              </button>
            </>
          )}
        </>
      }
    >
      <form
        className="space-y-5"
        noValidate
        // Sin acción por defecto a propósito: hay varios destinos posibles (Backlog / Lista / Encolar) y un
        // Enter accidental no debe guardar ni encolar nada.
        onSubmit={(event) => event.preventDefault()}
      >
        <div>
          <label htmlFor="nt-titulo" className={labelClass}>{t('Título')}</label>
          <input
            id="nt-titulo"
            data-autofocus
            className={fieldClass('titulo')}
            value={values.titulo}
            onChange={(e) => set('titulo', e.target.value)}
            aria-invalid={errors.titulo !== undefined}
            aria-describedby={errors.titulo ? errorId('titulo') : undefined}
          />
          {errors.titulo && <p id={errorId('titulo')} className="mt-1 text-xs text-bad">{errors.titulo}</p>}
        </div>

        <div>
          <label htmlFor="nt-rol" className={labelClass}>{t('Plantilla')}</label>
          <TemplatePicker
            id="nt-rol"
            roles={roles.data ?? []}
            value={values.rol === '' ? DIRECT_ROLE : values.rol}
            invalid={errors.rol !== undefined}
            onChange={(rol) => {
              setRolTouched(true);
              set('rol', rol);
            }}
          />
          {errors.rol && <p className="mt-1 text-xs text-bad">{errors.rol}</p>}
          {roleNote(rolActual, roles.data ?? []) !== null && <p className="mt-1 text-xs text-ink-mute">{roleNote(rolActual, roles.data ?? [])}</p>}
        </div>

        <div>
          {!mostrarDescripcion && (
            <button type="button" onClick={() => setIndicaciones(true)} className="text-xs font-semibold text-ink-soft underline hover:text-ink">
              {t('Agregar indicaciones (opcional)')}
            </button>
          )}
          {mostrarDescripcion && (
          <>
          <label htmlFor="nt-desc" className={labelClass}>
            {tipoPlantilla === 'fijo'
              ? t('Indicaciones (opcional) · van debajo del prompt fijo')
              : values.promptMejorado !== ''
                ? t('Descripción (original, se conserva)')
                : tipoPlantilla === 'directo'
                  ? t('Descripción · es el prompt que recibe el agente')
                  : t('Descripción · abajo ves dónde va')}
          </label>
          <textarea id="nt-desc" rows={4} className={`${input} resize-y border-line-strong`} value={values.descripcion} onChange={(e) => set('descripcion', e.target.value)} />
          </>
          )}
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            {/* Un prompt fijo no tiene nada que mejorar; con una plantilla de paso, el mejorador escribe solo la descripción. */}
            {tipoPlantilla !== 'fijo' && (
            <button
              type="button"
              disabled={values.descripcion.trim() === '' || improve.isPending}
              onClick={() => improve.mutate()}
              className="rounded-lg border border-line-strong px-3 py-1 text-xs font-semibold text-ink-soft hover:bg-overlay disabled:cursor-not-allowed disabled:opacity-40"
              title={
                tipoPlantilla !== 'directo'
                  ? t('Reescribe solo tu descripción para que complemente la plantilla (sin repetirla), con lo elegido en Configuración → Integraciones → Mejora de prompts. Siempre parte del original.')
                  : t('Convierte la descripción en un prompt con lo elegido en Configuración → Integraciones → Mejora de prompts: un modelo local o uno de tus agentes. Siempre parte del original.')
              }
            >
              {improve.isPending
                ? t('Mejorando…')
                : values.promptMejorado !== ''
                  ? t('Regenerar desde el original')
                  : tipoPlantilla !== 'directo'
                    ? t('Mejorar descripción')
                    : t('Mejorar prompt')}
            </button>
            )}
            {improve.isError && <p role="alert" className="text-xs text-bad">{improve.error.message}</p>}
          </div>
          {values.promptMejorado !== '' && (
            <div className="mt-3">
              <div className="mb-1 flex items-center gap-2">
                <label htmlFor="nt-prompt-mejorado" className="block text-xs font-semibold text-ink-soft">
                  {tipoPlantilla !== 'directo' && tipoPlantilla !== 'fijo' ? t('Descripción mejorada · va en la plantilla (editable)') : t('Prompt mejorado · es lo que recibe el agente (editable)')}
                </label>
                <button type="button" onClick={() => set('promptMejorado', '')} className="text-xs text-ink-mute underline hover:text-ink-soft">
                  {t('Quitar (volver al original)')}
                </button>
              </div>
              <textarea
                id="nt-prompt-mejorado"
                rows={6}
                className={`${input} resize-y border-amber/40`}
                value={values.promptMejorado}
                onChange={(e) => set('promptMejorado', e.target.value)}
              />
            </div>
          )}
          {plantilla !== null && <PromptPreview input={previewInput} marcas={marcas} notas={notasVistaPrevia} />}
        </div>

        <div>
          <label htmlFor="nt-criterios" className={labelClass}>{t('Criterios de aceptación (opcional)')}</label>
          <textarea
            id="nt-criterios"
            rows={2}
            maxLength={10_000}
            className={`${input} resize-y border-line-strong`}
            placeholder={t('Qué tiene que cumplirse para darla por terminada. Uno por línea.')}
            value={values.criterios}
            onChange={(e) => set('criterios', e.target.value)}
            aria-describedby="nt-criterios-ayuda"
          />
          <p id="nt-criterios-ayuda" className="mt-1 text-xs text-ink-mute">{t('Los recibe cada agente de la tarea: el que implementa sabe cuándo terminó y el que revisa, contra qué mirar.')}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="nt-dominio" className={labelClass}>{t('Dominio')}</label>
            <Select
              id="nt-dominio"
              label={t('Dominio')}
              placeholder={t('Todos los dominios')}
              // Al editar el proyecto no cambia: se muestra su dominio, sin poder tocarlo.
              value={editing ? (project?.dominio?.nombre ?? '') : (dominioElegido ?? '')}
              disabled={editing}
              options={domainOptions}
              className={comboClass()}
              onChange={(nombre) => {
                const elegido = nombre === '' ? null : nombre;
                setDominioElegido(elegido);
                // Un proyecto de otro dominio ya no está en la lista: se suelta (con sus componentes).
                if (elegido !== null && project !== undefined && project.dominio?.nombre !== elegido) pickProject('');
              }}
            />
          </div>
          <div>
            <label htmlFor="nt-proyecto" className={labelClass}>{t('Proyecto')}</label>
            <SearchSelect
              id="nt-proyecto"
              label={t('Proyecto')}
              placeholder={t('Elegí un proyecto…')}
              value={values.projectId}
              disabled={editing}
              className={comboClass('projectId')}
              invalid={errors.projectId !== undefined}
              describedBy={errors.projectId ? errorId('projectId') : undefined}
              options={proyectosVisibles.map((p) => ({
                id: p.id,
                label: p.nombre,
                ...(p.dominio ? { hint: p.dominio.nombre, color: p.dominio.color } : {}),
              }))}
              onPick={pickProject}
            />
            {editing && <p className="mt-1 text-xs text-ink-mute">{t('El proyecto no se puede cambiar al editar; creá una tarea nueva para otro proyecto.')}</p>}
            {errors.projectId && <p id={errorId('projectId')} className="mt-1 text-xs text-bad">{errors.projectId}</p>}
          </div>
        </div>

        {project && project.componentes.length > 0 && (
          <fieldset>
            <legend className={labelClass}>{t('Componentes afectados')}</legend>
            <div className="flex flex-wrap gap-x-6 gap-y-3">
              {project.componentes.map((c) => (
                <label key={c.id} className="flex items-center gap-2.5 text-sm">
                  <Toggle label={`${c.nombre} ${c.tipo}`} size="sm" checked={values.componentIds.includes(c.id)} onChange={() => toggleComponent(c.id)} />
                  <span>
                    {c.nombre} <span className="font-mono text-[0.6875rem] text-ink-mute">{c.tipo}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <fieldset className="space-y-4 rounded-xl border border-line bg-card p-4">
          <legend className="px-1 text-xs font-semibold text-ink-soft">{t('Agente que la ejecuta')}</legend>
          {agent !== undefined && !agentOpen && errors.agentId === undefined && errors.modelo === undefined ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2" aria-label={t('Agente elegido')} role="group">
              <span className="text-sm font-semibold">{agent.nombre}</span>
              <span className="font-mono text-xs text-ink-soft">{values.modelo || '—'}</span>
              {agent.esfuerzos.length > 0 && <span className="text-xs text-ink-soft">{t('esfuerzo {nivel}', { nivel: values.esfuerzo === '' ? t('por defecto') : values.esfuerzo })}</span>}
              {(agent.capacidades.modosPermiso?.length ?? 0) > 0 && <span className="text-xs text-ink-soft">{t('permisos: {modo}', { modo: permisoLabel(values.permisos) })}</span>}
              {isDefaultSetup && <span className="rounded-full border border-line-strong px-2 text-[0.65625rem] text-ink-mute">{t('predeterminado')}</span>}
              <span className="grow" />
              <button type="button" onClick={() => setAgentOpen(true)} className="rounded-lg border border-line-strong px-3 py-1 text-xs font-semibold text-ink-soft hover:bg-panel hover:text-ink">
                {t('Cambiar')}
              </button>
            </div>
          ) : (
          <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="nt-agente" className={labelClass}>{t('Agente')}</label>
              <SearchSelect
                id="nt-agente"
                label={t('Agente')}
                placeholder={t('Sin agente (solo backlog)')}
                value={values.agentId}
                className={comboClass('agentId')}
                invalid={errors.agentId !== undefined}
                describedBy={errors.agentId ? errorId('agentId') : undefined}
                options={[{ id: '', label: t('Sin agente (solo backlog)') }, ...(agents.data ?? []).map((a) => ({ id: a.id, label: a.nombre, ...(a.conexion.disponibles.length > 1 ? { hint: a.conexion.activa === 'api' ? 'API' : 'CLI' } : {}) }))]}
                onPick={pickAgent}
              />
              {errors.agentId && <p id={errorId('agentId')} className="mt-1 text-xs text-bad">{errors.agentId}</p>}
            </div>
            <div>
              <label htmlFor="nt-modelo" className={labelClass}>{t('Modelo')}</label>
              <SearchSelect
                id="nt-modelo"
                label={t('Modelo')}
                placeholder={t('Elegí un modelo…')}
                value={values.modelo}
                className={`${comboClass('modelo')} font-mono`}
                invalid={errors.modelo !== undefined}
                disabled={values.agentId === ''}
                options={(agent?.modelos ?? []).map((m) => ({ id: m, label: m }))}
                onPick={(modelo) => set('modelo', modelo)}
              />
              {errors.modelo && <p className="mt-1 text-xs text-bad">{errors.modelo}</p>}
            </div>
            <div>
              <label htmlFor="nt-esfuerzo" className={labelClass}>{t('Esfuerzo')}</label>
              <SearchSelect
                id="nt-esfuerzo"
                label={t('Esfuerzo')}
                placeholder={t('Por defecto')}
                value={values.esfuerzo}
                className={comboClass()}
                disabled={!agent || agent.esfuerzos.length === 0}
                options={[{ id: '', label: t('Por defecto') }, ...(agent?.esfuerzos ?? []).map((level) => ({ id: level, label: level }))]}
                onPick={(esfuerzo) => set('esfuerzo', esfuerzo)}
              />
            </div>
            {(agent?.capacidades.modosPermiso?.length ?? 0) > 0 && (
              <div>
                <label htmlFor="nt-permisos" className={labelClass}>{t('Permisos')}</label>
                <SearchSelect
                  id="nt-permisos"
                  label={t('Permisos')}
                  placeholder={t('Manual (preguntar)')}
                  value={values.permisos}
                  className={comboClass()}
                  options={permisoOptions(agent!.capacidades.modosPermiso!)}
                  onPick={(permisos) => set('permisos', permisos)}
                />
              </div>
            )}
          </div>
          {agent !== undefined && !editing && (
            <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3 text-xs">
              {isDefaultSetup ? (
                <span className="text-ink-mute">{t('Esta es tu configuración predeterminada para tareas nuevas.')}</span>
              ) : (
                <>
                  <button type="button" disabled={saveDefaults.isPending} onClick={() => saveDefaults.mutate()} className="rounded-lg border border-amber/60 px-3 py-1 font-semibold text-amber-soft hover:bg-amber/10 disabled:opacity-50">
                    {saveDefaults.isPending ? t('Guardando…') : t('Usar como predeterminado')}
                  </button>
                  <span className="text-ink-mute">{t('Las próximas tareas arrancan con este agente, modelo, esfuerzo y permisos (se cambian en Agentes).')}</span>
                </>
              )}
              {saveDefaults.isSuccess && isDefaultSetup && <span role="status" className="text-ok">{t('Guardado como predeterminado.')}</span>}
              {saveDefaults.isError && <span role="alert" className="text-bad">{saveDefaults.error.message}</span>}
            </div>
          )}
          </>
          )}

          <label className="flex items-start gap-3 text-sm">
            <Toggle label={t('Revisar los cambios antes de darla por hecha')} size="sm" className="mt-0.5" checked={values.revisarCambios} onChange={(checked) => set('revisarCambios', checked)} />
            <span>
              {t('Revisar los cambios antes de darla por hecha')}
              <span className="block text-xs text-ink-mute">{t('Si cambia archivos, al terminar queda en Revisión con los diffs para aprobarla o pedir cambios.')}</span>
            </span>
          </label>

          <label className="flex items-start gap-3 text-sm">
            <Toggle label={t('Darle al agente el mapa del código')} size="sm" className="mt-0.5" checked={values.usarMapa} onChange={(checked) => set('usarMapa', checked)} />
            <span>
              {t('Darle al agente el mapa del código')}
              <span className="block text-xs text-ink-mute">{t('Una sesión nueva recibe un índice de los archivos del proyecto y la ruta del mapa completo. Quitalo en tareas chicas de un solo archivo.')}</span>
            </span>
          </label>

          <label className="flex items-start gap-3 text-sm">
            <Toggle label={t('Aislar en una copia de trabajo')} size="sm" className="mt-0.5" checked={values.aislar} onChange={(checked) => set('aislar', checked)} />
            <span>
              {t('Aislar en una copia de trabajo')}
              <span className="block text-xs text-ink-mute">{t('El agente trabaja en una copia propia del repositorio (git worktree), en una sesión nueva. La carpeta del proyecto no cambia hasta que apliques los cambios, y puede correr a la par de otras tareas del proyecto.')}</span>
            </span>
          </label>

          <label className="flex items-start gap-3 text-sm">
            <Toggle label={t('Pedirle al agente los pasos siguientes')} size="sm" className="mt-0.5" checked={values.pedirSugerencias} onChange={(checked) => set('pedirSugerencias', checked)} />
            <span>
              {t('Pedirle al agente los pasos siguientes')}
              <span className="block text-xs text-ink-mute">{t('Si ve algo más para hacer lo propone aparte, y desde su respuesta lo podés crear en el backlog. Nada se crea solo.')}</span>
            </span>
          </label>

          <details className="group rounded-lg border border-line bg-panel" open={values.sessionRef !== '' || values.programada !== '' || values.repetir !== '' || values.budget !== '' || values.fork}>
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-ink-soft select-none hover:text-ink">{t('Más opciones: sesión, programación y presupuesto')}</summary>
            <div className="space-y-4 border-t border-line p-3">
          <div>
            <label htmlFor="nt-sesion" className={labelClass}>{t('Sesión destino')}</label>
            <SearchSelect
              id="nt-sesion"
              label={t('Sesión destino')}
              placeholder={sessionDefaultLabel}
              value={values.sessionRef}
              className={`${comboClass()} font-mono`}
              disabled={values.agentId === ''}
              options={[
                { id: '', label: sessionDefaultLabel },
                ...recentSessions.map((s) => ({
                  id: s.sessionRef,
                  label: (s.titulo ?? s.sessionRef).slice(0, 40),
                  hint: `${shortPath(s.cwd)} · ${formatRelative(s.ultimaActividad)}`,
                })),
              ]}
              onPick={(sessionRef) => set('sessionRef', sessionRef)}
            />
            <p className="mt-1 text-xs text-ink-mute">{t('Por defecto se usa la sesión vinculada al proyecto; si no hay, se crea una nueva y queda vinculada.')}</p>
            {agent?.capacidades.fork === true && (values.sessionRef !== '' || linked) && (
              <label className="mt-3 flex items-start gap-3 text-sm">
                <Toggle label={t('Ejecutar en una copia de la sesión (fork)')} size="sm" className="mt-0.5" checked={values.fork} onChange={(checked) => set('fork', checked)} />
                <span>
                  {t('Ejecutar en una copia de la sesión (fork)')}
                  <span className="block text-xs text-ink-mute">
                    {t('Hereda todo el contexto pero escribe en una sesión nueva, sin tocar la original. Úsalo si la sesión está abierta en una terminal o en el editor.')}
                  </span>
                </span>
              </label>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="nt-programada" className={labelClass}>{t('Programar para')}</label>
              <input
                id="nt-programada"
                type="datetime-local"
                value={values.programada}
                onChange={(e) => set('programada', e.target.value)}
                aria-invalid={errors.programada !== undefined}
                className={fieldClass('programada')}
              />
              {values.programada !== '' && (
                <button type="button" onClick={() => set('programada', '')} className="ml-2 text-xs text-ink-mute underline hover:text-ink-soft">
                  {t('Quitar')}
                </button>
              )}
              {errors.programada && <p className="mt-1 text-xs text-bad">{errors.programada}</p>}
              <div className="mt-3">
                <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm">
                  {t('Repetir cada')}
                  <input
                    type="number"
                    min={1}
                    max={365}
                    aria-label={t('Repetir cada cuántos días')}
                    aria-invalid={errors.repetir !== undefined}
                    placeholder="—"
                    value={values.repetir}
                    onChange={(e) => set('repetir', e.target.value)}
                    className={`${fieldClass('repetir').replace('w-full ', '')} w-16 text-center font-mono [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none`}
                  />
                  {t('días')}
                </span>
                <p className="mt-1 text-xs text-ink-mute">{t('Al terminar deja programada la próxima (una tarea nueva, en Lista), contando desde la hora programada. Vacío = no se repite.')}</p>
                {errors.repetir && <p className="mt-1 text-xs text-bad">{errors.repetir}</p>}
              </div>
              <p className="mt-1 text-xs text-ink-mute">{t('Al llegar la hora se encola sola (si está en Lista); encolada antes, espera su hora sin frenar a las demás.')}</p>
            </div>
            {agent?.capacidades.reporteCosto === false ? (
              <p className="self-end text-xs text-ink-mute">{t('{agente} no informa su costo mientras corre, así que no admite un tope en USD: el único tope es el tiempo máximo por run (Configuración).', { agente: agent.nombre })}</p>
            ) : (
            <div>
              <label htmlFor="nt-budget" className={labelClass}>{t('Presupuesto máximo (USD)')}</label>
              <input
                id="nt-budget"
                inputMode="decimal"
                placeholder={t('sin tope')}
                className={`${fieldClass('budget')} font-mono`}
                value={values.budget}
                onChange={(e) => set('budget', e.target.value)}
                aria-invalid={errors.budget !== undefined}
              />
              {errors.budget && <p className="mt-1 text-xs text-bad">{errors.budget}</p>}
            </div>
            )}
          </div>
            </div>
          </details>
        </fieldset>

        <PipelineTools
          values={values}
          agents={agents.data ?? []}
          onApply={(patch) => {
            // El pipeline trae su plantilla y sus permisos: se respetan como elegidos a mano.
            setRolTouched(true);
            setAgentOpen(true);
            setValues((v) => ({ ...v, ...patch }));
          }}
        />

        {values.agentId !== '' && (
          <PipelineEditor
            extras={values.extras}
            agents={agents.data ?? []}
            roles={roles.data ?? []}
            firstAgentId={values.agentId}
            verificaciones={componentesDelPrompt.flatMap((c) => (c.verificacion === null ? [] : [{ componente: c.nombre, comando: c.verificacion }]))}
            error={errors.pasos}
            onChange={(extras) => set('extras', extras)}
          />
        )}

        {serverError && (
          <div role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
            <p>{serverError.message}</p>
            {serverError instanceof ApiError && serverError.detalles?.map((d) => <p key={d.campo} className="text-xs">• {d.campo}: {d.mensaje}</p>)}
          </div>
        )}

      </form>
    </Modal>
  );
}
