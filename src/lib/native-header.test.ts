import { describe, expect, it, vi } from 'vitest';
import { supportsNativeGlassHeader, usesNativeGlassHeader } from './native-header';

vi.mock('react-native', () => ({ Platform: { OS: 'ios', Version: '26.4.1' } }));

describe('supportsNativeGlassHeader', () => {
  it.each([
    ['ios', '26.4.1', true],
    ['ios', '26.0', true],
    ['ios', '27.0.1', true],
    ['ios', '25.7.1', false],
    ['ios', 'unknown', false],
    ['android', 26, false],
  ])('handles %s version %s', (platform, version, expected) => {
    expect(supportsNativeGlassHeader(platform, version)).toBe(expected);
  });

  it('uses the detected device version for the shared setting', () => {
    expect(usesNativeGlassHeader).toBe(true);
  });
});
