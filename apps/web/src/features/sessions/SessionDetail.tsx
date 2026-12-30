import { formatDateTime } from '../../lib/dates';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { SessionView } from '@aisd/core';
import { api, type ProjectSummary } from '../../api/client';
import { useSessionMemory } from '../../api/hooks';
import { buildHash } from '../../app/router';
import { Menu, type MenuItem } from '../../components/Menu';
import { SearchSelect } from '../../components/SearchSelect';
import { t, tn } from '../../i18n';
import { agentColor, tint } from '../../lib/agent-style';
import { formatRelative, formatTokens, shortId } from '../../lib/format';
import { Markdown } from '../../lib/markdown';
import { formatBytes, isHeavySession, linkableProjects } from './sessions-model';

interface SessionDetailProps {
  session: SessionView;
  agentTipo: string | undefined;
  projects: readonly ProjectSummary[];
  busy: boolean;
  canRename: boolean;
  canDelete: boolean;
  onBind: (projectId: string) => void;
  onUnbind: (bindingId: string) => void;
  onRename: () => void;
  onToggleArchive: () => void;
  onDelete: () => void;
  className?: string;
}

/** Detalle de una sesión: todo lo que la fila compacta no muestra, y todas las acciones (vincular, renombrar, archivar, eliminar). */
export function SessionDetail({ session, agentTipo, projects, busy, canRename, canDelete, onBind, onUnbind, onRename, onToggleArchive, onDelete, className = 'flex' }: SessionDetailProps) {
  const title = session.titulo ?? session.sessionRef;
  const ocupada = session.ocupada !== undefined;
  const linkable = linkableProjects(session, projects);
  const menuItems: MenuItem[] = [
    ...(canRename ? [{ label: t('Renombrar…'), onSelect: onRename, disabled: ocupada }] : []),
    { label: session.archivada ? t('Desarchivar') : t('Archivar'), onSelect: onToggleArchive },
    ...(canDelete ? [{ label: t('Eliminar…'), onSelect: onDelete, disabled: ocupada }] : []),
  ];

  return (
    <section aria-label={title} className={`${className} min-h-0 flex-col`}>
      <header className="space-y-3 border-b border-line px-4 pb-4 pt-3 sm:px-6 sm:pt-4">
        <a href={buildHash('sesiones')} className="inline-flex items-center gap-1 text-xs font-semibold text-ink-soft hover:text-ink lg:hidden">
          {t('← Sesiones')}
        </a>
        <div className="flex flex-wrap items-start gap-3">
          <span role="img" aria-label={ocupada ? t('Sesión ocupada') : t('Sesión libre')} className={`mt-1.5 size-2.5 shrink-0 rounded-full ${ocupada ? 'bg-amber' : 'bg-ok'}`} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-xl font-bold">{title}</h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[0.6875rem] text-ink-mute">
              <span className="rounded border px-1 py-px font-semibold" style={tint(agentColor(session.agentId, agentTipo))}>{session.agentId}</span>
              {session.archivada && <span className="rounded-full border border-line-strong px-2 py-px text-ink-mute">{t('archivada')}</span>}
            </p>
          </div>
          {canRename && (
            <button type="button" onClick={onRename} disabled={ocupada} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:opacity-40" title={ocupada ? t('Está abierta en otro proceso') : undefined}>
              {t('Renombrar')}
            </button>
          )}
          <Menu label={t('Gestionar {titulo}', { titulo: title })} items={menuItems} />
        </div>
        {ocupada && (
          <p role="note" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber-soft">
            {session.ocupada!.detalle} · {t('abierta en otra terminal/editor: el dashboard no le despacha tareas (usá «ejecutar en una copia» en la tarea).')}
          </p>
        )}
        {isHeavySession(session) && (
          <p role="note" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber-soft">
            {t('Contexto pesado: cada turno vuelve a leer ~{n} tokens, así que hasta una pregunta corta cuesta como una larga. Para tareas que no necesitan este historial, usá una sesión nueva.', { n: formatTokens(session.contextoTokens!) })}
          </p>
        )}
      </header>

      {/* Los datos como tarjetas a todo el ancho; vínculos y memoria, lado a lado si el panel da (depende también de la lista plegada). */}
      <div className="@container min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5">
        <div className="space-y-5">
        <section aria-label={t('Datos de la sesión')}>
          <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(10rem,100%),1fr))] gap-2">
            <Dato label={t('Carpeta')} className="col-span-full @2xl:col-span-2"><CopyField value={session.cwd} /></Dato>
            <Dato label={t('Identificador')}><CopyField value={session.sessionRef} display={shortId(session.sessionRef)} /></Dato>
            {session.rama && <Dato label={t('Rama')}><span className="font-mono text-ink-soft">⎇ {session.rama}</span></Dato>}
            <Dato label={t('Última actividad')}><span className="text-ink-soft" title={formatDateTime(session.ultimaActividad)}>{formatRelative(session.ultimaActividad)}</span></Dato>
            <Dato label={t('Tamaño')}><span className="font-mono text-ink-soft">{formatBytes(session.bytes) || '—'}</span></Dato>
            <Dato label={t('Contexto')}>
              <span className={`font-mono ${isHeavySession(session) ? 'text-amber-soft' : 'text-ink-soft'}`} title={t('Lo que arrastraba la sesión al terminar el último run del dashboard')}>
                {session.contextoTokens === undefined ? t('sin medir') : t('{n} tokens', { n: formatTokens(session.contextoTokens) })}
              </span>
            </Dato>
          </dl>
        </section>

        <div className="grid items-start gap-5 @3xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <section aria-label={t('Proyectos vinculados')} className="min-w-0 space-y-3">
          <h3 className="text-sm font-bold">{t('Proyectos vinculados')}</h3>
          <p className="text-xs text-ink-soft">{t('Las tareas de un proyecto corren en su sesión vinculada. Una sesión de grupo puede estar vinculada a varios proyectos.')}</p>
          {session.vinculos.length === 0 ? (
            <p className="text-sm text-ink-mute">{t('Sin proyectos vinculados.')}</p>
          ) : (
            <ul className="space-y-1.5">
              {session.vinculos.map((v) => (
                <li key={v.bindingId} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-panel px-3 py-2 text-sm">
                  <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: v.dominio?.color ?? 'var(--color-ink-mute)' }} aria-hidden="true" />
                  <a href={buildHash('proyectos', { p: v.projectId })} className="min-w-0 flex-1 truncate font-semibold hover:text-amber-soft">{v.proyecto}</a>
                  {v.dominio && <span className="font-mono text-[0.6875rem] text-ink-mute">{v.dominio.nombre}</span>}
                  <button type="button" disabled={busy} onClick={() => onUnbind(v.bindingId)} className="rounded-md border border-line-strong px-2.5 py-1 text-xs font-semibold text-ink-soft hover:border-bad hover:text-bad disabled:opacity-40" aria-label={t('Desvincular {proyecto}', { proyecto: v.proyecto })}>
                    {t('Desvincular')}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {linkable.length > 0 && (
            <div className="max-w-sm">
              <SearchSelect
                label={t('Vincular a un proyecto')}
                placeholder={t('Vincular a proyecto…')}
                options={linkable.map((p) => ({ id: p.id, label: p.nombre, ...(p.dominio === null ? {} : { hint: p.dominio.nombre, color: p.dominio.color }) }))}
                onPick={(projectId) => {
                  if (!busy) onBind(projectId);
                }}
              />
            </div>
          )}
        </section>

        <MemorySection session={session} />
        </div>
        </div>
      </div>
    </section>
  );
}

function Dato({ label, className = '', children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={`min-w-0 rounded-lg border border-line bg-panel px-3 py-2 ${className}`}>
      <dt className="text-[0.6875rem] font-semibold text-ink-mute">{label}</dt>
      <dd className="mt-0.5 min-w-0 text-sm">{children}</dd>
    </div>
  );
}

/**
 * Memoria de la sesión: el resumen destilado y la bitácora que quedan en la base (y en el vault) aunque el agente borre
 * la transcripción. «Guardar» lee todo lo disponible, esté o no activado el guardado automático.
 */
function MemorySection({ session }: { session: SessionView }) {
  const queryClient = useQueryClient();
  const memory = useSessionMemory(session.agentId, session.sessionRef);
  const [aviso, setAviso] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.saveSessionMemory(session.agentId, session.sessionRef),
    onSuccess: (result) => {
      setAviso(result.aviso ?? null);
      queryClient.setQueryData(['session-memory', session.agentId, session.sessionRef], { memoria: result.memoria });
      return queryClient.invalidateQueries({ queryKey: ['sessions', session.agentId] });
    },
  });
  const memoria = memory.data?.memoria ?? null;

  return (
    <section aria-label={t('Memoria')} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-sm font-bold">{t('Memoria')}</h3>
        {memoria !== null && (
          <span className="font-mono text-[0.6875rem] text-ink-mute" title={formatDateTime(memoria.actualizadaAt)}>
            {t('guardada {cuando}', { cuando: formatRelative(memoria.actualizadaAt) })}
          </span>
        )}
        <span className="grow" />
        <button
          type="button"
          disabled={save.isPending}
          onClick={() => save.mutate()}
          className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-semibold text-ink-soft hover:bg-overlay disabled:opacity-50"
        >
          {save.isPending ? t('Guardando…') : memoria === null ? t('Guardar memoria') : t('Actualizar memoria')}
        </button>
      </div>
      <p className="text-xs text-ink-soft">
        {tn('Lo que se pidió y decidió en esta sesión queda en la base (y en tus notas, si está activado) aunque el agente borre la transcripción. Para que se guarde sola: {ajustes}.', {
          ajustes: (
            <a href={buildHash('configuracion', { seccion: 'datos' })} className="font-semibold underline hover:text-ink">
              {t('Configuración → Datos')}
            </a>
          ),
        })}
      </p>
      {save.isPending && <p className="text-xs text-ink-mute">{t('Si el resumen está activado, un modelo lo está destilando: puede tardar un par de minutos.')}</p>}
      {save.isError && <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-xs text-bad">{save.error.message}</p>}
      {aviso !== null && !save.isPending && <p role="note" className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber-soft">{aviso}</p>}
      {memory.isError && <p role="alert" className="text-xs text-bad">{t('No se pudo leer la memoria: {mensaje}', { mensaje: memory.error.message })}</p>}

      {memoria === null ? (
        memory.isSuccess && <p className="text-sm text-ink-mute">{t('Todavía no se guardó.')}</p>
      ) : (
        <>
          {memoria.resumen === null ? (
            <p className="text-sm text-ink-mute">{t('Sin resumen: solo la bitácora (el resumen se activa en Configuración → Datos).')}</p>
          ) : (
            <div className="rounded-lg border border-line bg-panel px-4 py-3 text-sm">
              <Markdown texto={memoria.resumen} />
            </div>
          )}
          <details className="rounded-lg border border-line bg-panel px-4 py-2 text-sm">
            <summary className="cursor-pointer text-xs font-semibold text-ink-soft">{t('Bitácora')}</summary>
            <div className="mt-2 max-h-96 overflow-y-auto break-words">
              <Markdown texto={memoria.bitacora} />
            </div>
          </details>
        </>
      )}
    </section>
  );
}

/** Un valor (ruta, id) monoespaciado con un botón para copiarlo al portapapeles. */
function CopyField({ value, display }: { value: string; display?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => undefined,
    );
  };
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 break-all font-mono text-xs text-ink-soft" title={value}>{display ?? value}</span>
      <button type="button" onClick={copy} className="shrink-0 rounded border border-line-strong px-1.5 py-0.5 text-[0.625rem] font-semibold text-ink-mute hover:text-ink" aria-label={t('Copiar')}>
        {copied ? t('copiado') : t('copiar')}
      </button>
    </span>
  );
}
