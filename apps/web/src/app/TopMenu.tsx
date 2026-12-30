import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BrandMark } from '../components/BrandMark';
import { t } from '../i18n';
import { NavIcon, type NavGroup, type NavItem } from './menu';
import { buildHash, type Route } from './router';

const ITEM = 'relative flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-md px-3 text-sm hover:bg-overlay pointer-fine:h-9';
const ACTIVE = "bg-amber/12 after:absolute after:inset-x-2 after:bottom-0 after:h-[3px] after:rounded-full after:bg-amber after:content-['']";

/** Menú en una barra arriba (Preferencias → Navegación): un botón por grupo, así entra en cualquier ancho sin recortar nada. */
export function TopMenu({ groups, route, children }: { groups: readonly NavGroup[]; route: Route; children: ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => setOpen(null), [route]);
  useEffect(() => {
    if (open === null) return;
    // Safari no enfoca un botón al hacerle clic: con el foco solo no alcanza para saber que se tocó afuera.
    const onDown = (event: PointerEvent): void => {
      if (!nav.current?.contains(event.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const link = (item: NavItem, className: string): ReactNode => (
    <a key={item.route} href={buildHash(item.route)} aria-current={item.route === route ? 'page' : undefined} onClick={() => setOpen(null)} className={className}>
      <NavIcon className={`size-4 ${item.route === route ? 'text-amber' : ''}`}>{item.icon}</NavIcon>
      {t(item.label)}
    </a>
  );

  return (
    <header id="menu-superior" className="relative z-30 hidden h-15 shrink-0 items-center gap-4 border-b border-line bg-canvas px-5 lateral:flex">
      <a href={buildHash('tablero')} aria-label={t('Ir al tablero')} className="flex shrink-0 items-center gap-2.5">
        <BrandMark size={34} />
        <span className="hidden text-sm font-bold tracking-widest min-[1280px]:block">{'HEPHAESTUS'}</span>
      </a>
      <nav ref={nav} aria-label={t('Principal')} className="flex min-w-0 flex-1 items-center justify-center gap-1">
        {groups.map((group) => {
          const active = group.items.some((item) => item.route === route);
          if (group.items.length === 1) return link(group.items[0]!, `${ITEM} ${active ? ACTIVE : ''}`);
          const id = `menu-${group.id}`;
          const expanded = open === group.id;
          return (
            <div
              key={group.id}
              className="relative"
              onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen((current) => (current === group.id ? null : current))}
              onKeyDown={(e) => {
                if (e.key !== 'Escape' || !expanded) return;
                setOpen(null);
                e.currentTarget.querySelector('button')?.focus();
              }}
            >
              <button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setOpen(expanded ? null : group.id)} className={`${ITEM} ${active ? ACTIVE : ''}`}>
                {t(group.title)}
                <NavIcon className={`size-4 text-ink-mute transition-transform ${expanded ? 'rotate-180' : ''}`}><path d="M4 6l4 4 4-4" strokeLinecap="round" /></NavIcon>
              </button>
              <div id={id} hidden={!expanded} className="absolute left-0 top-full mt-1 min-w-52 rounded-md border border-line-strong bg-raised py-1 shadow-2xl">
                {group.items.map((item) => link(item, `flex min-h-11 items-center gap-3 px-4 text-sm hover:bg-overlay pointer-fine:min-h-9 ${item.route === route ? 'bg-amber/12 font-semibold' : ''}`))}
              </div>
            </div>
          );
        })}
      </nav>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </header>
  );
}
