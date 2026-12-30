import { describe, expect, it } from 'vitest';
import { appPath } from './base';

describe('appPath', () => {
  it.each([
    ['/', '/api/v1/x'],
    ['/index.html', '/api/v1/x'],
    ['/taller/', '/taller/api/v1/x'],
    ['/a/b/', '/a/b/api/v1/x'],
  ])('en %s', (pathname, expected) => expect(appPath('/api/v1/x', { pathname })).toBe(expected));
});
