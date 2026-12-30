import { describe, expect, it } from 'vitest';
import { SETTING_KEYS } from '@aisd/core';
import { isSettingsTab, SETTINGS_TABS, splitInTwo, tabOfSetting } from './settings-groups';

describe('settings-groups', () => {
  it('cada ajuste del servidor está en exactamente un subgrupo (uno nuevo sin ubicar cae en «Otros»: mejor decidir dónde va)', () => {
    const placed = SETTINGS_TABS.flatMap((t) => t.subgrupos ?? []).flatMap((g) => g.keys);
    expect([...placed].sort()).toEqual([...SETTING_KEYS].sort());
  });

  it('cada pestaña y subgrupo tiene ayuda, e ids únicos', () => {
    for (const t of SETTINGS_TABS) {
      expect(t.ayuda.length, t.id).toBeGreaterThan(20);
      for (const g of t.subgrupos ?? []) expect(g.ayuda.length, g.id).toBeGreaterThan(20);
    }
    expect(new Set(SETTINGS_TABS.map((t) => t.id)).size).toBe(SETTINGS_TABS.length);
  });

  it('ubica cada ajuste en su pestaña y reconoce las pestañas válidas', () => {
    expect(tabOfSetting('paralelismo')).toBe('ejecucion');
    expect(tabOfSetting('obsidianVault')).toBe('integraciones');
    expect(isSettingsTab('permisos')).toBe(true);
    expect(isSettingsTab('otra')).toBe(false);
    expect(isSettingsTab(null)).toBe(false);
  });
});

describe('splitLabel', () => {
  it('no repite el grupo en la etiqueta visible', async () => {
    const { splitLabel } = await import('./SettingsForm');
    expect(splitLabel('Obsidian: vault', 'Obsidian')).toEqual({ prefix: 'Obsidian: ', rest: 'vault' });
    expect(splitLabel('Avisos: webhook', 'Avisos (webhook)')).toEqual({ prefix: 'Avisos: ', rest: 'webhook' });
    expect(splitLabel('Mejora de prompts: servidor local', 'Mejora de prompts')).toEqual({ prefix: 'Mejora de prompts: ', rest: 'servidor local' });
    expect(splitLabel('Runs en paralelo', 'Cola')).toEqual({ prefix: '', rest: 'Runs en paralelo' });
    expect(splitLabel('Algo: otra cosa', 'Cola')).toEqual({ prefix: '', rest: 'Algo: otra cosa' });
  });
});

describe('splitInTwo', () => {
  const w = (n: number) => n;
  it('reparte contiguo y parejo, sin cambiar el orden', () => {
    expect(splitInTwo([3, 3, 3, 3], w)).toEqual([[3, 3], [3, 3]]);
    expect(splitInTwo([5, 1, 1, 1, 1, 1], w)).toEqual([[5], [1, 1, 1, 1, 1]]);
    expect(splitInTwo([2, 4, 3], w)).toEqual([[2, 4], [3]]);
  });

  it('casos chicos: uno solo o ninguno', () => {
    expect(splitInTwo([7], w)).toEqual([[7], []]);
    expect(splitInTwo([], w)).toEqual([[], []]);
  });

  it('es estable: depende solo de los pesos, nunca de una altura dibujada', () => {
    const items = [4, 2, 2, 3];
    expect(splitInTwo(items, w)).toEqual(splitInTwo([...items], w));
  });

});
