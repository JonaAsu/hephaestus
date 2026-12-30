import type { ReactNode } from 'react';
import { msg } from '../i18n';
import type { Route } from './router';

export interface NavItem {
  route: Route;
  label: string;
  icon: ReactNode;
}
export interface NavGroup {
  id: string;
  title: string;
  items: NavItem[];
}

/**
 * El menú, agrupado: en la barra de arriba cada grupo es un desplegable y en el lateral, una sección con su título. Un grupo
 * con un solo módulo se muestra como un enlace suelto. Base de datos no es un módulo: es una sección de Configuración.
 * Configuración y Preferencias van aparte (`SETTINGS_ITEMS`).
 */
export const MENU: readonly NavGroup[] = [
  {
    id: 'inicio',
    title: msg('Tablero'),
    items: [
      {
        route: 'tablero',
        label: msg('Tablero'),
        icon: (
          <>
            <rect x="1.5" y="2" width="3.6" height="12" rx="1" />
            <rect x="6.2" y="2" width="3.6" height="8" rx="1" />
            <rect x="10.9" y="2" width="3.6" height="10" rx="1" />
          </>
        ),
      },
    ],
  },
  {
    id: 'trabajo',
    title: msg('Trabajo'),
    items: [
      {
        route: 'proyectos',
        label: msg('Proyectos'),
        icon: (
          <>
            <path d="M1.8 4.2c0-.7.5-1.2 1.2-1.2h3l1.4 1.6H13c.7 0 1.2.5 1.2 1.2v6.2c0 .7-.5 1.2-1.2 1.2H3c-.7 0-1.2-.5-1.2-1.2z" strokeLinejoin="round" />
          </>
        ),
      },
    ],
  },
  {
    id: 'actividad',
    title: msg('Actividad'),
    items: [
      { route: 'ejecuciones', label: msg('Ejecuciones'), icon: <path d="M4.5 2.5l8 5.5-8 5.5z" strokeLinejoin="round" /> },
      {
        route: 'sesiones',
        label: msg('Sesiones'),
        icon: (
          <>
            <path d="M3 4.5l3 3-3 3" />
            <path d="M8 11.5h5" />
          </>
        ),
      },
      {
        route: 'informes',
        label: msg('Informes'),
        icon: (
          <>
            <path d="M2.5 13.5h11" />
            <rect x="3.5" y="8" width="2.2" height="5.5" rx=".5" />
            <rect x="7" y="4.5" width="2.2" height="9" rx=".5" />
            <rect x="10.5" y="6.5" width="2.2" height="7" rx=".5" />
          </>
        ),
      },
      {
        route: 'archivo',
        label: msg('Archivo'),
        icon: (
          <>
            <rect x="1.8" y="2.5" width="12.4" height="3.4" rx=".8" />
            <path d="M3 5.9v6.3c0 .7.5 1.3 1.2 1.3h7.6c.7 0 1.2-.6 1.2-1.3V5.9" />
            <path d="M6.3 8.6h3.4" />
          </>
        ),
      },
    ],
  },
  {
    id: 'ajustes',
    title: msg('Ajustes'),
    items: [
      {
        route: 'agentes',
        label: msg('Agentes'),
        icon: (
          <>
            <circle cx="8" cy="5.5" r="2.5" />
            <path d="M3 13.5c.6-2.6 2.6-4 5-4s4.4 1.4 5 4" />
          </>
        ),
      },
      {
        route: 'conexiones',
        label: msg('Conexiones'),
        icon: (
          <>
            <ellipse cx="8" cy="3.8" rx="5" ry="1.8" />
            <path d="M3 3.8v8.4c0 1 2.2 1.8 5 1.8s5-.8 5-1.8V3.8" />
            <path d="M3 8c0 1 2.2 1.8 5 1.8s5-.8 5-1.8" />
          </>
        ),
      },
    ],
  },
];

/** Lo que va aparte, después del estado: en el borde derecho de la barra de arriba y al pie del lateral. */
export const SETTINGS_ITEMS: readonly NavItem[] = [
  {
    route: 'configuracion',
    label: msg('Configuración'),
    icon: (
      <>
        <path d="M2 4.5h12M2 8h12M2 11.5h12" />
        <circle cx="5.5" cy="4.5" r="1.6" fill="var(--color-panel)" />
        <circle cx="10.5" cy="8" r="1.6" fill="var(--color-panel)" />
        <circle cx="6.5" cy="11.5" r="1.6" fill="var(--color-panel)" />
      </>
    ),
  },
  {
    route: 'preferencias',
    label: msg('Preferencias'),
    icon: (
      <>
        <path d="M2 4.5h6M12 4.5h2M2 11.5h2M8 11.5h6" strokeLinecap="round" />
        <circle cx="10" cy="4.5" r="1.8" />
        <circle cx="6" cy="11.5" r="1.8" />
      </>
    ),
  },
];

export function NavIcon({ children, className = 'size-5' }: { children: ReactNode; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true" className={`shrink-0 ${className}`}>
      {children}
    </svg>
  );
}
