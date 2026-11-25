import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useSheetPalette } from '@/constants/design';
import { t } from '@/i18n';

export function CategoryLoadError({ onRetry }: { onRetry: () => Promise<unknown> }) {
  const palette = useSheetPalette();
  const [loading, setLoading] = useState(false);
  const active = useRef(false);
  const retry = async () => {
    if (active.current) return;
    active.current = true;
    setLoading(true);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        onRetry(),
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, 8000);
        }),
      ]);
    } catch {
      // Keep the error state available for another attempt.
    } finally {
      if (timer) clearTimeout(timer);
      active.current = false;
      setLoading(false);
    }
  };
  return (
    <View style={styles.root}>
      <Image
        source={require('@/assets/images/category-load-error.svg')}
        style={styles.image}
        contentFit="contain"
        accessible={false}
      />
      <Text accessibilityLiveRegion="polite" style={[styles.title, { color: palette.textPrimary }]}>
        {loading ? t('common.loading') : t('category.loadErrorTitle')}
      </Text>
      <Text style={[styles.message, { color: palette.textSecondary }]}>{t('category.loadErrorMessage')}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ busy: loading, disabled: loading }}
        disabled={loading}
        onPress={() => void retry()}
        style={({ pressed }) => [
          styles.button,
          { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
        ]}
      >
        {loading && <ActivityIndicator color={palette.primaryButton.fg} size="small" />}
        <Text style={[styles.buttonText, { color: palette.primaryButton.fg }]}>
          {loading ? t('common.loading') : t('common.retry')}
        </Text>
      </Pressable>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 220, alignItems: 'center', justifyContent: 'center', padding: 16 },
  image: { width: 120, height: 98 },
  title: { fontSize: 16, fontWeight: '600', textAlign: 'center', marginTop: 8 },
  message: { fontSize: 13, textAlign: 'center', marginTop: 5 },
  button: {
    marginTop: 16,
    borderRadius: 24,
    minHeight: 44,
    paddingHorizontal: 22,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  buttonText: { fontSize: 14, fontWeight: '600' },
});
