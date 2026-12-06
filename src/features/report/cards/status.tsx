import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette } from '@/constants/design';
import { t } from '@/i18n';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, StyleSheet, View } from 'react-native';

/** 初次加载的占位张数。布局数据尚未返回，不跟用户的卡片顺序绑定。 */
const REPORT_SKELETON_KINDS = ['overview', 'chart', 'list', 'progress'] as const;

type ReportSkeletonKind = (typeof REPORT_SKELETON_KINDS)[number];

/** DESIGN `opacity/skeleton` 的上限：填充在 1 与 0.84 之间轻呼吸。 */
const SKELETON_PULSE_OPACITY = 0.84;
const SKELETON_PULSE_MS = 900;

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

export function ReportCardsSkeleton() {
  const palette = usePalette();
  const opacity = useSkeletonPulse();

  return (
    <View style={styles.skeletonStack} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')}>
      {REPORT_SKELETON_KINDS.map((kind) => (
        <View key={kind} style={[styles.card, { backgroundColor: palette.card }]}>
          <Animated.View style={[styles.skeletonBody, { opacity }]}>
            <SkeletonBody kind={kind} color={palette.skeleton} />
          </Animated.View>
        </View>
      ))}
    </View>
  );
}

function SkeletonBody({ kind, color }: { kind: ReportSkeletonKind; color: string }) {
  if (kind === 'overview') {
    return (
      <>
        <View style={[styles.block, styles.overviewTitle, { backgroundColor: color }]} />
        <View style={styles.metricRow}>
          {[0, 1, 2].map((index) => (
            <View key={index} style={styles.metric}>
              <View style={[styles.block, styles.metricLabel, { backgroundColor: color }]} />
              <View style={[styles.block, styles.metricValue, { backgroundColor: color }]} />
            </View>
          ))}
        </View>
      </>
    );
  }

  if (kind === 'chart') {
    return (
      <>
        <View style={[styles.block, styles.chartTitle, { backgroundColor: color }]} />
        <View style={[styles.block, styles.chartBlock, { backgroundColor: color }]} />
      </>
    );
  }

  if (kind === 'list') {
    return (
      <>
        <View style={[styles.block, styles.listTitle, { backgroundColor: color }]} />
        {[0, 1, 2].map((index) => (
          <View key={index} style={styles.listRow}>
            <View style={[styles.block, styles.listIcon, { backgroundColor: color }]} />
            <View style={styles.listText}>
              <View style={[styles.block, styles.listPrimary, { backgroundColor: color }]} />
              <View style={[styles.block, styles.listSecondary, { backgroundColor: color }]} />
            </View>
            <View style={[styles.block, styles.listAmount, { backgroundColor: color }]} />
          </View>
        ))}
      </>
    );
  }

  return (
    <>
      <View style={[styles.block, styles.progressTitle, { backgroundColor: color }]} />
      <View style={[styles.block, styles.progressValue, { backgroundColor: color }]} />
      <View style={[styles.block, styles.progressTrack, { backgroundColor: color }]} />
      <View style={styles.progressCaptionRow}>
        <View style={[styles.block, styles.progressCaption, { backgroundColor: color }]} />
        <View style={[styles.block, styles.progressCaption, { backgroundColor: color }]} />
      </View>
    </>
  );
}

function useReducedMotion(): boolean | null {
  const [reduced, setReduced] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduced(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', setReduced);
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return reduced;
}

function useSkeletonPulse(): Animated.Value {
  const [opacity] = useState(() => new Animated.Value(1));
  const reducedMotion = useReducedMotion();

  useEffect(() => {
    if (reducedMotion !== false) {
      opacity.setValue(1);
      return;
    }
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: SKELETON_PULSE_OPACITY,
          duration: SKELETON_PULSE_MS,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: SKELETON_PULSE_MS,
          useNativeDriver: true,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [opacity, reducedMotion]);

  return opacity;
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
  skeletonStack: { gap: Space[4] },
  skeletonBody: { gap: Space[3] },
  block: { borderRadius: Radius.sm },
  overviewTitle: { width: '36%', height: 14 },
  metricRow: { flexDirection: 'row', gap: Space[4] },
  metric: { flex: 1, gap: Space[2] },
  metricLabel: { width: '62%', height: 10 },
  metricValue: { width: '84%', height: 18 },
  chartTitle: { width: '42%', height: 14 },
  chartBlock: { height: 96, borderRadius: Radius.md },
  listTitle: { width: '34%', height: 14 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  listIcon: { width: 28, height: 28, borderRadius: Radius.full },
  listText: { flex: 1, gap: Space[2] },
  listPrimary: { width: '58%', height: 12 },
  listSecondary: { width: '36%', height: 10 },
  listAmount: { width: 44, height: 12 },
  progressTitle: { width: '40%', height: 14 },
  progressValue: { width: '48%', height: 22 },
  progressTrack: { height: 8, borderRadius: Radius.full },
  progressCaptionRow: { flexDirection: 'row', justifyContent: 'space-between' },
  progressCaption: { width: 72, height: 10 },
});
