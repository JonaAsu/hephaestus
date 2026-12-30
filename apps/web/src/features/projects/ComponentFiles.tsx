import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { ComponentGitChange, ComponentGitStatus, GitChangeEstado } from '@aisd/core';
import { api } from '../../api/client';
import { DiffView } from '../../components/DiffView';
import { SidePanelToggle } from '../../components/SidePanelToggle';
import { msg, plural, t } from '../../i18n';
import { formatRelative } from '../../lib/format';
import { Markdown } from '../../lib/markdown';
import { usePanelCollapsed } from '../../lib/panel-state';

const TAB = 'rounded-md border px-3 py-1.5 text-xs font-semibold';
const ROW = 'flex w-full items-center gap-2 rounded py-1.5 pr-2 text-left font-mono text-xs hover:bg-overlay';
const SMALL_BTN = 'rounded-md border border-line-strong px-2.5 py-1.5 text-xs text-ink-dim hover:border-amber hover:text-amber';
const EMPTY = 'rounded-md border border-line px-3 py-6 text-center text-sm text-ink-mute';

const TABS = [
  { id: 'archivos', label: msg('Carpetas') },
  { id: 'documentos', label: msg('Documentación') },
  { id: 'git', label: msg('Git') },
] as const;
type Tab = (typeof TABS)[number]['id'];

/** Lo que muestra el panel derecho: un archivo, el diff de un cambio sin commitear o el de un commit. */
type Selection = { tipo: 'archivo'; ruta: string } | { tipo: 'cambio'; ruta: string } | { tipo: 'commit'; hash: string; mensaje: string };

/** El estado de git de un componente: lo comparten el encabezado del explorador y la pestaña Git (misma consulta, un solo pedido). */
const useGitStatus = ({ projectId, componentId }: ComponentRef) => useQuery({ queryKey: ['component-git', projectId, componentId], queryFn: () => api.componentGit(projectId, componentId) });

const sameSelection = (a: Selection | null, b: Selection): boolean => a !== null && a.tipo === b.tipo && (a.tipo === 'commit' ? a.hash === (b as typeof a).hash : a.ruta === (b as typeof a).ruta);

const formatSize = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

interface ComponentRef {
  projectId: string;
  componentId: string;
}

/** Explorador en vivo de la carpeta de un componente: el panel de la izquierda se pliega y el contenido elegido va a la derecha (en el celular, uno u otro). */
export function ComponentFiles({ projectId, componentId, nombre }: ComponentRef & { nombre: string }) {
  const [requestedTab, setTab] = useState<Tab>('archivos');
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [selection, setSelection] = useState<Selection | null>(null);
  const [collapsed, toggleCollapsed] = usePanelCollapsed('aisd.proyectos.exploradorPlegado');
  const ref = { projectId, componentId };
  const git = useGitStatus(ref);
  // Sin repo no hay nada que ver en Git: la pestaña se inhabilita y, si estaba abierta, se vuelve a las carpetas.
  const sinGit = git.data?.repo === false;
  const tab: Tab = requestedTab === 'git' && sinGit ? 'archivos' : requestedTab;

  const toggleDir = (ruta: string): void =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(ruta)) next.add(ruta);
      return next;
    });

  return (
    <div role="region" aria-label={t('Archivos de {nombre}', { nombre })} className={`grid gap-3 ${collapsed ? 'md:grid-cols-[1.75rem_minmax(0,1fr)]' : 'md:grid-cols-[20rem_minmax(0,1fr)]'}`}>
      {collapsed && <SidePanelToggle collapsed label={t('Mostrar el explorador')} onToggle={toggleCollapsed} className="hidden md:grid" />}
      <section aria-label={t('Lista de archivos')} className={`min-w-0 space-y-2 ${selection === null ? '' : 'hidden'} ${collapsed ? 'md:hidden' : 'md:block'}`}>
        {git.data !== undefined && <GitHeader data={git.data} />}
        <div className="flex items-center gap-2">
          <div role="tablist" className="flex min-w-0 flex-1 flex-wrap gap-2">
            {TABS.map((item) => {
              const off = item.id === 'git' && sinGit;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === item.id}
                  disabled={off}
                  title={off ? t('Esta carpeta no está en un repositorio git.') : undefined}
                  className={`${TAB} ${tab === item.id ? 'border-amber text-amber' : 'border-line-strong text-ink-dim'} ${off ? 'cursor-not-allowed opacity-40' : ''}`}
                  onClick={() => setTab(item.id)}
                >
                  {t(item.label)}
                </button>
              );
            })}
          </div>
          <SidePanelToggle collapsed={false} label={t('Ocultar el explorador')} onToggle={toggleCollapsed} className="hidden md:grid" />
        </div>
        <div className="max-h-[70vh] overflow-auto rounded-md border border-line p-1">
          {tab === 'archivos' && (
            <ul role="tree" aria-label={t('Carpetas')}>
              <DirEntries {...ref} ruta="" depth={0} expanded={expanded} selection={selection} onToggle={toggleDir} onSelect={setSelection} />
            </ul>
          )}
          {tab === 'documentos' && <DocList {...ref} selection={selection} onSelect={setSelection} />}
          {tab === 'git' && <GitList {...ref} selection={selection} onSelect={setSelection} />}
        </div>
      </section>
      <section aria-label={t('Contenido del archivo')} className={`min-w-0 ${selection === null ? 'hidden md:block' : ''}`}>
        {selection === null ? (
          <p className={EMPTY}>{t('Elegí un archivo para verlo.')}</p>
        ) : selection.tipo === 'archivo' ? (
          <FileView {...ref} ruta={selection.ruta} onBack={() => setSelection(null)} />
        ) : (
          <GitDiffView {...ref} selection={selection} onBack={() => setSelection(null)} />
        )}
      </section>
    </div>
  );
}

/** Las entradas de una carpeta. Cada carpeta se pide recién al desplegarla y se abre en el lugar, como un menú. */
function DirEntries({ projectId, componentId, ruta, depth, expanded, selection, onToggle, onSelect }: ComponentRef & { ruta: string; depth: number; expanded: ReadonlySet<string>; selection: Selection | null; onToggle: (ruta: string) => void; onSelect: (selection: Selection) => void }) {
  const listing = useQuery({ queryKey: ['component-dir', projectId, componentId, ruta], queryFn: () => api.componentDir(projectId, componentId, ruta) });
  const indent = { paddingLeft: `${0.5 + depth * 0.9}rem` };
  const note = (texto: string, className = 'text-ink-mute') => (
    <li role="none" style={indent} className={`py-1 text-xs ${className}`}>{texto}</li>
  );
  return (
    <>
      {listing.isPending && note(t('Cargando…'))}
      {listing.isError && (
        <li role="alert" style={indent} className="py-1 text-xs text-bad">{listing.error.message}</li>
      )}
      {listing.data?.entradas.length === 0 && note(t('Carpeta vacía.'))}
      {listing.data?.entradas.map((entry) =>
        entry.tipo === 'carpeta' ? (
          <li key={entry.ruta} role="treeitem" aria-expanded={expanded.has(entry.ruta)}>
            <button type="button" style={indent} className={ROW} onClick={() => onToggle(entry.ruta)}>
              <span aria-hidden="true" className={`inline-block text-[0.625rem] text-ink-mute transition-transform ${expanded.has(entry.ruta) ? 'rotate-90' : ''}`}>▶</span>
              <span className="min-w-0 flex-1 truncate" title={entry.nombre}>{entry.nombre}/</span>
            </button>
            {expanded.has(entry.ruta) && (
              <ul role="group">
                <DirEntries projectId={projectId} componentId={componentId} ruta={entry.ruta} depth={depth + 1} expanded={expanded} selection={selection} onToggle={onToggle} onSelect={onSelect} />
              </ul>
            )}
          </li>
        ) : (
          <li key={entry.ruta} role="treeitem" aria-selected={sameSelection(selection, { tipo: 'archivo', ruta: entry.ruta })}>
            <button type="button" style={indent} className={`${ROW} ${sameSelection(selection, { tipo: 'archivo', ruta: entry.ruta }) ? 'text-amber' : ''}`} onClick={() => onSelect({ tipo: 'archivo', ruta: entry.ruta })}>
              <span aria-hidden="true" className="inline-block w-[0.625rem]" />
              <span className="min-w-0 flex-1 truncate" title={entry.nombre}>{entry.nombre}</span>
              {entry.tamano !== null && <span className="shrink-0 text-[0.65625rem] text-ink-mute">{formatSize(entry.tamano)}</span>}
            </button>
          </li>
        ),
      )}
      {listing.data?.truncado === true && note(t('La carpeta tiene más archivos de los que se muestran.'), 'text-amber-soft')}
    </>
  );
}

function DocList({ projectId, componentId, selection, onSelect }: ComponentRef & { selection: Selection | null; onSelect: (selection: Selection) => void }) {
  const docs = useQuery({ queryKey: ['component-docs', projectId, componentId], queryFn: () => api.componentDocs(projectId, componentId) });
  return (
    <>
      {docs.isPending && <p className="px-2 py-1 text-sm text-ink-mute">{t('Cargando…')}</p>}
      {docs.isError && <p role="alert" className="px-2 py-1 text-sm text-bad">{docs.error.message}</p>}
      {docs.data?.rutas.length === 0 && <p className="px-2 py-1 text-sm text-ink-mute">{t('Este componente no tiene documentación.')}</p>}
      {docs.data !== undefined && docs.data.rutas.length > 0 && <p className="px-2 py-1 text-xs text-ink-mute">{plural(docs.data.rutas.length, '{n} documento', '{n} documentos')}</p>}
      <ul>
        {docs.data?.rutas.map((ruta) => (
          <li key={ruta}>
            <button type="button" className={`${ROW} pl-2 ${sameSelection(selection, { tipo: 'archivo', ruta }) ? 'text-amber' : ''}`} onClick={() => onSelect({ tipo: 'archivo', ruta })}>
              <span className="min-w-0 flex-1 truncate" title={ruta}>{ruta}</span>
            </button>
          </li>
        ))}
      </ul>
      {docs.data?.truncado === true && <p className="px-2 py-1 text-xs text-amber-soft">{t('Hay más documentos de los que se muestran.')}</p>}
    </>
  );
}

/** La rama del componente a la vista en cualquier pestaña, o que no tiene git. */
function GitHeader({ data }: { data: ComponentGitStatus }) {
  if (!data.repo) return <p className="px-1 text-xs text-ink-mute">{t('Sin repositorio git')}</p>;
  return (
    <p className="flex flex-wrap items-center gap-2 px-1 text-xs">
      <span className="shrink-0 text-ink-mute">{t('Rama')}</span>
      <span className="min-w-0 truncate font-mono font-semibold" title={data.rama ?? undefined}>{data.rama ?? t('sin rama (HEAD suelto)')}</span>
      {(data.adelante ?? 0) > 0 && <span className="font-mono text-ok" title={t('Commits sin subir')}>↑{data.adelante}</span>}
      {(data.atras ?? 0) > 0 && <span className="font-mono text-amber-soft" title={t('Commits sin bajar')}>↓{data.atras}</span>}
    </p>
  );
}

function BranchList({ data }: { data: ComponentGitStatus }) {
  if (data.ramas.length === 0) return null;
  return (
    // Con pocas ramas se ven de entrada; con muchas se pliegan para no empujar los cambios y commits fuera de la vista.
    <details open={data.ramas.length <= 6} className="px-1">
      <summary className="cursor-pointer pb-1 text-xs font-semibold text-ink-dim">{t('Ramas ({n})', { n: data.ramas.length + data.ramasOmitidas })}</summary>
      <ul aria-label={t('Ramas')}>
        {data.ramas.map((branch) => (
          <li key={`${branch.remota ? 'r' : 'l'}:${branch.nombre}`} className="flex items-center gap-2 py-1 font-mono text-xs">
            <span aria-hidden="true" className={`shrink-0 ${branch.actual ? 'text-ok' : 'text-transparent'}`}>●</span>
            <span className={`min-w-0 flex-1 truncate ${branch.actual ? 'font-semibold' : ''}`} title={branch.nombre}>{branch.nombre}</span>
            {branch.actual && <span className="shrink-0 font-sans text-[0.65625rem] text-ok">{t('actual')}</span>}
            {branch.remota && <span className="shrink-0 font-sans text-[0.65625rem] text-ink-mute">{t('remota')}</span>}
            {branch.fecha !== null && <span className="shrink-0 font-sans text-[0.65625rem] text-ink-mute">{formatRelative(branch.fecha)}</span>}
          </li>
        ))}
      </ul>
      {data.ramasOmitidas > 0 && <p className="pt-1 text-xs text-amber-soft">{t('y {n} más que no se muestran', { n: data.ramasOmitidas })}</p>}
    </details>
  );
}

const ESTADOS: Record<GitChangeEstado, { letra: string; label: string; color: string }> = {
  modificado: { letra: 'M', label: msg('modificado'), color: 'text-run' },
  nuevo: { letra: 'A', label: msg('nuevo'), color: 'text-ok' },
  eliminado: { letra: 'D', label: msg('eliminado'), color: 'text-bad' },
  renombrado: { letra: 'R', label: msg('renombrado'), color: 'text-run' },
  conflicto: { letra: 'U', label: msg('conflicto'), color: 'text-amber-soft' },
};

function GitChangeRow({ change, selected, onSelect }: { change: ComponentGitChange; selected: boolean; onSelect: () => void }) {
  const estado = ESTADOS[change.estado];
  const title = `${change.rutaAnterior === null ? '' : `${change.rutaAnterior} → `}${change.ruta}`;
  return (
    <li>
      <button type="button" className={`${ROW} pl-2 ${selected ? 'text-amber' : ''}`} onClick={onSelect}>
        <span className={`shrink-0 font-bold ${estado.color}`} title={t(estado.label)}>{estado.letra}</span>
        <span className="min-w-0 flex-1 truncate" title={title}>{change.ruta}</span>
        {change.preparado && <span className="shrink-0 text-[0.65625rem] text-ink-mute">{t('preparado')}</span>}
      </button>
    </li>
  );
}

/** El estado de git de la carpeta: cambios sin commitear y últimos commits. Solo lectura. */
function GitList({ projectId, componentId, selection, onSelect }: ComponentRef & { selection: Selection | null; onSelect: (selection: Selection) => void }) {
  const queryClient = useQueryClient();
  const status = useGitStatus({ projectId, componentId });
  const data = status.data;
  const refresh = (): void => void queryClient.invalidateQueries({ queryKey: ['component-git-diff', projectId, componentId] }).then(() => status.refetch());
  if (status.isPending) return <p className="px-2 py-1 text-sm text-ink-mute">{t('Cargando…')}</p>;
  if (status.isError) return <p role="alert" className="px-2 py-1 text-sm text-bad">{status.error.message}</p>;
  if (data === undefined || !data.repo) return <p className="px-2 py-1 text-sm text-ink-mute">{t('Esta carpeta no está en un repositorio git.')}</p>;
  return (
    <div className="space-y-3 p-1">
      <div className="flex items-center justify-end px-1">
        <button type="button" className={SMALL_BTN} disabled={status.isFetching} onClick={refresh}>{status.isFetching ? t('Actualizando…') : t('Actualizar')}</button>
      </div>
      <BranchList data={data} />
      <section aria-label={t('Sin commitear')}>
        <h4 className="px-1 pb-1 text-xs font-semibold text-ink-dim">{t('Sin commitear')} ({data.cambios.length})</h4>
        {data.cambios.length === 0 ? (
          <p className="px-1 text-xs text-ink-mute">{t('No hay cambios.')}</p>
        ) : (
          <ul>
            {data.cambios.map((change) => (
              <GitChangeRow key={change.ruta} change={change} selected={sameSelection(selection, { tipo: 'cambio', ruta: change.ruta })} onSelect={() => onSelect({ tipo: 'cambio', ruta: change.ruta })} />
            ))}
          </ul>
        )}
        {data.ocultos > 0 && <p className="px-1 pt-1 text-xs text-amber-soft">{plural(data.ocultos, '{n} cambio no se muestra: parece un secreto', '{n} cambios no se muestran: parecen secretos')}</p>}
      </section>
      <section aria-label={t('Últimos commits')}>
        <h4 className="px-1 pb-1 text-xs font-semibold text-ink-dim">{t('Últimos commits')}</h4>
        {data.commits.length === 0 ? (
          <p className="px-1 text-xs text-ink-mute">{t('Todavía no hay commits.')}</p>
        ) : (
          <ul>
            {data.commits.map((commit) => (
              <li key={commit.hash}>
                <button type="button" className={`${ROW} items-start pl-2 ${sameSelection(selection, { tipo: 'commit', hash: commit.hash, mensaje: commit.mensaje }) ? 'text-amber' : ''}`} onClick={() => onSelect({ tipo: 'commit', hash: commit.hash, mensaje: commit.mensaje })}>
                  <span className="shrink-0 text-run">{commit.corto}</span>
                  <span className="min-w-0 flex-1 font-sans">
                    <span className="block truncate" title={commit.mensaje}>{commit.mensaje}</span>
                    <span className="block truncate text-[0.65625rem] text-ink-mute">{`${commit.autor} · ${formatRelative(commit.fecha)}`}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ViewerHeader({ titulo, onBack, children }: { titulo: string; onBack: () => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" className={`${SMALL_BTN} md:hidden`} onClick={onBack}>{t('← Volver')}</button>
      <span className="min-w-0 flex-1 truncate font-mono text-xs font-semibold" title={titulo}>{titulo}</span>
      {children}
    </div>
  );
}

function GitDiffView({ projectId, componentId, selection, onBack }: ComponentRef & { selection: Exclude<Selection, { tipo: 'archivo' }>; onBack: () => void }) {
  const key = selection.tipo === 'cambio' ? selection.ruta : selection.hash;
  const view = useQuery({
    queryKey: ['component-git-diff', projectId, componentId, selection.tipo, key],
    queryFn: () => (selection.tipo === 'cambio' ? api.componentGitChange(projectId, componentId, selection.ruta) : api.componentGitCommit(projectId, componentId, selection.hash)),
  });
  const data = view.data;
  return (
    <div className="space-y-2">
      <ViewerHeader titulo={selection.tipo === 'cambio' ? selection.ruta : selection.mensaje} onBack={onBack} />
      {view.isPending && <p className="text-sm text-ink-mute">{t('Cargando…')}</p>}
      {view.isError && <p role="alert" className="text-sm text-bad">{view.error.message}</p>}
      {data?.truncado === true && <p className="text-xs text-amber-soft">{t('El diff es muy grande: se muestra solo una parte.')}</p>}
      {data !== undefined && (data.diff === '' ? <p className={EMPTY}>{t('Sin cambios de contenido.')}</p> : <DiffView diff={data.diff} />)}
    </div>
  );
}

function FileView({ projectId, componentId, ruta, onBack }: ComponentRef & { ruta: string; onBack: () => void }) {
  const [source, setSource] = useState(false);
  const view = useQuery({ queryKey: ['component-file', projectId, componentId, ruta], queryFn: () => api.componentFile(projectId, componentId, ruta) });
  const data = view.data;
  return (
    <div className="space-y-2">
      <ViewerHeader titulo={ruta} onBack={onBack}>
        {data?.markdown === true && (
          <button type="button" className={SMALL_BTN} onClick={() => setSource(!source)}>
            {source ? t('Ver formateado') : t('Ver fuente')}
          </button>
        )}
      </ViewerHeader>
      {view.isPending && <p className="text-sm text-ink-mute">{t('Cargando…')}</p>}
      {view.isError && <p role="alert" className="text-sm text-bad">{view.error.message}</p>}
      {data !== undefined && (
        <>
          <p className="text-xs text-ink-mute">{`${formatSize(data.tamano)} · ${t('modificado {cuando}', { cuando: formatRelative(data.modificadoAt) })}`}</p>
          {data.truncado && <p className="text-xs text-amber-soft">{t('El archivo es muy grande: se muestra solo el principio.')}</p>}
          {data.contenido === null ? (
            <p className={EMPTY}>{t('Archivo binario: no se puede mostrar.')}</p>
          ) : data.markdown && !source ? (
            <div className="max-h-[70vh] overflow-auto rounded-md border border-line p-3"><Markdown texto={data.contenido} /></div>
          ) : (
            <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words rounded-md border border-line bg-panel p-3 font-mono text-xs">{data.contenido}</pre>
          )}
        </>
      )}
    </div>
  );
}
