import { formatDateTime } from '../../lib/dates';
import { useEffect, useRef } from 'react';
import type { SessionView } from '@aisd/core';
import type { AgentSummary, ProjectSummary } from '../../api/client';
import { Select } from '../../components/Select';
import { SidePanelToggle } from '../../components/SidePanelToggle';
import { msg, plural, t } from '../../i18n';
import { agentColor, legible, tint } from '../../lib/agent-style';
import { formatRelative, formatTokens, shortPath } from '../../lib/format';
import { domainsOf } from '../../lib/domains';
import type { SessionEstado, SessionFilter, SessionGroup } from './sessions-model';
import { formatBytes, isHeavySession, visibleOrderSessions } from './sessions-model';

const ESTADOS: Array<{ id: SessionEstado; label: string }> = [
  { id: 'todas', label: msg('Todas') },
  { id: 'libres', label: msg('Libres') },
  { id: 'ocupadas', label: msg('Ocupadas') },
  { id: 'vinculadas', label: msg('Vinculadas') },
  { id: 'sin-vincular', label: msg('Sin vincular') },
];

interface SessionListProps {
  /** Clases de visibilidad (en el celular la lista se oculta mientras se ve una sesión). */
  className?: string;
  agents: readonly AgentSummary[];
  agentId: string;
  onAgent: (id: string) => void;
  projects: readonly ProjectSummary[];
  /** Los grupos ya filtrados y por dominio. */
  groups: readonly SessionGroup[];
  total: number;
  filter: SessionFilter;
  onFilter: (filter: SessionFilter) => void;
  collapsed: ReadonlySet<string>;
  onToggleDomain: (name: string) => void;
  selectedRef: string | null;
  onSelect: (ref: string) => void;
  archivedCount: number;
  fetching: boolean;
  onRescan: () => void;
  /** Pliega la lista (desde `lg`: en el celular la lista ocupa toda la pantalla). */
  onCollapse?: () => void;
}

/**
 * Lista de sesiones agrupada por dominio: buscador (atajo «/»), filtros (agente, dominio, estado, archivadas) y una
 * fila compacta por sesión. ↑/↓ recorren las sesiones visibles. Es el gemelo de `ProjectList` para Sesiones.
 */
export function SessionList({ className = 'flex', agents, agentId, onAgent, projects, groups, total, filter, onFilter, collapsed, onToggleDomain, selectedRef, onSelect, archivedCount, fetching, onRescan, onCollapse }: SessionListProps) {
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const order = visibleOrderSessions(groups, collapsed);
  const dominios = domainsOf(projects);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      const typing = target !== null && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === '/' && !typing && !event.metaKey && !event.ctrlKey && document.querySelector('[role="dialog"]') === null) {
        event.preventDefault();
        search.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const move = (delta: number): void => {
    if (order.length === 0) return;
    const index = order.findIndex((s) => s.sessionRef === selectedRef);
    const next = order[index === -1 ? 0 : Math.min(order.length - 1, Math.max(0, index + delta))]!;
    onSelect(next.sessionRef);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-session="${CSS.escape(next.sessionRef)}"]`)?.focus());
  };

  const select = `w-full rounded-lg border border-line-strong bg-card px-2.5 py-1.5 text-xs text-ink outline-none focus:border-amber`;

  return (
    // Con ancho, la lista es una tabla: los filtros van en una fila y cada dato en su columna (depende del panel, no de la pantalla).
    <div className={`${className} @container min-h-0 flex-col border-line lg:border-r`}>
      <div className="flex flex-col gap-2.5 border-b border-line p-3 @[46rem]:flex-row @[46rem]:flex-wrap @[46rem]:items-center">
        {agents.length > 1 && (
          <div className="@[46rem]:w-40 @[46rem]:shrink-0">
          <Select
            label={t('Agente')}
            value={agentId}
            onChange={onAgent}
            className={select}
            options={agents.map((a) => ({ value: a.id, label: a.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: agentColor(a.id, a.tipo) }} aria-hidden="true" /> }))}
          />
          </div>
        )}
        <div className="flex items-center gap-2 @[46rem]:min-w-48 @[46rem]:flex-1">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-line-strong bg-card px-3 py-1.5 focus-within:border-amber">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="var(--color-ink-mute)" strokeWidth="1.5" aria-hidden="true">
            <circle cx="7" cy="7" r="4.2" />
            <path d="M10.2 10.2L14 14" />
          </svg>
          <span className="sr-only">{t('Buscar sesiones')}</span>
          <input
            ref={search}
            type="search"
            value={filter.texto}
            onChange={(e) => onFilter({ ...filter, texto: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                move(0);
              }
            }}
            placeholder={t('Buscar por título, ruta, rama, proyecto…')}
            className="w-full bg-transparent text-sm outline-none placeholder:text-ink-mute"
          />
          <button type="button" onClick={onRescan} disabled={fetching} aria-label={t('Reescanear')} title={t('Reescanear')} className="grid size-7 shrink-0 place-items-center rounded text-ink-mute hover:text-ink disabled:opacity-40">
            <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true" className={fetching ? 'animate-spin' : ''}>
              <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
              <path d="M13.5 2v3h-3" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </label>
          {onCollapse !== undefined && <SidePanelToggle collapsed={false} label={t('Ocultar la lista de sesiones')} onToggle={onCollapse} className="hidden lg:grid" />}
        </div>
        <div className="grid grid-cols-2 gap-2 @[46rem]:w-72 @[46rem]:shrink-0">
          {dominios.length > 1 && (
            <Select
              label={t('Filtrar por dominio')}
              placeholder={t('Todos los dominios')}
              value={filter.dominio ?? ''}
              onChange={(value) => onFilter({ ...filter, dominio: value === '' ? null : value })}
              className={select}
              options={[{ value: '', label: t('Todos los dominios') }, ...dominios.map((d) => ({ value: d.nombre, label: d.nombre, icon: <span className="size-2 rounded-full" style={{ backgroundColor: d.color }} aria-hidden="true" /> }))]}
            />
          )}
          <Select
            label={t('Filtrar por estado')}
            value={filter.estado}
            onChange={(value) => onFilter({ ...filter, estado: value as SessionEstado })}
            className={select}
            options={ESTADOS.map((e) => ({ value: e.id, label: t(e.label) }))}
          />
        </div>
        {archivedCount > 0 && (
          <label className="flex items-center gap-2 text-xs text-ink-soft">
            <input type="checkbox" checked={filter.archivadas} onChange={(e) => onFilter({ ...filter, archivadas: e.target.checked })} className="accent-amber" />
            {t('Incluir archivadas ({n})', { n: archivedCount })}
          </label>
        )}
      </div>

      <div aria-hidden="true" className="hidden items-center gap-3 border-b border-line py-1.5 pl-[1.125rem] pr-7 text-[0.6875rem] font-semibold text-ink-mute @2xl:flex">
        <span className="min-w-0 flex-1 pl-5">{t('Sesión')}</span>
        <span className={COL_CARPETA}>{t('Carpeta')}</span>
        <span className={COL_RAMA}>{t('Rama')}</span>
        <span className={COL_PROYECTOS}>{t('Proyectos')}</span>
        <span className={COL_TAMANO}>{t('Tamaño')}</span>
        <span className={COL_CONTEXTO}>{t('Contexto')}</span>
        <span className={COL_ACTIVIDAD}>{t('Actividad')}</span>
      </div>

      <div
        ref={list}
        className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2 [scrollbar-gutter:stable]"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(e.key === 'ArrowDown' ? 1 : -1);
          }
        }}
      >
        {total === 0 && <p className="px-2 py-3 text-sm text-ink-mute">{filter.texto !== '' || filter.estado !== 'todas' || filter.dominio !== null ? t('Ninguna sesión coincide con el filtro.') : t('No hay sesiones locales para este agente.')}</p>}
        {groups.map((group) => {
          const key = group.dominio?.nombre ?? '∅';
          const isCollapsed = collapsed.has(key);
          return (
            <section key={key} aria-label={group.dominio?.nombre ?? t('General')}>
              <button
                type="button"
                aria-expanded={!isCollapsed}
                onClick={() => onToggleDomain(key)}
                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-xs font-bold uppercase tracking-wider hover:bg-overlay"
                style={{ color: legible(group.dominio?.color ?? 'var(--color-ink-mute)') }}
              >
                <svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true" className={`shrink-0 transition-transform ${isCollapsed ? '-rotate-90' : ''}`}>
                  <path d="M2.5 4.5L6 8l3.5-3.5" />
                </svg>
                <span className="truncate">{group.dominio?.nombre ?? t('General')}</span>
                <span className="font-mono text-[0.65625rem] font-normal normal-case text-ink-mute">{group.sessions.length}</span>
              </button>
              {!isCollapsed && (
                <ul className="mt-1 space-y-0.5">
                  {group.sessions.map((session) => (
                    <li key={session.sessionRef}>
                      <SessionRow session={session} selected={session.sessionRef === selectedRef} onSelect={() => onSelect(session.sessionRef)} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

// Columnas de la tabla: cada una aparece cuando el panel tiene lugar para ella.
const COL_CARPETA = 'hidden w-56 shrink-0 truncate @2xl:block';
const COL_RAMA = 'hidden w-28 shrink-0 truncate @4xl:block';
const COL_PROYECTOS = 'hidden w-40 shrink-0 truncate @5xl:block';
const COL_TAMANO = 'hidden w-16 shrink-0 text-right @4xl:block';
const COL_CONTEXTO = 'hidden w-16 shrink-0 text-right @3xl:block';
const COL_ACTIVIDAD = 'hidden w-20 shrink-0 text-right @2xl:block';

function SessionRow({ session, selected, onSelect }: { session: SessionView; selected: boolean; onSelect: () => void }) {
  const title = session.titulo ?? session.sessionRef;
  const pesada = isHeavySession(session);
  return (
    <button
      type="button"
      data-session={session.sessionRef}
      aria-current={selected ? 'true' : undefined}
      onClick={onSelect}
      className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left @2xl:py-1.5 ${selected ? 'bg-overlay text-ink' : 'text-ink-soft hover:bg-overlay hover:text-ink'} ${session.archivada ? 'opacity-60' : ''}`}
    >
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${session.ocupada ? 'bg-amber' : 'bg-ok'}`} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.8125rem] font-semibold">
          {title}
          {session.ocupada && <span className="sr-only"> {t('(ocupada)')}</span>}
        </span>
        <span className="block truncate font-mono text-[0.65625rem] text-ink-mute @2xl:hidden" title={session.cwd}>
          {shortPath(session.cwd)} · {formatRelative(session.ultimaActividad)}
        </span>
      </span>
      {/* Lo angosto resume el contexto y los vínculos en píldoras; lo ancho los da en sus columnas. */}
      {pesada && (
        <span className="shrink-0 rounded-full border border-amber/50 px-1.5 font-mono text-[0.625rem] text-amber-soft @3xl:hidden" title={t('Contexto pesado: {n} tokens', { n: formatTokens(session.contextoTokens!) })}>
          {formatTokens(session.contextoTokens!)}
        </span>
      )}
      {session.vinculos.length > 0 && (
        <span className="shrink-0 rounded-full border px-1.5 font-mono text-[0.625rem] @5xl:hidden" style={tint(session.vinculos[0]!.dominio?.color ?? 'var(--color-ink-mute)')} title={plural(session.vinculos.length, '{n} proyecto vinculado', '{n} proyectos vinculados')}>
          {session.vinculos.length}
        </span>
      )}
      <span className={`${COL_CARPETA} font-mono text-[0.6875rem] text-ink-mute`} title={session.cwd}>{shortPath(session.cwd)}</span>
      <span className={`${COL_RAMA} font-mono text-[0.6875rem] text-ink-mute`} title={session.rama ?? undefined}>{session.rama ?? '—'}</span>
      <span className={`${COL_PROYECTOS} text-xs text-ink-soft`} title={session.vinculos.map((v) => v.proyecto).join(', ')}>{session.vinculos.length === 0 ? '—' : session.vinculos.map((v) => v.proyecto).join(', ')}</span>
      <span className={`${COL_TAMANO} font-mono text-[0.6875rem] text-ink-mute`}>{formatBytes(session.bytes) || '—'}</span>
      <span className={`${COL_CONTEXTO} font-mono text-[0.6875rem] ${pesada ? 'text-amber-soft' : 'text-ink-mute'}`} title={pesada ? t('Contexto pesado: {n} tokens', { n: formatTokens(session.contextoTokens!) }) : undefined}>{session.contextoTokens === undefined ? '—' : formatTokens(session.contextoTokens)}</span>
      <span className={`${COL_ACTIVIDAD} font-mono text-[0.6875rem] text-ink-mute`} title={formatDateTime(session.ultimaActividad)}>{formatRelative(session.ultimaActividad)}</span>
    </button>
  );
}
