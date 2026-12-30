import { uuidv7 } from '@aisd/core';
import type { Clock } from './context';
import { openDatabase, type OpenDatabase } from './open';

/** Reloj controlable para tests: el tiempo solo avanza cuando se pide. */
export function createFakeClock(start = 1_800_000_000_000): Clock & { advance(ms: number): void } {
  let current = start;
  return {
    now: () => current,
    newId: () => uuidv7(current),
    advance: (ms: number) => {
      current += ms;
    },
  };
}

export function openMemoryDatabase(): OpenDatabase & { clock: ReturnType<typeof createFakeClock> } {
  const clock = createFakeClock();
  const opened = openDatabase({ driver: 'sqlite', url: ':memory:', clock });
  return Object.assign(opened, { clock });
}
