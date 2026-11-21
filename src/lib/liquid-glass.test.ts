import { beforeEach, describe, expect, it, vi } from 'vitest';
import { supportsLiquidGlass } from './liquid-glass';

const native = vi.hoisted(() => ({
  platform: { OS: 'ios', Version: '27.2.1' },
  isAvailable: vi.fn(),
}));

vi.mock('react-native', () => ({ Platform: native.platform }));
vi.mock('expo-glass-effect', () => ({ isGlassEffectAPIAvailable: native.isAvailable }));

describe('supportsLiquidGlass', () => {
  beforeEach(() => {
    native.platform.OS = 'ios';
    native.platform.Version = '27.2.1';
    native.isAvailable.mockReset();
  });

  it('uses native capability detection for patch versions', () => {
    native.isAvailable.mockReturnValue(true);
    expect(supportsLiquidGlass()).toBe(true);
  });

  it('uses the fallback when the native API is unavailable', () => {
    native.isAvailable.mockReturnValue(false);
    expect(supportsLiquidGlass()).toBe(false);
  });

  it('uses the fallback on other platforms without calling the iOS API', () => {
    native.platform.OS = 'android';
    expect(supportsLiquidGlass()).toBe(false);
    expect(native.isAvailable).not.toHaveBeenCalled();
  });
});
