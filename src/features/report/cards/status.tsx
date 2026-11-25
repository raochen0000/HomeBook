import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette } from '@/constants/design';
import { t } from '@/i18n';

export function ReportDataReadinessCard({ count, palette }: { count: number; palette: ReturnType<typeof usePalette> }) {
  return (
    <View
      style={[styles.dataReadinessCard, { backgroundColor: palette.card, borderColor: palette.separator }]}
      accessible
      accessibilityRole="text"
      accessibilityLabel={t('report.readinessA11y', { count })}
    >
      <View style={[styles.dataReadinessIcon, { backgroundColor: palette.bannerTint }]}>
        <SymbolView name="chart.line.uptrend.xyaxis" tintColor={palette.state.info.foreground} size={20} />
      </View>
      <View style={styles.flex}>
        <ThemedText style={[styles.dataReadinessTitle, { color: palette.textPrimary }]}>
          {t('report.readinessTitle')}
        </ThemedText>
        <ThemedText style={[styles.dataReadinessBody, { color: palette.textSecondary }]}>
          {t('report.readinessBody', { count })}
        </ThemedText>
      </View>
    </View>
  );
}

export function ReportLoadErrorState({
  palette,
  onRetry,
  message,
}: {
  palette: ReturnType<typeof usePalette>;
  onRetry: () => Promise<unknown>;
  message?: string;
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
    <View style={styles.reportErrorState}>
      <SymbolView name="exclamationmark.triangle" tintColor={palette.iconMuted} size={36} />
      <ThemedText accessibilityLiveRegion="polite" style={[styles.reportErrorTitle, { color: palette.textPrimary }]}>
        {message ?? t('common.loadFailed')}
      </ThemedText>
      <Pressable
        style={[styles.reportRetryButton, { borderColor: palette.separator }]}
        onPress={() => void retry()}
        disabled={retrying}
        accessibilityRole="button"
        accessibilityLabel={t('common.retry')}
        accessibilityState={{ disabled: retrying, busy: retrying }}
      >
        {retrying ? (
          <ActivityIndicator color={palette.accent} size="small" />
        ) : (
          <SymbolView name="arrow.clockwise" tintColor={palette.accent} size={15} />
        )}
        <ThemedText style={[styles.reportRetryText, { color: palette.link }]}>{t('common.retry')}</ThemedText>
      </Pressable>
    </View>
  );
}

export function ReportInlineStatus({
  palette,
  onRetry,
}: {
  palette: ReturnType<typeof usePalette>;
  onRetry?: () => void;
}) {
  return (
    <View style={[styles.card, styles.inlineStatus, { backgroundColor: palette.card }]}>
      {onRetry ? (
        <>
          <ThemedText style={{ color: palette.textSecondary }}>{t('common.loadFailed')}</ThemedText>
          <Pressable accessibilityRole="button" onPress={onRetry} hitSlop={8}>
            <ThemedText style={{ color: palette.link }}>{t('common.retry')}</ThemedText>
          </Pressable>
        </>
      ) : (
        <ActivityIndicator color={palette.accent} />
      )}
    </View>
  );
}

export function AddReportCardButton({
  hiddenCount,
  palette,
  onPress,
}: {
  hiddenCount: number;
  palette: ReturnType<typeof usePalette>;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.addCard, { borderColor: palette.separator }]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={t('report.addCardA11y', { count: hiddenCount })}
    >
      <SymbolView name="plus.circle" tintColor={palette.accent} size={18} />
      <ThemedText style={[styles.addCardText, { color: palette.link }]}>{t('report.addCard')}</ThemedText>
      <ThemedText style={[styles.addCardCount, { color: palette.textSecondary }]}>{hiddenCount}</ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  reportErrorState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[3],
    paddingHorizontal: Space[8],
  },
  reportErrorTitle: { fontSize: 17, fontWeight: '600' },
  reportRetryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.md,
    paddingHorizontal: Space[4],
    paddingVertical: Space[2],
  },
  reportRetryText: { fontSize: 15, fontWeight: '600' },
  card: { borderRadius: Radius.lg, padding: Space[4] },
  inlineStatus: { minHeight: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space[3] },
  dataReadinessCard: {
    minHeight: 68,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    padding: Space[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
  },
  dataReadinessIcon: {
    width: 40,
    height: 40,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dataReadinessTitle: { fontSize: 15, lineHeight: 20, fontWeight: '700' },
  dataReadinessBody: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  addCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[2],
    paddingVertical: Space[4],
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: 'dashed',
  },
  addCardText: { fontSize: 15, fontWeight: '600' },
  addCardCount: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
