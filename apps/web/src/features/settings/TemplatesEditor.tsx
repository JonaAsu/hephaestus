import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_TEMPLATES, DIRECT_ROLE, TEMPLATE_LIMITS, TEMPLATE_NOMBRE, usesVariables } from '@aisd/core';
import { api, type AgentSummary, type RoleSummary } from '../../api/client';
import { msg, t } from '../../i18n';
import { useAgents, useRoles } from '../../api/hooks';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Modal } from '../../components/Modal';
import { HelpHeading } from './Help';
import { BTN_PRIMARY, BTN_SECONDARY, FIELD, LABEL, PANEL, TEXTAREA } from './ui';

/** Los dos tipos de plantilla. No se guarda: sale del texto (con variables = de paso; sin variables = prompt fijo). */
export type TemplateKind = 'paso' | 'fijo';

export const kindOf = (plantilla: string): TemplateKind => (usesVariables(plantilla) ? 'paso' : 'fijo');

const VARIABLES: Array<[string, string]> = [
  ['{{titulo}}', msg('título de la tarea')],
  ['{{descripcion}}', msg('descripción de la tarea')],
  ['{{componentes}}', msg('rutas de los componentes afectados')],
  ['{{handoff}}', msg('resultado del paso anterior (resumen, archivos y diff)')],
];

const KINDS: Record<TemplateKind, { titulo: string; resumen: string; nuevo: string; dialogo: string; vacio: string }> = {
  paso: {
    titulo: msg('Plantillas de paso'),
    resumen: msg('Envuelven el pedido de la tarea con variables. Pensadas para cada paso de un pipeline: implementar, revisar, tests, documentar…'),
    nuevo: msg('+ Nueva plantilla de paso'),
    dialogo: msg('Nueva plantilla de paso'),
    vacio: msg('No hay plantillas de paso.'),
  },
  fijo: {
    titulo: msg('Prompts fijos'),
    resumen: msg('Un texto que va primero, tal cual; el pedido de la tarea se agrega debajo. Para pedidos que se repiten: arquitectura, seguridad, análisis…'),
    nuevo: msg('+ Nuevo prompt fijo'),
    dialogo: msg('Nuevo prompt fijo'),
    vacio: msg('No hay prompts fijos.'),
  },
};

/** «Revisión de Seguridad» → `revision-de-seguridad` (el nombre sugerido; se puede cambiar antes de crear). */
export function suggestNombre(titulo: string): string {
  return titulo
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, TEMPLATE_LIMITS.nombre)
    .replace(/-+$/, '');
}

/** Lo que dice el nombre de una plantilla que no se puede usar, o null si sirve. */
export function nombreProblem(nombre: string, existing: readonly string[]): string | null {
  if (nombre === '') return null;
  if (!TEMPLATE_NOMBRE.test(nombre)) return t('Solo minúsculas, números y guiones (p. ej. revision-seguridad).');
  if (nombre === DIRECT_ROLE) return t('«{nombre}» está reservado: es «Sin plantilla».', { nombre: DIRECT_ROLE });
  if (existing.includes(nombre)) return t('Ya hay una plantilla con ese nombre: editala en la lista.');
  return null;
}

type DialogState = { mode: 'nueva'; kind: TemplateKind } | { mode: 'editar'; template: RoleSummary };

/**
 * Plantillas: el marco del prompt de un paso, en dos bloques según su tipo. Cada bloque es una lista con lo esencial
 * y sus acciones; el texto completo se ve y se edita en un diálogo («Ver / editar»). Los dos tipos se eligen en el
 * mismo selector «Plantilla» de cada paso y se llaman por nombre desde el MCP.
 */
export function TemplatesEditor() {
  const roles = useRoles();
  const agents = useAgents();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [deleting, setDeleting] = useState<RoleSummary | null>(null);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (rol: string) => api.deleteRole(rol),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['roles'] }),
  });
  const all = roles.data ?? [];

  return (
    <section aria-label={t('Plantillas')} className={`space-y-5 ${PANEL}`}>
      <HelpHeading
        level={2}
        title={t('Plantillas')}
        help={t('Lo que recibe el agente en un paso es el marco elegido en «Plantilla» más el pedido de la tarea. Con «Sin plantilla», solo el pedido. Por el MCP se usan por su nombre.')}
      />
      <p className="max-w-3xl text-sm leading-relaxed text-ink-soft">{t('El prompt de cada paso = una plantilla (opcional) + lo que pide la tarea. Hay dos tipos y los dos se eligen en el mismo selector «Plantilla» al crear una tarea.')}</p>

      {roles.isError && <p role="alert" className="text-sm text-bad">{t('No se pudieron cargar las plantillas.')}</p>}
      {remove.isError && <p role="alert" className="text-sm text-bad">{remove.error.message}</p>}

      {(['paso', 'fijo'] as const).map((kind) => (
        <TemplateBlock
          key={kind}
          kind={kind}
          templates={all.filter((tpl) => kindOf(tpl.plantilla) === kind)}
          agents={agents.data ?? []}
          loading={roles.isLoading}
          onNew={() => setDialog({ mode: 'nueva', kind })}
          onEdit={(template) => setDialog({ mode: 'editar', template })}
          onDelete={setDeleting}
        />
      ))}

      {dialog && <TemplateDialog state={dialog} existing={all.map((r) => r.rol)} onClose={() => setDialog(null)} />}
      {deleting && (
        <ConfirmDialog
          title={t('Eliminar plantilla')}
          message={t('Se elimina «{titulo}» ({rol}). Los pasos que la usen pasan a recibir el título y el pedido de la tarea, sin marco. No se puede deshacer.', { titulo: deleting.titulo || deleting.rol, rol: deleting.rol })}
          confirmLabel={t('Eliminar')}
          onConfirm={() => {
            remove.mutate(deleting.rol);
            setDeleting(null);
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </section>
  );
}

interface TemplateBlockProps {
  kind: TemplateKind;
  templates: readonly RoleSummary[];
  agents: readonly AgentSummary[];
  loading: boolean;
  onNew: () => void;
  onEdit: (template: RoleSummary) => void;
  onDelete: (template: RoleSummary) => void;
}

/** Un bloque plegable: encabezado con su explicación y su «+ Nueva…», y la lista de plantillas de ese tipo. */
function TemplateBlock({ kind, templates, agents, loading, onNew, onEdit, onDelete }: TemplateBlockProps) {
  const [open, setOpen] = useState(true);
  const info = KINDS[kind];
  const bodyId = `tpl-block-${kind}`;
  return (
    <section aria-label={t(info.titulo)} className="rounded-2xl border border-line bg-panel">
      <div className="flex flex-wrap items-start gap-3 px-5 py-4">
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 basis-80 items-start gap-2.5 text-left">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={`mt-1.5 shrink-0 text-ink-mute transition-transform ${open ? '' : '-rotate-90'}`}>
            <path d="M2.5 4.5L6 8l3.5-3.5" />
          </svg>
          <span className="min-w-0">
            <span className="flex items-center gap-2 text-base font-bold">
              {t(info.titulo)}
              <span className="rounded-full border border-line-strong px-2 font-mono text-[0.6875rem] font-normal text-ink-mute">{templates.length}</span>
            </span>
            <span className="mt-0.5 block text-sm text-ink-soft">{t(info.resumen)}</span>
          </span>
        </button>
        <button type="button" onClick={onNew} className={BTN_PRIMARY}>
          {t(info.nuevo)}
        </button>
      </div>

      {open && (
        <div id={bodyId} className="border-t border-line">
          {!loading && templates.length === 0 ? (
            <p className="px-5 py-4 text-sm text-ink-mute">{t(info.vacio)}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-sm md:min-w-[40rem]">
                <thead>
                  <tr className="border-b border-line text-left text-[0.6875rem] uppercase tracking-wider text-ink-mute">
                    <th className="px-3 py-2 font-semibold sm:px-5">{t('Plantilla')}</th>
                    <th className="hidden px-3 py-2 font-semibold md:table-cell">{t('Para qué sirve')}</th>
                    <th className="hidden px-3 py-2 font-semibold md:table-cell">{t('Uso')}</th>
                    <th className="px-3 py-2 text-right font-semibold sm:px-5">
                      <span className="sr-only">{t('Acciones')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {templates.map((template) => (
                    <TemplateRow key={template.rol} template={template} usedBy={agents.filter((a) => a.rolDefault === template.rol)} onEdit={() => onEdit(template)} onDelete={() => onDelete(template)} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function TemplateRow({ template, usedBy, onEdit, onDelete }: { template: RoleSummary; usedBy: readonly AgentSummary[]; onEdit: () => void; onDelete: () => void }) {
  const initial = DEFAULT_TEMPLATES.find((d) => d.rol === template.rol);
  const edited = initial !== undefined && initial.plantilla !== template.plantilla;
  const titulo = template.titulo || template.rol;
  const blocked = usedBy.length > 0;
  return (
    <tr className="border-b border-line align-top last:border-0">
      <th scope="row" className="px-3 py-3 text-left font-normal sm:px-5">
        <span className="block font-semibold text-ink">{titulo}</span>
        <code className="font-mono text-xs text-ink-mute">{template.rol}</code>
      </th>
      <td className="hidden px-3 py-3 text-ink-soft md:table-cell">{template.descripcion || <span className="text-ink-mute">—</span>}</td>
      <td className="hidden px-3 py-3 md:table-cell">
        <div className="flex flex-wrap gap-1.5">
          {usedBy.map((agent) => (
            <span key={agent.id} className="whitespace-nowrap rounded-full border border-amber/50 px-2 py-0.5 text-[0.6875rem] text-amber-soft">
              {t('por defecto de {agente}', { agente: agent.nombre })}
            </span>
          ))}
          {initial !== undefined && (
            <span className="whitespace-nowrap rounded-full border border-line-strong px-2 py-0.5 text-[0.6875rem] text-ink-mute">{edited ? t('inicial, editada') : t('inicial')}</span>
          )}
        </div>
      </td>
      <td className="px-3 py-3 text-right sm:whitespace-nowrap sm:px-5">
        <button type="button" onClick={onEdit} className="rounded-md border border-line-strong px-3 py-1 text-xs font-semibold text-ink-soft hover:bg-overlay hover:text-ink" aria-label={t('Ver o editar {titulo}', { titulo })}>
          {t('Ver / editar')}
        </button>{' '}
        <button
          type="button"
          onClick={onDelete}
          disabled={blocked}
          title={blocked ? t('Es la plantilla por defecto de un agente: cambiala en Agentes antes de eliminarla.') : undefined}
          className="rounded-md border border-line-strong px-3 py-1 text-xs font-semibold text-ink-soft hover:border-bad hover:text-bad disabled:cursor-not-allowed disabled:opacity-40"
          aria-label={t('Eliminar {titulo}', { titulo })}
        >
          {t('Eliminar')}
        </button>
      </td>
    </tr>
  );
}

const TEMPLATE_FORM = 'plantilla-form';

/**
 * Ver, editar o crear una plantilla. Al crear, el tipo lo da el bloque desde el que se abrió (con ayuda a medida); si
 * el texto no coincide con el tipo, se avisa en qué bloque va a quedar. El nombre queda fijo una vez creada.
 */
function TemplateDialog({ state, existing, onClose }: { state: DialogState; existing: readonly string[]; onClose: () => void }) {
  const editing = state.mode === 'editar' ? state.template : null;
  const kind = editing ? kindOf(editing.plantilla) : (state as { kind: TemplateKind }).kind;
  const [titulo, setTitulo] = useState(editing?.titulo ?? '');
  const [nombre, setNombre] = useState<string | null>(editing?.rol ?? null); // null = el sugerido a partir del título
  const [descripcion, setDescripcion] = useState(editing?.descripcion ?? '');
  const [plantilla, setPlantilla] = useState(editing?.plantilla ?? '');
  const area = useRef<HTMLTextAreaElement>(null);
  const queryClient = useQueryClient();
  const effective = nombre ?? suggestNombre(titulo);
  const save = useMutation({
    mutationFn: () => api.setRole(effective, { plantilla, titulo: titulo.trim(), descripcion: descripcion.trim() }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      onClose();
    },
  });
  const problem = editing ? null : nombreProblem(effective, existing);
  const dirty = editing === null || titulo !== editing.titulo || descripcion !== editing.descripcion || plantilla !== editing.plantilla;
  const ready = dirty && effective !== '' && problem === null && plantilla.trim() !== '' && (editing !== null || titulo.trim() !== '');
  const initial = editing ? DEFAULT_TEMPLATES.find((d) => d.rol === editing.rol) : undefined;
  const landsIn = plantilla.trim() === '' ? kind : kindOf(plantilla);

  /** Inserta la variable donde está el cursor (o al final) y deja el cursor después. */
  const insert = (variable: string): void => {
    const node = area.current;
    const start = node?.selectionStart ?? plantilla.length;
    const end = node?.selectionEnd ?? plantilla.length;
    setPlantilla(plantilla.slice(0, start) + variable + plantilla.slice(end));
    requestAnimationFrame(() => {
      node?.focus();
      node?.setSelectionRange(start + variable.length, start + variable.length);
    });
  };

  const title = editing ? t('Editar «{titulo}»', { titulo: editing.titulo || editing.rol }) : t(KINDS[kind].dialogo);

  return (
    <Modal
      title={title}
      onClose={onClose}
      widthClass="max-w-4xl"
      footer={
        <>
          {initial !== undefined && plantilla !== initial.plantilla && (
            <button type="button" onClick={() => setPlantilla(initial.plantilla)} className={`${BTN_SECONDARY} mr-auto`}>
              {t('Restaurar inicial')}
            </button>
          )}
          <button type="button" onClick={onClose} className={BTN_SECONDARY}>
            {t('Cancelar')}
          </button>
          <button type="submit" form={TEMPLATE_FORM} disabled={save.isPending || !ready} className={BTN_PRIMARY}>
            {save.isPending ? t('Guardando…') : editing ? t('Guardar cambios') : t('Crear')}
          </button>
        </>
      }
    >
      <form
        id={TEMPLATE_FORM}
        aria-label={title}
        className="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) save.mutate();
        }}
      >
        <p className="text-sm leading-relaxed text-ink-soft">{t(KINDS[kind].resumen)}</p>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="tpl-titulo" className={LABEL}>{t('Título')}</label>
            <input id="tpl-titulo" data-autofocus className={FIELD} maxLength={TEMPLATE_LIMITS.titulo} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder={editing?.rol ?? t('Revisión de rendimiento')} />
          </div>
          <div>
            <label htmlFor="tpl-nombre" className={LABEL}>{t('Nombre')}</label>
            {editing ? (
              <p id="tpl-nombre" className="rounded-lg border border-line bg-card px-3.5 py-2.5 font-mono text-sm text-ink-mute">{editing.rol}</p>
            ) : (
              <input id="tpl-nombre" className={`${FIELD} font-mono`} maxLength={TEMPLATE_LIMITS.nombre} value={effective} onChange={(e) => setNombre(e.target.value)} placeholder={t('rendimiento')} aria-invalid={problem !== null} />
            )}
            {problem ? <p className="mt-1.5 text-xs text-bad">{problem}</p> : <p className="mt-1.5 text-xs text-ink-mute">{editing ? t('El nombre no cambia: es como la eligen las tareas y el MCP.') : t('Se sugiere a partir del título; una vez creada queda fijo.')}</p>}
          </div>
        </div>
        <div>
          <label htmlFor="tpl-descripcion" className={LABEL}>{t('Para qué sirve (opcional)')}</label>
          <input id="tpl-descripcion" className={FIELD} maxLength={TEMPLATE_LIMITS.descripcion} value={descripcion} onChange={(e) => setDescripcion(e.target.value)} />
        </div>
        <div>
          <label htmlFor="tpl-texto" className={LABEL}>{kind === 'paso' ? t('Plantilla') : t('Texto del prompt')}</label>
          {kind === 'paso' && (
            <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label={t('Insertar variable')}>
              <span className="text-xs text-ink-mute">{t('Insertar:')}</span>
              {VARIABLES.map(([name, help]) => (
                <button key={name} type="button" onClick={() => insert(name)} title={t(help)} className="rounded-md border border-line-strong px-2 py-0.5 font-mono text-[0.6875rem] text-ink-soft hover:border-amber hover:text-amber-soft">
                  {name}
                </button>
              ))}
            </div>
          )}
          <textarea
            id="tpl-texto"
            ref={area}
            rows={16}
            className={TEXTAREA}
            value={plantilla}
            onChange={(e) => setPlantilla(e.target.value)}
          />
          {landsIn !== kind && (
            <p role="note" className="mt-2 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber-soft">
              {landsIn === 'fijo'
                ? t('Este texto no usa variables: se va a guardar como prompt fijo (el pedido de la tarea va debajo).')
                : t('Este texto usa variables: se va a guardar como plantilla de paso.')}
            </p>
          )}
          {kind === 'paso' && landsIn === 'paso' && !plantilla.includes('{{descripcion}}') && plantilla.trim() !== '' && (
            <p className="mt-2 text-xs text-ink-mute">{t('No usa {{descripcion}}: el pedido de la tarea se agrega al final igual.')}</p>
          )}
        </div>
        {save.isError && <p role="alert" className="text-sm text-bad">{save.error.message}</p>}
      </form>
    </Modal>
  );
}
