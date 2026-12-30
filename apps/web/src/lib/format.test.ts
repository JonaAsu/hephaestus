import { describe, expect, it } from 'vitest';
import { formatCost, formatDuration, formatRelative, shortId, shortPath } from './format';

describe('format', () => {
  it('formatCost: guion si no hay dato, 4 decimales para centavos de centavo', () => {
    expect(formatCost(null)).toBe('—');
    expect(formatCost(undefined)).toBe('—');
    expect(formatCost(0)).toBe('$0.00');
    expect(formatCost(0.0012)).toBe('$0.0012');
    expect(formatCost(1.234)).toBe('$1.23');
  });

  it('formatDuration', () => {
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(59_000)).toBe('59s');
    expect(formatDuration(61_000)).toBe('1m 01s');
    expect(formatDuration(-5)).toBe('0s');
  });

  it('formatRelative', () => {
    const now = 1_800_000_000_000;
    expect(formatRelative(now - 10_000, now)).toBe('ahora');
    expect(formatRelative(now - 5 * 60_000, now)).toBe('hace 5 min');
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe('hace 3 h');
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe('hace 2 d');
    expect(formatRelative(now + 60_000, now)).toBe('ahora'); // reloj adelantado: nunca "hace -1 min"
  });

  it('shortPath y shortId', () => {
    expect(shortPath('/Users/x/Desarrollo/projects/Interno')).toBe('projects/Interno');
    expect(shortPath('/solo')).toBe('solo');
    expect(shortId('0199a213-81c0-7800')).toBe('0199a213');
  });
});
