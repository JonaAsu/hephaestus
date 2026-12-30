import { SearchDialog } from '../features/search/SearchDialog';
import { useEffect, useState, type ReactNode } from 'react';
import { useAgents, useApprovals, useHealth } from '../api/hooks';
import { plural, t } from '../i18n';
import { BrandMark } from '../components/BrandMark';
import { Snackbar } from '../components/Snackbar';
import { ApprovalDialog } from '../features/approvals/ApprovalDialog';
import { nextToShow, pruneDismissed } from '../features/approvals/approvals-model';
import { usePrefs } from '../prefs/store';
import { choose } from '../prefs/choose';
import { MENU, NavIcon, SETTINGS_ITEMS, type NavItem } from './menu';
import { TopMenu } from './TopMenu';
import { buildHash, type Route } from './router';

/** Dónde se dibuja el menú: lateral abierto, lateral cerrado (solo íconos) o panel del celular. */
type Mode = 'abierto' | 'cerrado' | 'telefono';

const PHONE_ROW = 'mx-2 mb-1 flex min-h-12 items-center gap-3 rounded-2xl border px-6 py-3 text-left text-base font-medium';
const PHONE_ACTIVE = 'border-amber/40 bg-amber/12';
const PHONE_IDLE = 'border-line bg-card hover:border-amber/30 hover:bg-amber/10';
const SIDE_ROW = 'relative flex h-12 w-full shrink-0 items-center border-b border-line/50 text-left text-xs text-ink hover:bg-amber/8 focus-visible:-outline-offset-2';
const SIDE_ACTIVE = "bg-amber/12 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-amber before:content-['']";
const rowClass = (mode: Mode, active = false): string =>
  mode === 'telefono' ? `${PHONE_ROW} ${active ? PHONE_ACTIVE : PHONE_IDLE}` : `${SIDE_ROW} ${active ? SIDE_ACTIVE : ''}`;

/** Contenido de una fila: el ícono en una columna del ancho del menú cerrado, así no se mueve al abrirlo. */
function RowContent({ mode, icon, label, active = false, end }: { mode: Mode; icon: ReactNode; label: string; active?: boolean; end?: ReactNode }) {
  return (
    <>
      <span className={`grid shrink-0 place-items-center ${mode === 'telefono' ? 'size-6 text-amber' : `w-(--lateral-cerrado) ${active ? 'text-amber' : ''}`}`}>
        <NavIcon className={mode === 'telefono' ? 'size-6' : 'size-5'}>{icon}</NavIcon>
      </span>
      {/* Cerrado, el nombre sigue siendo el accesible (lectores de pantalla) pero no se ve. */}
      <span className={mode === 'cerrado' ? 'sr-only' : 'min-w-0 flex-1 truncate'}>{label}</span>
      {mode !== 'cerrado' && end}
    </>
  );
}

function NavLink({ item, active, mode, compact = false }: { item: NavItem; active: boolean; mode: Mode; compact?: boolean }) {
  return (
    <a href={buildHash(item.route)} aria-current={active ? 'page' : undefined} title={mode === 'cerrado' ? t(item.label) : undefined} className={compact ? `flex min-h-12 min-w-0 items-center gap-1.5 rounded-2xl border px-2 text-sm font-medium ${active ? PHONE_ACTIVE : PHONE_IDLE}` : rowClass(mode, active)}>
      <RowContent mode={mode} icon={item.icon} label={t(item.label)} active={active} />
    </a>
  );
}

/** El logo lleva al tablero desde cualquier forma del menú (la barra de arriba tiene el suyo en `TopMenu`). */
function HomeLink({ className, onClick, children }: { className: string; onClick?: () => void; children: ReactNode }) {
  return <a href={buildHash('tablero')} aria-label={t('Ir al tablero')} title={t('Ir al tablero')} onClick={onClick} className={className}>{children}</a>;
}

const SEARCH_ICON = (
  <>
    <circle cx="7" cy="7" r="4.2" />
    <path d="M10.2 10.2l3.3 3.3" strokeLinecap="round" />
  </>
);

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const health = useHealth();
  const agents = useAgents();
  const activos = health.data?.runsActivos ?? 0;
  const { sidebarCollapsed: collapsed, menuMode } = usePrefs();
  const hidden: Route[] = [];
  const groups = MENU.map((group) => ({ ...group, items: group.items.filter((item) => !hidden.includes(item.route)) }));
  const settings = SETTINGS_ITEMS.filter((item) => !hidden.includes(item.route));
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  // Ctrl/⌘ + K abre la búsqueda global desde cualquier pantalla.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearching(true);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // En el celular, el panel del menú se cierra al cambiar de módulo y con Escape.
  useEffect(() => setMobileOpen(false), [route]);
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.querySelector<HTMLElement>('#menu-movil nav a')?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  const approvals = useApprovals();
  const pending = approvals.data ?? [];
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  // Las que ya no están pendientes (venció o se resolvió) se olvidan; las descartadas siguen pendientes, solo ocultas.
  const alive = pruneDismissed(dismissed, pending);
  const current = nextToShow(pending, alive);

  const estado = health.isError ? t('servidor sin respuesta') : activos > 0 ? plural(activos, '{n} run en curso', '{n} runs en curso') : t('sin runs en curso');
  const agentCount = agents.data?.length ?? 0;
  const agentes = `${plural(agentCount, '{n} agente', '{n} agentes')}${health.data ? ` · v${health.data.version}` : ''}`;
  const permisos = plural(pending.length, '{n} permiso pendiente', '{n} permisos pendientes');
  const dot = `size-2 shrink-0 rounded-full ${activos > 0 ? 'bg-run' : health.isError ? 'bg-bad' : 'bg-ok'}`;

  const search = (): void => {
    setMobileOpen(false);
    setSearching(true);
  };
  const answer = (): void => setDismissed(new Set());
  const waiting = pending.length > 0 && current === undefined;

  /** El contenido del menú: el mismo en el lateral y en el panel que se abre en el celular. */
  const menu = (mode: Mode): ReactNode => (
    <>
      <div className={`min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain ${mode === 'telefono' ? 'py-4' : ''}`}>
        <button type="button" onClick={search} title={mode === 'cerrado' ? t('Buscar') : undefined} className={mode === 'telefono' ? `${rowClass(mode)} w-[calc(100%-1rem)]` : rowClass(mode)}>
          <RowContent mode={mode} icon={SEARCH_ICON} label={t('Buscar')} end={mode === 'abierto' && <kbd className="pr-4 font-mono text-[0.6875rem] text-ink-mute">{'⌘K'}</kbd>} />
        </button>
        <nav aria-label={t('Principal')}>
          {groups.map((group, i) => {
            const links = group.items.map((item) => <NavLink key={item.route} item={item} active={item.route === route} mode={mode} />);
            if (links.length === 1) return links[0];
            return (
              <div key={group.id} role="group" aria-label={t(group.title)}>
                {/* Cerrado no entra el título: separa una línea. */}
                {mode === 'cerrado'
                  ? i > 0 && <div aria-hidden="true" className="mx-4 my-1.5 h-0.5 rounded-full bg-line-strong" />
                  : <p aria-hidden="true" className={`pb-1.5 pt-4 text-[0.6875rem] font-semibold uppercase tracking-widest text-ink-mute ${mode === 'telefono' ? 'px-8' : 'px-5'}`}>{t(group.title)}</p>}
                {links}
              </div>
            );
          })}
        </nav>
      </div>

      {waiting && (
        <button
          type="button"
          onClick={answer}
          title={mode === 'cerrado' ? t('{permisos}: tocá para responder', { permisos }) : undefined}
          className={`shrink-0 rounded-lg border border-amber/60 bg-amber/10 text-xs font-semibold text-amber hover:bg-amber/20 ${mode === 'cerrado' ? 'mx-auto my-2 grid size-11 place-items-center' : 'mx-3 my-2 min-h-11 px-3 py-2 text-left'}`}
        >
          {mode === 'cerrado' ? (
            <>
              <span aria-hidden="true">{pending.length}</span>
              <span className="sr-only">{t('{permisos}: tocá para responder', { permisos })}</span>
            </>
          ) : (
            <>
              {permisos}
              <span className="block font-normal text-ink-soft">{t('Tocá para responder')}</span>
            </>
          )}
        </button>
      )}

      <div className={`flex shrink-0 items-center py-2 text-xs text-ink-soft ${mode === 'telefono' ? 'gap-3 px-6' : ''}`} aria-label={t('Estado')} title={mode === 'cerrado' ? `${estado} · ${agentes}` : undefined}>
        <span className={`grid shrink-0 place-items-center ${mode === 'telefono' ? 'size-6' : 'w-(--lateral-cerrado)'}`}>
          <span className={dot} aria-hidden="true" />
        </span>
        <span className={mode === 'cerrado' ? 'sr-only' : 'min-w-0'}>
          <span className="block truncate">{estado}</span>
          <span className="block truncate font-mono text-[0.6875rem] text-ink-mute">{agentes}</span>
        </span>
      </div>
      {/* En el celular van lado a lado (si el texto grande no lo permite, uno debajo del otro). */}
      <nav
        aria-label={t('Ajustes de la aplicación')}
        className={mode === 'telefono' ? 'grid shrink-0 grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2 px-2 pb-3 pt-1' : 'shrink-0 border-t border-line/50 pb-2 [&>a:last-child]:border-b-0'}
      >
        {settings.map((item) => <NavLink key={item.route} item={item} active={item.route === route} mode={mode} compact={mode === 'telefono'} />)}
      </nav>
    </>
  );
  const routeLabel = [...MENU.flatMap((group) => group.items), ...SETTINGS_ITEMS].find((item) => item.route === route)?.label ?? '';
  const toggleLabel = collapsed ? t('Expandir el menú') : t('Contraer el menú');

  return (
    <div className={`flex h-full flex-col ${menuMode === 'sidebar' ? 'lateral:flex-row' : ''}`}>
      {searching && <SearchDialog onClose={() => setSearching(false)} />}
      {/* Celular (mobile-first): una barra arriba con el módulo actual; el menú se abre en un panel. */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line bg-panel px-3 lateral:hidden">
        <button
          type="button"
          onClick={() => setMobileOpen(true)}
          aria-expanded={mobileOpen}
          aria-controls="menu-movil"
          aria-label={t('Abrir el menú')}
          className="grid size-11 shrink-0 place-items-center rounded-lg text-ink hover:bg-overlay"
        >
          <NavIcon><path d="M2.5 4h11M2.5 8h11M2.5 12h11" strokeLinecap="round" /></NavIcon>
        </button>
        <HomeLink className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-overlay"><BrandMark size={28} /></HomeLink>
        <p className="min-w-0 flex-1 truncate text-sm font-bold">{t(routeLabel)}</p>
        {waiting && (
          <button type="button" onClick={answer} className="grid h-11 min-w-11 place-items-center rounded-full border border-amber/60 bg-amber/10 px-2.5 text-xs font-bold text-amber" aria-label={t('{permisos}: tocá para responder', { permisos })}>
            {pending.length}
          </button>
        )}
        <span className={dot} role="img" aria-label={estado} title={`${estado} · ${agentes}`} />
      </header>

      {menuMode === 'header' ? (
        <TopMenu groups={groups} route={route}>
          <button type="button" onClick={search} aria-label={t('Buscar')} title={`${t('Buscar')} (⌘K)`} className="grid size-11 place-items-center rounded-md hover:bg-overlay pointer-fine:size-9">
            <NavIcon className="size-4">{SEARCH_ICON}</NavIcon>
          </button>
          {waiting && (
            <button type="button" onClick={answer} title={permisos} aria-label={t('{permisos}: tocá para responder', { permisos })} className="grid h-11 min-w-11 place-items-center rounded-full border border-amber/60 bg-amber/10 px-2 text-xs font-bold text-amber pointer-fine:h-9 pointer-fine:min-w-9">
              {pending.length}
            </button>
          )}
          <span className="grid size-6 place-items-center" role="img" aria-label={`${t('Estado')}: ${estado}. ${agentes}`} title={`${estado} · ${agentes}`}>
            <span className={dot} />
          </span>
          <nav aria-label={t('Ajustes de la aplicación')} className="flex items-center gap-1">
            {settings.map((item) => (
              <a
                key={item.route}
                href={buildHash(item.route)}
                aria-current={item.route === route ? 'page' : undefined}
                aria-label={t(item.label)}
                title={t(item.label)}
                className={`grid size-11 place-items-center rounded-md pointer-fine:size-9 ${item.route === route ? 'bg-amber/12 text-amber' : 'hover:bg-overlay'}`}
              >
                <NavIcon className="size-4">{item.icon}</NavIcon>
              </a>
            ))}
          </nav>
        </TopMenu>
      ) : (
        <aside
          id="menu-principal"
          data-colapsado={collapsed}
          className={`relative z-30 hidden shrink-0 flex-col border-r border-line bg-canvas transition-[width] duration-300 lateral:flex ${collapsed ? 'w-(--lateral-cerrado)' : 'w-(--lateral)'}`}
        >
          <HomeLink className="flex h-15 shrink-0 items-center overflow-hidden hover:bg-amber/8 focus-visible:-outline-offset-2">
            <span className="grid w-(--lateral-cerrado) shrink-0 place-items-center"><BrandMark size={collapsed ? 30 : 38} /></span>
            {!collapsed && (
              <div className="min-w-0 leading-tight">
                <p className="text-sm font-bold tracking-widest">{'HEPHAESTUS'}</p>
                <p className="truncate text-[0.6875rem] text-ink-mute">{t('orquestador de agentes IA')}</p>
              </div>
            )}
          </HomeLink>
          <button
            type="button"
            onClick={() => choose({ sidebarCollapsed: !collapsed }, { alcance: 'app', silencioso: true })}
            aria-expanded={!collapsed}
            aria-controls="menu-principal"
            aria-label={toggleLabel}
            title={collapsed ? toggleLabel : undefined}
            className={SIDE_ROW}
          >
            <RowContent mode={collapsed ? 'cerrado' : 'abierto'} icon={<path d={collapsed ? 'M2.5 4h11M2.5 8h11M2.5 12h11' : 'M4 4l8 8M12 4l-8 8'} strokeLinecap="round" />} label={toggleLabel} />
          </button>
          {menu(collapsed ? 'cerrado' : 'abierto')}
        </aside>
      )}

      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex bg-black/60 lateral:hidden" onClick={(e) => e.target === e.currentTarget && setMobileOpen(false)}>
          <div id="menu-movil" role="dialog" aria-modal="true" aria-label={t('Menú')} className="flex h-full w-80 max-w-[88vw] flex-col border-r border-line bg-canvas shadow-2xl">
            <div className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3">
              {/* Estando ya en el tablero la ruta no cambia: el panel se cierra acá. */}
              <HomeLink onClick={() => setMobileOpen(false)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg hover:bg-overlay">
                <BrandMark size={28} />
                <span className="truncate text-sm font-bold tracking-widest">{'HEPHAESTUS'}</span>
              </HomeLink>
              <button type="button" onClick={() => setMobileOpen(false)} aria-label={t('Cerrar el menú')} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-overlay">
                <NavIcon><path d="M4 4l8 8M12 4l-8 8" strokeLinecap="round" /></NavIcon>
              </button>
            </div>
            {menu('telefono')}
          </div>
        </div>
      )}

      <main className="min-h-0 min-w-0 flex-1">{children}</main>
      {current && (
        <ApprovalDialog
          key={current.id}
          approval={current}
          position={pending.indexOf(current) + 1}
          total={pending.length}
          onDismiss={() => setDismissed(new Set([...alive, current.id]))}
        />
      )}
      <Snackbar />
    </div>
  );
}
