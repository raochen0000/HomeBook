import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type Category, type ReportAnalytics } from '@/api';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { WaterfallGraph, type WaterfallItem } from '@/features/report/waterfall-graph';
import { t } from '@/i18n';
import { signForNet } from '@/lib/format';
import { localDateKey as dateKey } from '@/lib/local-date';
import { reportAccountingTotals } from '@/lib/report';
import type { AnalyticsRange } from './route';
import { SectionCard, useReportCurrency } from './shared';
import { categoriesFor } from './category';

function WaterfallChart({ rows, hidden }: { rows: WaterfallItem[]; hidden: boolean }) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);

  return (
    <>
      <WaterfallGraph rows={rows} hidden={hidden} selectedIndex={selectedIndex} onSelect={setSelectedIndex} />
      <View style={styles.waterfallList}>
        {rows.map((row, index) => (
          <Pressable
            key={index}
            accessibilityRole="button"
            accessibilityLabel={`${row.label} · ${currency(Math.abs(row.delta), signForNet(row.delta), hidden)}`}
            accessibilityState={{ selected: selectedIndex === index }}
            onPress={() => setSelectedIndex(index)}
            style={({ pressed }) => [
              styles.waterfallRow,
              {
                backgroundColor: selectedIndex === index ? palette.cardPill : 'transparent',
                opacity: pressed ? 0.72 : 1,
              },
            ]}
          >
            <View style={[styles.colorDot, { backgroundColor: row.color }]} />
            <Text style={[styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
              {row.label}
            </Text>
            <Text style={{ color: row.color }}>{currency(Math.abs(row.delta), signForNet(row.delta), hidden)}</Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

export function BalanceAnalysis({
  analytics,
  categories,
  range,
  hidden,
  period,
}: {
  analytics: ReportAnalytics;
  categories: Category[];
  range: AnalyticsRange;
  hidden: boolean;
  period: string;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const colors = useCategoryColors();
  const totals = useMemo(
    () => reportAccountingTotals(analytics.summary, analytics.days, dateKey(range.start), dateKey(range.end)),
    [analytics, range],
  );
  const categoryRows = useMemo(
    () => categoriesFor(analytics, categories, 'expense', colors),
    [analytics, categories, colors],
  );
  const categoryTotal = categoryRows.reduce((sum, row) => sum + row.amount, 0);
  const otherExpense = Math.max(0, totals.normalExpense - categoryTotal);
  const rows: WaterfallItem[] = [
    { label: t('report.normalIncome'), delta: totals.normalIncome, color: palette.income },
    ...(totals.goalWithdrawals > 0
      ? [{ label: t('report.goalWithdrawals'), delta: totals.goalWithdrawals, color: palette.income }]
      : []),
    ...categoryRows.map((row) => ({
      label: row.name,
      delta: -row.amount,
      color: row.color,
      share: totals.normalExpense > 0 ? row.amount / totals.normalExpense : undefined,
    })),
    ...(otherExpense > 0
      ? [
          {
            label: t('report.otherConsumption'),
            delta: -otherExpense,
            color: palette.textHint,
            share: totals.normalExpense > 0 ? otherExpense / totals.normalExpense : undefined,
          },
        ]
      : []),
    ...(totals.goalDeposits > 0
      ? [{ label: t('report.goalDeposits'), delta: -totals.goalDeposits, color: palette.expense }]
      : []),
    {
      label: t('report.balance'),
      delta: totals.balance,
      color: totals.balance < 0 ? palette.chart.negativeBalance : palette.chart.balance,
    },
  ];

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.periodBalance', { period })}</Text>
        <Text
          style={[
            styles.heroAmount,
            { color: totals.balance < 0 ? palette.chart.negativeBalance : palette.chart.balance },
          ]}
        >
          {currency(totals.balance, signForNet(totals.balance), hidden)}
        </Text>
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.familyBreakdown')}</Text>

        <WaterfallChart rows={rows} hidden={hidden} />
      </SectionCard>
    </>
  );
}

/** Two aligned text layers keep amounts legible across the fill boundary without a label background. */

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  eyebrow: { fontSize: 13, lineHeight: 18 },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  colorDot: { width: 9, height: 9, borderRadius: Radius.full },
  waterfallList: { gap: Space[1], marginTop: Space[2] },
  waterfallRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    minHeight: 44,
    paddingHorizontal: Space[2],
    borderRadius: Radius.sm,
  },
});
