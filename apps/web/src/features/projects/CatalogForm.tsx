import { useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { CatalogComponent, CatalogDomain, CatalogProject } from '@aisd/core';
import { api } from '../../api/client';
import { Modal } from '../../components/Modal';
import { Select } from '../../components/Select';
import { msg, plural, t } from '../../i18n';

const field = 'w-full rounded-lg border border-line-strong bg-panel px-3 py-2 text-sm text-ink outline-none focus:border-amber';
const label = 'mb-1 block text-xs font-semibold text-ink-soft';

const PATH_EXAMPLE = '/Users/…/mi-proyecto';

export const COMPONENT_TIPOS = [
  { id: 'api', nombre: msg('API') },
  { id: 'front', nombre: msg('Front') },
  { id: 'otro', nombre: msg('Otro') },
] as const;
const TIPOS = COMPONENT_TIPOS;

/** Lo que se está editando o creando en el diálogo de formulario. */
export type FormState =
  | { kind: 'domain'; domain?: CatalogDomain }
  | { kind: 'project'; domain: CatalogDomain; project?: CatalogProject }
  | { kind: 'component'; project: CatalogProject; component?: CatalogComponent };

/** Lo que se está por borrar (pide confirmación con el alcance exacto). */
export type DeleteState =
  | { kind: 'domain'; domain: CatalogDomain }
  | { kind: 'project'; project: CatalogProject }
  | { kind: 'component'; project: CatalogProject; component: CatalogComponent };

export function deleteTitle(target: DeleteState): string {
  return target.kind === 'domain' ? t('Borrar dominio') : target.kind === 'project' ? t('Borrar proyecto') : t('Borrar componente');
}

/** El alcance exacto de lo que se pierde, dicho antes de confirmar. */
export function deleteMessage(target: DeleteState): string {
  if (target.kind === 'domain') return t('Se borra el dominio «{nombre}». Está vacío, no se pierde ningún proyecto.', { nombre: target.domain.nombre });
  if (target.kind === 'component') {
    return t('Se borra el componente «{nombre}» de «{proyecto}» y se quita de las tareas que lo mencionan. La carpeta en disco no se toca.', { nombre: target.component.nombre, proyecto: target.project.nombre });
  }
  const { project } = target;
  const partes = [
    plural(project.componentes.length, '{n} componente', '{n} componentes'),
    plural(project.tareas, '{n} tarea (con sus ejecuciones)', '{n} tareas (con sus ejecuciones)'),
    plural(project.vinculos, '{n} vínculo de sesión', '{n} vínculos de sesión'),
  ];
  return t('Se borra «{nombre}» y, con él: {partes}. No se puede deshacer. Las carpetas y las sesiones del agente no se tocan.', { nombre: project.nombre, partes: partes.join(', ') });
}

function Field({ id, title, children, hint }: { id: string; title: string; children: ReactNode; hint?: string }) {
  return (
    <div>
      <label htmlFor={id} className={label}>
        {title}
      </label>
      {children}
      {hint && <p className="mt-1 text-xs text-ink-mute">{hint}</p>}
    </div>
  );
}

/** Formulario de alta/edición de dominio, proyecto o componente, con el error del servidor en el propio diálogo. */
/** `onSaved` recibe lo creado o editado (con su id): al crear un proyecto, la pantalla lo deja elegido. */
export function CatalogForm({ state, onClose, onSaved }: { state: FormState; onClose: () => void; onSaved: (saved: { id: string }) => void }) {
  const editing = state.kind === 'domain' ? state.domain !== undefined : state.kind === 'project' ? state.project !== undefined : state.component !== undefined;

  const [nombre, setNombre] = useState(
    state.kind === 'domain' ? (state.domain?.nombre ?? '') : state.kind === 'project' ? (state.project?.nombre ?? '') : (state.component?.nombre ?? ''),
  );
  const [color, setColor] = useState(state.kind === 'domain' ? (state.domain?.color ?? '#7fb5ff') : '');
  const [descripcion, setDescripcion] = useState(state.kind === 'project' ? (state.project?.descripcion ?? '') : '');
  const [tipo, setTipo] = useState(state.kind === 'component' ? (state.component?.tipo ?? 'api') : 'api');
  const [cwd, setCwd] = useState(state.kind === 'component' ? (state.component?.cwd ?? '') : '');
  const [url, setUrl] = useState(state.kind === 'component' ? (state.component?.url ?? '') : '');
  const [verificacion, setVerificacion] = useState(state.kind === 'component' ? (state.component?.verificacion ?? '') : '');

  const save = useMutation({
    mutationFn: async () => {
      if (state.kind === 'domain') {
        return state.domain ? api.updateDomain(state.domain.id, { nombre, color }) : api.createDomain({ nombre, color });
      }
      if (state.kind === 'project') {
        return state.project
          ? api.updateProject(state.project.id, { nombre, descripcion: descripcion.trim() === '' ? null : descripcion })
          : api.createProject({ domainId: state.domain.id, nombre, ...(descripcion.trim() === '' ? {} : { descripcion }) });
      }
      return state.component ? api.updateComponent(state.component.id, { nombre, tipo, cwd, url: url.trim() === '' ? null : url.trim(), verificacion: verificacion.trim() === '' ? null : verificacion.trim() }) : api.createComponent(state.project.id, { nombre, tipo, cwd, ...(url.trim() === '' ? {} : { url: url.trim() }), ...(verificacion.trim() === '' ? {} : { verificacion: verificacion.trim() }) });
    },
    onSuccess: (saved) => onSaved(saved),
  });

  const title =
    state.kind === 'domain'
      ? editing
        ? t('Editar dominio')
        : t('Nuevo dominio')
      : state.kind === 'project'
        ? editing
          ? t('Editar proyecto')
          : t('Nuevo proyecto en {nombre}', { nombre: state.domain.nombre })
        : editing
          ? t('Editar componente')
          : t('Nuevo componente en {nombre}', { nombre: state.project.nombre });

  const valid = nombre.trim() !== '' && (state.kind !== 'component' || cwd.trim() !== '');

  return (
    <Modal
      title={title}
      onClose={onClose}
      widthClass="max-w-lg"
      footer={
        <>
          <button type="button" onClick={onClose} className="rounded-lg border border-line-strong px-4 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay">
            {t('Cancelar')}
          </button>
          <button
            type="button"
            disabled={!valid || save.isPending}
            onClick={() => save.mutate()}
            className="rounded-lg bg-amber px-4 py-2 text-sm font-bold text-on-amber hover:bg-amber-soft disabled:opacity-50"
          >
            {save.isPending ? t('Guardando…') : editing ? t('Guardar cambios') : t('Crear')}
          </button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !save.isPending) save.mutate();
        }}
      >
        <Field id="cat-nombre" title={t('Nombre')}>
          <input id="cat-nombre" data-autofocus className={field} value={nombre} maxLength={100} onChange={(e) => setNombre(e.target.value)} />
        </Field>

        {state.kind === 'domain' && (
          <Field id="cat-color" title={t('Color')} hint={t('Se usa en el tablero y en los filtros por dominio.')}>
            <div className="flex items-center gap-2">
              <input id="cat-color" type="color" aria-label={t('Color')} className="h-9 w-12 cursor-pointer rounded border border-line-strong bg-panel" value={color} onChange={(e) => setColor(e.target.value)} />
              <input aria-label={t('Color (hex)')} className={`${field} w-32 font-mono`} value={color} onChange={(e) => setColor(e.target.value)} />
            </div>
          </Field>
        )}

        {state.kind === 'project' && (
          <Field id="cat-desc" title={t('Descripción (opcional)')}>
            <textarea id="cat-desc" rows={3} className={`${field} resize-y`} value={descripcion} maxLength={2000} onChange={(e) => setDescripcion(e.target.value)} />
          </Field>
        )}

        {state.kind === 'component' && (
          <>
            <Field id="cat-tipo" title={t('Tipo')}>
              <Select id="cat-tipo" label={t('Tipo')} className={field} value={tipo} onChange={(value) => setTipo(value as typeof tipo)} options={TIPOS.map((tipoDef) => ({ value: tipoDef.id, label: t(tipoDef.nombre) }))} />
            </Field>
            <Field id="cat-cwd" title={t('Carpeta (ruta absoluta)')} hint={t('Donde se ejecuta el agente. El primer componente de una tarea define el directorio de una sesión nueva.')}>
              <input id="cat-cwd" className={`${field} font-mono`} placeholder={PATH_EXAMPLE} value={cwd} onChange={(e) => setCwd(e.target.value)} />
            </Field>
            <Field id="cat-url" title={t('URL de la app (opcional)')} hint={t('La dirección local donde corre la app (ej. http://localhost:8313). Solo destinos locales.')}>
              <input id="cat-url" className={`${field} font-mono`} placeholder={t('http://localhost:8313')} value={url} onChange={(e) => setUrl(e.target.value)} />
            </Field>
            <Field id="cat-verificacion" title={t('Comando de verificación (opcional)')} hint={t('Lo que comprueba que el componente funciona: tests, lint o build (ej. pnpm test). Lo ejecutan los pasos de verificación de un pipeline, en la carpeta del componente; si falla, la salida vuelve al agente para que lo corrija.')}>
              <input id="cat-verificacion" className={`${field} font-mono`} placeholder={t('pnpm test')} maxLength={500} value={verificacion} onChange={(e) => setVerificacion(e.target.value)} />
            </Field>
          </>
        )}

        {save.isError && (
          <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">
            {save.error.message}
          </p>
        )}
      </form>
    </Modal>
  );
}
