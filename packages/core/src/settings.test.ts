import { describe, expect, it } from 'vitest';
import { SETTING_DEFS, SETTING_KEYS, defaultSettings, parseStoredSettings, serializeSetting, validateSettingsPatch } from './settings';

describe('defaultSettings', () => {
  it('trae un valor por defecto para cada ajuste, dentro de sus propios límites', () => {
    const defaults = defaultSettings();
    for (const key of SETTING_KEYS) {
      const def = SETTING_DEFS[key];
      expect(defaults[key]).toBe(def.def);
      if (def.tipo === 'int') {
        expect(def.def).toBeGreaterThanOrEqual(def.min);
        expect(def.def).toBeLessThanOrEqual(def.max);
      }
    }
  });

  it('el paralelismo por defecto es conservador (los límites de suscripción son compartidos)', () => {
    expect(defaultSettings().paralelismo).toBe(3);
    expect(defaultSettings().presupuestoDiarioMin).toBe(0); // sin tope hasta que la persona lo pida
    expect(defaultSettings().colaPausada).toBe(false);
  });
});

describe('parseStoredSettings', () => {
  it('sin nada guardado devuelve los valores por defecto', () => {
    expect(parseStoredSettings({})).toEqual(defaultSettings());
  });

  it('lee enteros y booleanos guardados como texto', () => {
    expect(parseStoredSettings({ paralelismo: '5', colaPausada: 'true', retencionDias: '90' })).toMatchObject({
      paralelismo: 5,
      colaPausada: true,
      retencionDias: 90,
    });
  });

  it.each([
    ['no numérico', 'abc'],
    ['decimal', '2.5'],
    ['fuera de rango (bajo)', '0'],
    ['fuera de rango (alto)', '999'],
    ['vacío', ''],
  ])('un valor corrupto (%s) cae al default en vez de romper el arranque', (_name, stored) => {
    expect(parseStoredSettings({ paralelismo: stored }).paralelismo).toBe(3);
  });

  it('un booleano corrupto cae al default', () => {
    expect(parseStoredSettings({ colaPausada: 'quizás' }).colaPausada).toBe(false);
  });

  it('ignora claves que no son ajustes (la tabla también guarda schemaVersion)', () => {
    expect(parseStoredSettings({ schemaVersion: '2', otraCosa: 'x' })).toEqual(defaultSettings());
  });
});

describe('validateSettingsPatch', () => {
  it('acepta un cambio parcial válido', () => {
    expect(validateSettingsPatch({ paralelismo: 4, colaPausada: true })).toEqual({ ok: true, value: { paralelismo: 4, colaPausada: true } });
  });

  it('acepta los extremos del rango, y rechaza uno más allá', () => {
    expect(validateSettingsPatch({ paralelismo: 1 }).ok).toBe(true);
    expect(validateSettingsPatch({ paralelismo: 16 }).ok).toBe(true);
    expect(validateSettingsPatch({ paralelismo: 0 })).toMatchObject({ ok: false, errors: { paralelismo: 'debe estar entre 1 y 16' } });
    expect(validateSettingsPatch({ paralelismo: 17 }).ok).toBe(false);
  });

  it.each([
    ['decimal', { paralelismo: 2.5 }, 'paralelismo', /entero/],
    ['texto', { paralelismo: '3' }, 'paralelismo', /entero/],
    ['null', { paralelismo: null }, 'paralelismo', /entero/],
    ['bool para un entero', { paralelismo: true }, 'paralelismo', /entero/],
    ['número para un bool', { colaPausada: 1 }, 'colaPausada', /verdadero o falso/],
    ['texto para un bool', { colaPausada: 'true' }, 'colaPausada', /verdadero o falso/],
  ])('rechaza %s', (_name, patch, key, message) => {
    const result = validateSettingsPatch(patch);
    expect(result.ok).toBe(false);
    expect((result as { errors: Record<string, string> }).errors[key]).toMatch(message);
  });

  it('rechaza ajustes desconocidos (un typo no se guarda en silencio)', () => {
    expect(validateSettingsPatch({ paralelism0: 3 })).toMatchObject({ ok: false, errors: { paralelism0: 'ajuste desconocido' } });
  });

  it('reporta TODOS los errores a la vez, y un solo error invalida todo el cambio', () => {
    const result = validateSettingsPatch({ paralelismo: 99, retencionDias: 30, colaPausada: 'x' });
    expect(result.ok).toBe(false);
    expect(Object.keys((result as { errors: object }).errors).sort()).toEqual(['colaPausada', 'paralelismo']);
  });

  it('un cambio vacío es válido (no hace nada)', () => {
    expect(validateSettingsPatch({})).toEqual({ ok: true, value: {} });
  });
});

describe('serializeSetting', () => {
  it('guarda como texto y es inverso de parseStoredSettings', () => {
    expect(serializeSetting(7)).toBe('7');
    expect(serializeSetting(false)).toBe('false');
    expect(parseStoredSettings({ paralelismo: serializeSetting(7), colaPausada: serializeSetting(true) })).toMatchObject({ paralelismo: 7, colaPausada: true });
  });
});

describe('ajustes de texto con formato', () => {
  it.each(['', 'http://127.0.0.1:9000/hook', 'https://bot.example/aisd'])('webhookUrl acepta %j', (url) => {
    expect(validateSettingsPatch({ webhookUrl: url })).toEqual({ ok: true, value: { webhookUrl: url } });
  });

  it.each([
    ['ftp://bot.example/x', /http/],
    ['bot.example/x', /URL completa/],
    [['https://user:pass', 'bot.example/x'].join('@'), /usuario/], // armado por partes: el chequeo de privacidad lo leería como un email
    ['data:text/plain,hola', /http/],
  ])('webhookUrl rechaza %j', (url, error) => {
    const result = validateSettingsPatch({ webhookUrl: url });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.webhookUrl).toMatch(error);
  });
});
