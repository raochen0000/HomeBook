import { budgetLevel } from '@/lib/budget';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ThemedText } from '@/components/themed-text';
import { budgetProgressColor, Radius, Space, usePalette } from '@/constants/design';
import { t } from '@/i18n';
import { maskAmount } from '@/lib/format';
import type { CatSlice } from './types';

export function MonthlyBudgetCard({
  title,
  total,
  used,
  topCategory,
  scopeDiffers,
  projected,
  palette,
  hidden,
  onOpen,
}: {
  title: string;
  total: number | null;
  used: number;
  topCategory: CatSlice | null;
  scopeDiffers: boolean;
  projected: number | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpen?: () => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  if (!total || total <= 0) {
    return (
      <View style={[styles.card, styles.budgetCard, { backgroundColor: palette.card }]}>
        <View style={styles.budgetHeading}>
          <View style={styles.budgetTitleRow}>
            <SymbolView name="target" tintColor={palette.textSecondary} size={18} />
            <ThemedText style={[styles.sectionTitle, styles.noMargin, { color: palette.textPrimary }]}>
              {title}
            </ThemedText>
          </View>
          <ThemedText style={{ color: palette.textSecondary }}>{t('settings.notSet')}</ThemedText>
        </View>
        <ThemedText style={{ color: palette.textSecondary }}>
          {t(onOpen ? 'report.setBudgetHint' : 'report.historicalBudgetEmpty')}
        </ThemedText>
        {onOpen ? (
          <Pressable style={[styles.budgetAction, { borderColor: palette.separator }]} onPress={onOpen}>
            <SymbolView name="plus.circle" tintColor={palette.accent} size={17} />
            <ThemedText style={[styles.budgetActionText, { color: palette.accent }]}>
              {t('report.setBudget')}
            </ThemedText>
          </Pressable>
        ) : null}
      </View>
    );
  }

  const percent = Math.round((used / total) * 100);
  const remaining = total - used;
  const over = remaining < 0;
  const progress = Math.min(100, Math.max(0, percent));
  const color = budgetProgressColor(palette, over ? 'danger' : budgetLevel(percent));
  const statusText = over
    ? t('common.overBy', { amount: maskAmount(formatAmount(Math.abs(remaining), ''), hidden) })
    : t('common.leftover', { amount: maskAmount(formatAmount(remaining, ''), hidden) });
  const forecastOver = projected != null && projected > total;

  return (
    <Pressable
      style={[styles.card, styles.budgetCard, { backgroundColor: palette.card }]}
      onPress={onOpen}
      disabled={!onOpen}
      accessibilityRole={onOpen ? 'button' : undefined}
    >
      <View style={styles.budgetHeading}>
        <View style={styles.budgetTitleRow}>
          <SymbolView name="target" tintColor={palette.textSecondary} size={18} />
          <ThemedText style={[styles.sectionTitle, styles.noMargin, { color: palette.textPrimary }]}>
            {title}
          </ThemedText>
        </View>
        <ThemedText style={{ color: over ? palette.state.danger.foreground : palette.textPrimary, fontWeight: '600' }}>
          {statusText}
        </ThemedText>
      </View>
      <View style={[styles.budgetTrack, { backgroundColor: palette.base }]}>
        <View style={[styles.budgetFill, { width: `${progress}%`, backgroundColor: color }]} />
      </View>
      <ThemedText style={[styles.budgetMeta, { color: palette.textSecondary }]}>
        {t('report.usedOf', {
          used: maskAmount(formatAmount(used, ''), hidden),
          total: maskAmount(formatAmount(total, ''), hidden),
          pct: percent,
        })}
      </ThemedText>
      {scopeDiffers || over || forecastOver ? (
        <View style={[styles.budgetInsight, { backgroundColor: palette.base }]}>
          <SymbolView name="exclamationmark.triangle" tintColor={palette.textPrimary} size={17} />
          <Text style={[styles.budgetInsightText, { color: palette.textPrimary }]}>
            {scopeDiffers
              ? t('report.budgetForecastUnavailable')
              : over
                ? t('report.pressureItem', { name: topCategory?.name ?? t('report.thisExpensePressure') })
                : t('report.projectedMonthEnd', { amount: maskAmount(formatAmount(projected ?? 0, ''), hidden) })}
          </Text>
          {onOpen ? <SymbolView name="chevron.right" tintColor={palette.textSecondary} size={13} /> : null}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4] },
  noMargin: { marginBottom: 0 },
  budgetCard: { gap: Space[3] },
  budgetHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  budgetTitleRow: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  budgetTrack: { height: 10, borderRadius: Radius.full, overflow: 'hidden' },
  budgetFill: { height: '100%', borderRadius: Radius.full },
  budgetMeta: { fontSize: 14, fontVariant: ['tabular-nums'] },
  budgetAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[2],
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: Space[3],
  },
  budgetActionText: { fontSize: 15, fontWeight: '600' },
  budgetInsight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    borderRadius: Radius.md,
    paddingHorizontal: Space[3],
    paddingVertical: Space[2],
  },
  budgetInsightText: { flex: 1, fontSize: 13, lineHeight: 18 },
  sectionTitle: { fontSize: 17, fontWeight: '600', marginBottom: Space[3] },
});
