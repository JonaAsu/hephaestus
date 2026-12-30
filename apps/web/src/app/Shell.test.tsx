// @vitest-environment jsdom
import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../test/fake-api';
import { renderWithClient } from '../test/render';
import { setPrefs, PREFS_STORAGE_KEY } from '../prefs/store';
import { Shell } from './Shell';

beforeEach(() => {
  window.localStorage.clear();
  installFakeApi();
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const toggle = () => screen.getByRole('button', { name: /(Contraer|Expandir) el menú/ });
const aside = () => document.getElementById('menu-principal')!;

describe('Shell — orden del menú', () => {
  it('los módulos van agrupados; Base de datos no es un módulo', async () => {
    renderWithClient(<Shell route="configuracion">x</Shell>);
    const main = screen.getByRole('navigation', { name: 'Principal' });
    const names = (group: string) => within(within(main).getByRole('group', { name: group })).getAllByRole('link').map((a) => a.textContent);
    expect(within(main).getAllByRole('link')[0]).toHaveTextContent('Tablero');
    expect(within(main).queryByRole('group', { name: 'Tablero' })).toBeNull(); // un solo módulo: enlace suelto
    expect(within(main).getByRole('link', { name: 'Proyectos' })).toBeInTheDocument();
    expect(names('Actividad')).toEqual(['Ejecuciones', 'Sesiones', 'Informes', 'Archivo']);
    expect(names('Ajustes')).toEqual(['Agentes', 'Conexiones']);
    // Configuración y Preferencias van al pie, después del estado. Sin ingreso por cuenta no hay tarjeta: las dos se ven.
    const foot = screen.getByRole('navigation', { name: 'Ajustes de la aplicación' });
    await within(foot).findByRole('link', { name: 'Preferencias' });
    expect(within(foot).getAllByRole('link').map((a) => a.textContent)).toEqual(['Configuración', 'Preferencias']);
    expect(screen.getByLabelText('Estado').compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(foot).getByRole('link', { name: 'Configuración' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByRole('button', { name: /^Cuenta de/ })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Base de datos' })).toBeNull();
  });
});

describe('Shell — menú colapsable', () => {
  it('arranca expandido, con los nombres a la vista, y el botón lo contrae a solo íconos', async () => {
    const { user } = renderWithClient(<Shell route="tablero">contenido</Shell>);
    expect(toggle()).toHaveAttribute('aria-expanded', 'true');
    expect(aside()).toHaveAttribute('data-colapsado', 'false');
    expect(screen.getByText('HEPHAESTUS')).toBeInTheDocument();

    await user.click(toggle());
    expect(toggle()).toHaveAttribute('aria-expanded', 'false');
    expect(toggle()).toHaveAccessibleName('Expandir el menú');
    expect(aside()).toHaveAttribute('data-colapsado', 'true');
    expect(screen.queryByText('HEPHAESTUS')).toBeNull();
    // Los enlaces siguen existiendo con su nombre accesible (y un tooltip), aunque no se vea el texto.
    const nav = screen.getByRole('navigation', { name: 'Principal' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toContain('Archivo');
    expect(within(nav).getByRole('link', { name: 'Archivo' })).toHaveAttribute('title', 'Archivo');
    expect(within(nav).getByRole('link', { name: 'Tablero' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByLabelText('Estado')).toHaveTextContent(/sin runs en curso/); // el texto accesible del estado sigue ahí
  });

  it('se mantiene al cambiar de módulo: el mismo Shell cambia de ruta sin perder el estado', async () => {
    const { user, rerender, client } = renderWithClient(<Shell route="tablero">a</Shell>);
    await user.click(toggle());
    const { QueryClientProvider } = await import('@tanstack/react-query');
    rerender(
      <QueryClientProvider client={client}>
        <Shell route="archivo">b</Shell>
      </QueryClientProvider>,
    );
    expect(aside()).toHaveAttribute('data-colapsado', 'true');
    expect(screen.getByRole('link', { name: 'Archivo' })).toHaveAttribute('aria-current', 'page');
  });

  it('se recuerda en el navegador y otra pestaña que lo cambia se refleja acá', async () => {
    const { user } = renderWithClient(<Shell route="tablero">x</Shell>);
    await user.click(toggle());
    const stored = JSON.parse(window.localStorage.getItem(PREFS_STORAGE_KEY)!) as Record<string, unknown>;
    expect(stored['sidebarCollapsed']).toBe(true);
    const { reloadPrefs } = await import('../prefs/store');
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify({ ...stored, sidebarCollapsed: false }));
    act(() => reloadPrefs());
    expect(aside()).toHaveAttribute('data-colapsado', 'false');
  });

  it('el logo es el ícono propio (el mismo archivo que el favicon) y no el cuadrado «AI»', () => {
    const { container } = renderWithClient(<Shell route="tablero">x</Shell>);
    expect(container.querySelector('aside img[src="/favicon.svg"]')).not.toBeNull();
    expect(within(aside()).queryByText(/^AI$/)).toBeNull();
  });
});

describe('Shell — el logo lleva al tablero', () => {
  it('en el lateral, abierto y cerrado', async () => {
    const { user } = renderWithClient(<Shell route="archivo">x</Shell>);
    const logo = () => within(aside()).getByRole('link', { name: 'Ir al tablero' });
    expect(logo()).toHaveAttribute('href', '#/tablero');
    expect(logo()).toHaveTextContent('HEPHAESTUS');
    await user.click(toggle());
    expect(logo()).toHaveAttribute('href', '#/tablero');
  });

  it('en el celular: en la barra y en el panel, que se cierra aunque ya se esté en el tablero', async () => {
    const { user } = renderWithClient(<Shell route="tablero">x</Shell>);
    const abrir = screen.getByRole('button', { name: 'Abrir el menú' });
    expect(within(abrir.closest('header')!).getByRole('link', { name: 'Ir al tablero' })).toHaveAttribute('href', '#/tablero');
    await user.click(abrir);
    await user.click(within(screen.getByRole('dialog', { name: 'Menú' })).getByRole('link', { name: 'Ir al tablero' }));
    expect(screen.queryByRole('dialog', { name: 'Menú' })).toBeNull();
  });
});

describe('Shell — menú arriba', () => {
  const bar = (route: 'agentes' | 'tablero') => {
    act(() => setPrefs({ menuMode: 'header' }));
    const { user } = renderWithClient(<Shell route={route}>x</Shell>);
    return { user, nav: within(document.getElementById('menu-superior')!).getByRole('navigation', { name: 'Principal' }) };
  };

  it('reemplaza al lateral: un botón por grupo, que abre sus módulos de a uno y cierra con Escape', async () => {
    const { user, nav } = bar('agentes');
    expect(document.getElementById('menu-principal')).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Tablero' })).toHaveAttribute('href', '#/tablero');
    expect(within(nav).queryByRole('link', { name: 'Agentes' })).toBeNull();
    const ajustes = within(nav).getByRole('button', { name: 'Ajustes' });
    await user.click(ajustes);
    expect(within(nav).getByRole('link', { name: 'Agentes' })).toHaveAttribute('aria-current', 'page');
    await user.click(within(nav).getByRole('button', { name: 'Actividad' }));
    expect(ajustes).toHaveAttribute('aria-expanded', 'false');
    expect(within(nav).getByRole('link', { name: 'Informes' })).toBeVisible();
    await user.keyboard('{Escape}');
    expect(within(nav).queryByRole('link', { name: 'Informes' })).toBeNull();
    expect(within(nav).getByRole('button', { name: 'Actividad' })).toHaveFocus();
  });

  it('Configuración y Preferencias quedan a la derecha, después de la luz de estado', async () => {
    bar('tablero');
    const foot = screen.getByRole('navigation', { name: 'Ajustes de la aplicación' });
    expect(await within(foot).findByRole('link', { name: 'Preferencias' })).toHaveAttribute('href', '#/preferencias');
    expect(within(foot).getByRole('link', { name: 'Configuración' })).toHaveAttribute('href', '#/configuracion');
    const light = within(document.getElementById('menu-superior')!).getByRole('img', { name: /^Estado/ });
    expect(light.compareDocumentPosition(foot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('se cierra al tocar afuera y al elegir un módulo', async () => {
    const { user, nav } = bar('tablero');
    const actividad = within(nav).getByRole('button', { name: 'Actividad' });
    await user.click(actividad);
    await user.click(screen.getByRole('main'));
    expect(actividad).toHaveAttribute('aria-expanded', 'false');
    await user.click(actividad);
    await user.click(within(nav).getByRole('link', { name: 'Archivo' }));
    expect(actividad).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Shell — celular (mobile-first)', () => {
  it('la barra de arriba dice el módulo actual y abre el menú en un panel; Escape lo cierra', async () => {
    const { user } = renderWithClient(<Shell route="proyectos">x</Shell>);
    const open = screen.getByRole('button', { name: 'Abrir el menú' });
    expect(open.closest('header')).toHaveTextContent('Proyectos');
    expect(open).toHaveAttribute('aria-expanded', 'false');
    await user.click(open);
    const panel = screen.getByRole('dialog', { name: 'Menú' });
    expect(within(panel).getAllByRole('link').map((a) => a.textContent)).toEqual(expect.arrayContaining(['Tablero', 'Proyectos', 'Configuración']));
    expect(within(panel).getByRole('link', { name: 'Tablero' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Menú' })).toBeNull();
  });

  it('el panel se cierra con su botón, al tocar afuera y al cambiar de módulo', async () => {
    const { user, rerender, client } = renderWithClient(<Shell route="tablero">a</Shell>);
    await user.click(screen.getByRole('button', { name: 'Abrir el menú' }));
    await user.click(within(screen.getByRole('dialog', { name: 'Menú' })).getByRole('button', { name: 'Cerrar el menú' }));
    expect(screen.queryByRole('dialog', { name: 'Menú' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Abrir el menú' }));
    await user.click(screen.getByRole('dialog', { name: 'Menú' }).parentElement!);
    expect(screen.queryByRole('dialog', { name: 'Menú' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Abrir el menú' }));
    const { QueryClientProvider } = await import('@tanstack/react-query');
    rerender(
      <QueryClientProvider client={client}>
        <Shell route="archivo">b</Shell>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('dialog', { name: 'Menú' })).toBeNull();
  });
});
