import { formatDateTime } from '../../lib/dates';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ArchiveEntry } from '@aisd/core';
import { navigate } from '../../app/router';
import { api } from '../../api/client';
import { useProjects } from '../../api/hooks';
import { SearchSelect } from '../../components/SearchSelect';
import { Select } from '../../components/Select';
import { Toggle } from '../../components/Toggle';
import { tint } from '../../lib/agent-style';
import { domainsOf } from '../../lib/domains';
import { formatRelative } from '../../lib/format';
import { plural, t } from '../../i18n';

const PAGE = 50;

/** Las archivadas cargadas, agrupadas por proyecto en el orden en que aparece cada uno (el de la más reciente primero). */
export function groupByProject(items: readonly ArchiveEntry[]): Array<{ proyecto: ArchiveEntry['proyecto']; dominio: ArchiveEntry['dominio']; items: ArchiveEntry[] }> {
  const groups = new Map<string, { proyecto: ArchiveEntry['proyecto']; dominio: ArchiveEntry['dominio']; items: ArchiveEntry[] }>();
  for (const item of items) {
    const group = groups.get(item.proyecto.id) ?? { proyecto: item.proyecto, dominio: item.dominio, items: [] };
    group.items.push(item);
    groups.set(item.proyecto.id, group);
  }
  return [...groups.values()];
}

/**
 * Archivo de tareas: lo hecho que ya salió del tablero. Se separa como el tablero (por dominio y por proyecto, con
 * cuántas hay en cada uno) y cada tarea abre su respuesta en la consola. La consulta es paginada y filtra en la base
 * (no se trae todo): con años de tareas sigue siendo instantánea.
 */
/** `proyecto`: filtro inicial (enlace `#/archivo?proyecto=<id>`). */
export function ArchivePage({ proyecto = null }: { proyecto?: string | null } = {}) {
  const queryClient = useQueryClient();
  const projects = useProjects();
  const [texto, setTexto] = useState('');
  const [dominioId, setDominioId] = useState('');
  const [projectId, setProjectId] = useState(proyecto ?? '');
  const [agrupar, setAgrupar] = useState(true);
  const [limit, setLimit] = useState(PAGE);

  const dominios = useMemo(() => {
    const ids = new Map((projects.data ?? []).flatMap((p) => (p.dominio ? [[p.dominio.nombre, p.dominio.id] as const] : [])));
    return domainsOf(projects.data ?? []).map((d) => ({ ...d, id: ids.get(d.nombre) ?? '' }));
  }, [projects.data]);

  const page = useQuery({
    queryKey: ['archive', texto, dominioId, projectId, limit],
    queryFn: () => api.archive({ texto, dominioId, projectId, limit, offset: 0 }),
    placeholderData: (previous) => previous, // al tipear no parpadea: se muestra lo anterior hasta que llega lo nuevo
  });

  const unarchive = useMutation({
    mutationFn: (id: string) => api.unarchiveTask(id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['archive'] });
      void queryClient.invalidateQueries({ queryKey: ['board'] });
    },
  });

  const items = useMemo(() => page.data?.items ?? [], [page.data]);
  const total = page.data?.total ?? 0;
  const proyectos = useMemo(() => page.data?.proyectos ?? [], [page.data]);
  const totalByProject = useMemo(() => new Map(proyectos.map((p) => [p.id, p.total])), [proyectos]);
  const groups = useMemo(() => groupByProject(items), [items]);

  const reset = () => setLimit(PAGE);

  const row = (item: ArchiveEntry) => (
    <article key={item.id} aria-label={item.titulo} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-card px-4 py-3">
      <div className="min-w-0 flex-1 basis-72">
        <h3 className="truncate text-[0.84375rem] font-semibold" title={item.titulo}>
          {item.titulo}
        </h3>
        {item.descripcion.trim() !== '' && <p className="line-clamp-1 text-xs text-ink-mute">{item.descripcion}</p>}
      </div>
      {!agrupar && (
        <span className="rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold" style={tint(item.dominio?.color ?? 'var(--color-ink-mute)')} title={item.dominio?.nombre}>
          {item.proyecto.nombre}
        </span>
      )}
      <span className="font-mono text-[0.6875rem] text-ink-mute" title={formatDateTime(item.archivadaAt)}>
        {t('archivada {cuando}', { cuando: formatRelative(item.archivadaAt) })}
      </span>
      {item.ultimoRun && (
        <button type="button" onClick={() => navigate('ejecuciones', { run: item.ultimoRun!.id })} className="text-xs font-semibold text-run hover:underline">
          {t('Ver consola →')}<span className="sr-only"> {t('de {titulo}', { titulo: item.titulo })}</span>
        </button>
      )}
      <button
        type="button"
        disabled={unarchive.isPending}
        onClick={() => unarchive.mutate(item.id)}
        className="rounded-md border border-line-strong px-2 py-1 text-xs font-semibold text-ink-soft hover:bg-panel hover:text-ink disabled:opacity-40"
      >
        {t('Desarchivar')}
      </button>
    </article>
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b border-line px-3 py-3 sm:px-5">
        <div>
          <h1 className="text-lg font-bold max-md:sr-only">{t('Archivo')}</h1>
          <p className="font-mono text-[0.6875rem] text-ink-mute">
            {plural(total, 'tareas hechas fuera del tablero · {n} archivada', 'tareas hechas fuera del tablero · {n} archivadas')}
          </p>
        </div>

        {dominios.length > 0 && (
          <div className="w-full sm:w-44">
            <Select
              label={t('Filtrar por dominio')}
              placeholder={t('Todos los dominios')}
              value={dominioId}
              options={[
                { value: '', label: t('Todos los dominios') },
                ...dominios.map((d) => ({ value: d.id, label: d.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: d.color }} aria-hidden="true" /> })),
              ]}
              onChange={(value) => {
                setDominioId(value);
                setProjectId(''); // el proyecto elegido puede ser de otro dominio
                reset();
              }}
              className="w-full rounded-lg border border-line-strong bg-card px-3 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
            />
          </div>
        )}

        <span className="grow" />
        <label className="flex items-center gap-2.5 text-xs font-semibold text-ink-soft">
          <Toggle label={t('Agrupar por proyecto')} checked={agrupar} onChange={setAgrupar} />
          {t('Agrupar por proyecto')}
        </label>
        <SearchSelect
          label={t('Filtrar por proyecto')}
          placeholder={t('Todos los proyectos')}
          value={projectId}
          options={[
            { id: '', label: t('Todos los proyectos') },
            ...proyectos.map((p) => ({ id: p.id, label: p.nombre, hint: `${p.dominio ? `${p.dominio.nombre} · ` : ''}${p.total}`, ...(p.dominio ? { color: p.dominio.color } : {}) })),
          ]}
          className="w-48 rounded-lg border border-line-strong bg-panel px-3 py-1.5 text-sm text-ink outline-none placeholder:text-ink-mute focus:border-amber"
          onPick={(id) => {
            setProjectId(id);
            reset();
          }}
        />
        <label className="flex items-center gap-2 rounded-lg border border-line-strong bg-card px-3 py-1.5">
          <span className="sr-only">{t('Buscar en el archivo')}</span>
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--color-ink-mute)" strokeWidth="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.2" />
            <path d="M10.2 10.2L14 14" />
          </svg>
          <input
            type="search"
            placeholder={t('Buscar título o descripción…')}
            value={texto}
            onChange={(e) => {
              setTexto(e.target.value);
              reset();
            }}
            className="w-40 bg-transparent text-sm outline-none placeholder:text-ink-mute"
          />
        </label>
      </header>

      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 sm:p-5">
        {unarchive.isError && <p role="alert" className="rounded-lg border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">{unarchive.error.message}</p>}
        {page.isError && <p role="alert" className="text-sm text-bad">{t('No se pudo cargar el archivo:')} {page.error.message}</p>}
        {page.isSuccess && total === 0 && (
          <p className="text-sm text-ink-mute">
            {texto === '' && projectId === '' && dominioId === ''
              ? t('No hay tareas archivadas. Desde el tablero: «Archivar» en una tarea hecha, o el archivado automático por días (Configuración).')
              : t('Nada en el archivo coincide con ese filtro.')}
          </p>
        )}

        {agrupar
          ? groups.map((group) => {
              const count = totalByProject.get(group.proyecto.id) ?? group.items.length;
              return (
                <section key={group.proyecto.id} aria-label={t('Proyecto {nombre}', { nombre: group.proyecto.nombre })} className="space-y-2 pb-3">
                  <h2 className="flex items-center gap-2 pt-1 text-sm font-bold">
                    <span className="rounded-full border px-2.5 py-0.5 text-xs font-semibold" style={tint(group.dominio?.color ?? 'var(--color-ink-mute)')}>
                      {group.proyecto.nombre}
                    </span>
                    {group.dominio && <span className="text-xs font-normal text-ink-mute">{group.dominio.nombre}</span>}
                    <span className="font-mono text-[0.6875rem] font-normal text-ink-mute">
                      {plural(count, '{n} archivada', '{n} archivadas')}
                      {group.items.length < count ? ` · ${t('{n} a la vista', { n: group.items.length })}` : ''}
                    </span>
                  </h2>
                  {group.items.map(row)}
                </section>
              );
            })
          : items.map(row)}

        {items.length < total && (
          <button
            type="button"
            onClick={() => setLimit((l) => l + 100)}
            className="w-full rounded-lg border border-line-strong px-3 py-2 text-sm font-semibold text-ink-soft hover:bg-overlay"
          >
            {t('Cargar más ({cargadas} de {total})', { cargadas: items.length, total })}
          </button>
        )}
      </div>
    </div>
  );
}
