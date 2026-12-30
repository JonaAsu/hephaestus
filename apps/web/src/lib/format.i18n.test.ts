import { describe, expect, it } from 'vitest';
import { expectNoMissingTranslations, useEnglish } from '../test/i18n';
import { formatRelative, formatSchedule } from './format';
import { roleNote } from './roles';

describe('formatos en inglés', () => {
  useEnglish();

  it('formatRelative y formatSchedule siguen el idioma activo', () => {
    const now = new Date(2026, 9, 29, 12, 0).getTime();
    expect(formatRelative(now - 30_000, now)).toBe('now');
    expect(formatRelative(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(formatRelative(now - 2 * 86_400_000, now)).toBe('2 d ago');
    expect(formatSchedule(new Date(2026, 9, 29, 22, 30).getTime(), now)).toBe('today 22:30');
    expect(formatSchedule(new Date(2026, 9, 30, 3, 0).getTime(), now)).toBe('tomorrow 03:00');
    expect(roleNote('directo', [])).toBe('The agent receives the description (or the improved prompt) as is, with no template.');
    expectNoMissingTranslations();
  });
});
