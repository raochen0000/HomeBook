import { isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { Platform } from 'react-native';

/** Expo checks the OS, native API and compiler support without parsing version strings. */
export function supportsLiquidGlass(): boolean {
  return Platform.OS === 'ios' && isGlassEffectAPIAvailable();
}
