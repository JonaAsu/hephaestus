import { describe, expect, it } from 'vitest';
import { nextOccurrence } from './recurrence';

const DAY = 24 * 60 * 60 * 1000;
const lunes9 = Date.UTC(2026, 10, 30, 9, 0, 0);

describe('nextOccurrence', () => {
  it('la próxima es la hora de la anterior más N días, aunque la ejecución se haya atrasado', () => {
    expect(nextOccurrence(lunes9, 7, lunes9 + 2 * 60 * 60 * 1000)).toBe(lunes9 + 7 * DAY);
    expect(nextOccurrence(lunes9, 1, lunes9 + 60_000)).toBe(lunes9 + DAY);
  });

  it('si pasaron varias ocurrencias (servidor apagado), salta a la primera que queda en el futuro', () => {
    const now = lunes9 + 20 * DAY;
    const next = nextOccurrence(lunes9, 7, now);
    expect(next).toBe(lunes9 + 21 * DAY);
    expect(next).toBeGreaterThan(now);
  });

  it('justo en el límite cae en la siguiente, nunca en «ahora»; una base futura suma un período', () => {
    expect(nextOccurrence(lunes9, 7, lunes9 + 7 * DAY)).toBe(lunes9 + 14 * DAY);
    expect(nextOccurrence(lunes9 + DAY, 7, lunes9)).toBe(lunes9 + 8 * DAY);
  });
});
