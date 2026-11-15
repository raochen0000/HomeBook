import { GlassView, isGlassEffectAPIAvailable } from 'expo-glass-effect';
import { StyleSheet, View } from 'react-native';

import { usePalette } from '@/constants/design';

/** 顶栏按钮的原生玻璃表面；不支持时使用主题卡片底色。 */
export function HeaderGlassSurface() {
  const palette = usePalette();
  if (isGlassEffectAPIAvailable()) {
    return <GlassView pointerEvents="none" style={styles.surface} glassEffectStyle="regular" isInteractive />;
  }
  return <View pointerEvents="none" style={[styles.surface, { backgroundColor: palette.cardPill }]} />;
}

const styles = StyleSheet.create({
  surface: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: 22 },
});
