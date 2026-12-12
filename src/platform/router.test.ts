import { describe, expect, it } from 'vitest';
import { resolveRouterMode } from './router';

describe('resolveRouterMode', () => {
  it.each([
    [undefined, 'https:', 'browser'],
    [undefined, 'file:', 'hash'],
    ['hash', 'https:', 'hash'],
    ['HASH', undefined, 'hash'],
    ['browser', 'file:', 'browser'],
    ['  Browser  ', 'file:', 'browser'],
    ['invalid', 'file:', 'hash'],
    ['invalid', 'http:', 'browser'],
  ])('mode %s with protocol %s resolves to %s', (mode, protocol, expected) => {
    expect(resolveRouterMode(mode, protocol)).toBe(expected);
  });
});
