import { Platform } from 'react-native';

/** iOS 版本可能包含补丁号，例如 26.4.1。 */
export function supportsNativeGlassHeader(platform: string, version: number | string) {
  return platform === 'ios' && Number.parseInt(String(version), 10) >= 26;
}

export const usesNativeGlassHeader = supportsNativeGlassHeader(Platform.OS, Platform.Version);

export function pageColoredHeaderOptions(backgroundColor: string) {
  return usesNativeGlassHeader ? {} : { headerStyle: { backgroundColor }, headerShadowVisible: false };
}

/** These screens draw their own SwiftUI glass behind the navigation bar. */
export function fixedControlHeaderOptions(backgroundColor: string) {
  return usesNativeGlassHeader ? { headerBlurEffect: 'none' as const } : pageColoredHeaderOptions(backgroundColor);
}
