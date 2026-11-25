import { SymbolView } from 'expo-symbols';
import { Image } from 'expo-image';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Space, usePalette } from '@/constants/design';
import { t } from '@/i18n';

export function SummaryLoadErrorState({
  palette,
  offline,
  onRetry,
}: {
  palette: ReturnType<typeof usePalette>;
  offline: boolean;
  onRetry: () => Promise<unknown>;
}) {
  const [retrying, setRetrying] = useState(false);
  const retryInFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const retry = async () => {
    if (retryInFlight.current) return;
    retryInFlight.current = true;
    setRetrying(true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const minimumDisplay = new Promise<void>((resolve) => setTimeout(resolve, 300));
    try {
      await Promise.race([
        Promise.resolve().then(onRetry),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 8_000);
        }),
      ]).catch(() => {});
      await minimumDisplay;
    } finally {
      if (timeout) clearTimeout(timeout);
      retryInFlight.current = false;
      if (mounted.current) setRetrying(false);
    }
  };

  return (
    <View style={styles.errorState}>
      <Image
        source={require('@/assets/images/monthly-summary-network-error.svg')}
        style={styles.errorIllustration}
        tintColor={palette.state.info.foreground}
        contentFit="contain"
        accessible={false}
      />
      <Text accessibilityLiveRegion="polite" style={[styles.errorTitle, { color: palette.textPrimary }]}>
        {t('common.loadFailed')}
      </Text>
      <Text style={[styles.errorMessage, { color: palette.textSecondary }]}>
        {offline ? t('common.noCachedData') : t('summary.networkErrorMessage')}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.retry')}
        accessibilityState={{ disabled: retrying, busy: retrying }}
        disabled={retrying}
        onPress={() => void retry()}
        style={({ pressed }) => [styles.retryAction, { opacity: pressed ? 0.65 : 1 }]}
      >
        {retrying ? (
          <ActivityIndicator color={palette.accent} size="small" />
        ) : (
          <SymbolView name="arrow.clockwise" tintColor={palette.accent} size={18} />
        )}
        <Text style={[styles.retryText, { color: palette.link }]}>{t('common.retry')}</Text>
      </Pressable>
    </View>
  );
}

export function StatementProgress({
  value,
  color,
  track,
  label,
  textColor,
}: {
  value: number;
  color: string;
  track: string;
  label?: string;
  textColor?: string;
}) {
  return (
    <View
      accessible={!!label}
      accessibilityLabel={label}
      style={[styles.progressTrack, label ? styles.progressLabeled : undefined, { backgroundColor: track }]}
    >
      <View
        style={{
          width: `${Math.min(100, Math.max(0, value * 100))}%`,
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: 0,
          borderRadius: 99,
          backgroundColor: color,
        }}
      />
      {label && <Text style={[styles.progressText, { color: textColor }]}>{label}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  errorState: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[4], paddingHorizontal: Space[6] },
  errorIllustration: { width: 88, height: 88 },
  errorTitle: { fontSize: 20, lineHeight: 26, fontWeight: '600' },
  errorMessage: { fontSize: 16, lineHeight: 22, textAlign: 'center' },
  retryAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[3],
    minHeight: 44,
    marginTop: Space[2],
    paddingHorizontal: Space[4],
  },
  retryText: { fontSize: 17, lineHeight: 22, fontWeight: '500' },
  progressTrack: { height: 12, borderRadius: 99, overflow: 'hidden' },
  progressLabeled: { height: 'auto', minHeight: 28, justifyContent: 'center', borderRadius: 9 },
  progressText: { fontSize: 12, lineHeight: 18, textAlign: 'center', paddingVertical: 5, paddingHorizontal: 8 },
});
