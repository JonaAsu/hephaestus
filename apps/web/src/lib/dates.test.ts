// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { setPrefs } from '../prefs/store';
import { formatDateTime, fromZoned, zoned } from './dates';

const at = Date.parse('2026-01-15T02:05:00Z');

describe('fechas según Preferencias → Región', () => {
  it('respeta la zona, el orden de la fecha y el formato de hora', () => {
    setPrefs({ timeZone: 'America/Argentina/Buenos_Aires' });
    expect(formatDateTime(at)).toBe('14/01/2026 23:05');
    setPrefs({ dateFormat: 'yyyy-mm-dd', timeFormat: '12h' });
    expect(formatDateTime(at)).toBe('2026-01-14 11:05 p. m.');
    setPrefs({ timeZone: 'UTC' });
    expect(formatDateTime(at)).toBe('2026-01-15 2:05 a. m.');
  });

  it('lo escrito en un campo se lee en la zona elegida, también junto a un cambio de horario', () => {
    setPrefs({ timeZone: 'America/New_York' });
    for (const [value, utc] of [['2026-07-01T09:00', '2026-07-01T13:00:00Z'], ['2026-03-08T03:30', '2026-03-08T07:30:00Z'], ['2026-03-08T01:30', '2026-03-08T06:30:00Z']] as const) {
      expect(fromZoned(value)).toBe(Date.parse(utc));
      expect(zoned(fromZoned(value)).hour).toBe(Number(value.slice(11, 13)));
    }
    expect(fromZoned('basura')).toBeNaN();
  });
});
