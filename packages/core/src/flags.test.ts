import { describe, expect, it } from 'vitest';
import { assertFlagSafe, isFlagSafe } from './flags';

describe('isFlagSafe', () => {
  it.each(['sonnet', 'qwen3-coder:30b', 'deepseek/deepseek-flash', 'gpt-6.1-sol', 'ses_abc123', '019f1eb6-86d7-7bf0'])('acepta %s', (v) => expect(isFlagSafe(v)).toBe(true));
  it.each(['--yolo', '-x', '', ' sonnet', 'a b', 'a\nb', 'a\u0000b', 'x'.repeat(201), '\t'])('rechaza %j', (v) => expect(isFlagSafe(v)).toBe(false));
  it('assertFlagSafe dice qué valor falló', () => {
    expect(() => assertFlagSafe('--yolo', 'El modelo')).toThrow(/El modelo inválido/);
    expect(() => assertFlagSafe('ok', 'El modelo')).not.toThrow();
  });
});
