import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { ReportPreviewCard } from '@/features/report/presentation';
import { t } from '@/i18n';
import { maskAmount, signForNet } from '@/lib/format';
import { balanceRate } from '@/lib/report';
import { type ReportScope } from '@/lib/report-cards';
import { reportComparisonChange } from '@/lib/report-presentation';
import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { FamilyComparison } from './types';

export function MonthlyOverviewCard({
  income,
  expense,
  balance,
  periodText,
  todayLabel,
  currentPeriod,
  futurePeriod,
  comparison,
  palette,
  hidden,
  onOpenComparison,
}: {
  income: number;
  expense: number;
  balance: number;
  periodText: string;
  todayLabel: string;
  currentPeriod: boolean;
  futurePeriod: boolean;
  comparison: FamilyComparison | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpenComparison?: () => void;
}) {
  return (
    <ScopeOverviewCard
      scope="expense"
      income={income}
      expense={expense}
      balance={balance}
      rate={balanceRate(income, balance)}
      periodText={periodText}
      todayLabel={todayLabel}
      currentPeriod={currentPeriod}
      futurePeriod={futurePeriod}
      comparison={comparison}
      palette={palette}
      hidden={hidden}
      onOpenComparison={onOpenComparison}
    />
  );
}

export function MonthlyIncomeOverviewCard({
  income,
  expense,
  balance,
  rate,
  todayLabel,
  periodText = t('dates.thisMonth'),
  currentPeriod,
  futurePeriod,
  comparison,
  palette,
  hidden,
  onOpenComparison,
}: {
  income: number;
  expense: number;
  balance: number;
  rate: number | null;
  periodText?: string;
  todayLabel: string;
  currentPeriod: boolean;
  futurePeriod: boolean;
  comparison: FamilyComparison | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpenComparison?: () => void;
}) {
  return (
    <ScopeOverviewCard
      scope="income"
      income={income}
      expense={expense}
      balance={balance}
      rate={rate}
      periodText={periodText}
      todayLabel={todayLabel}
      currentPeriod={currentPeriod}
      futurePeriod={futurePeriod}
      comparison={comparison}
      palette={palette}
      hidden={hidden}
      onOpenComparison={onOpenComparison}
    />
  );
}

export function MonthlyBalanceOverviewCard({
  income,
  expense,
  balance,
  rate,
  todayLabel,
  periodText = t('dates.thisMonth'),
  currentPeriod,
  futurePeriod,
  comparison,
  palette,
  hidden,
  onOpenComparison,
}: {
  income: number;
  expense: number;
  balance: number;
  rate: number | null;
  periodText?: string;
  todayLabel: string;
  currentPeriod: boolean;
  futurePeriod: boolean;
  comparison: FamilyComparison | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpenComparison?: () => void;
}) {
  return (
    <ScopeOverviewCard
      scope="balance"
      income={income}
      expense={expense}
      balance={balance}
      rate={rate}
      periodText={periodText}
      todayLabel={todayLabel}
      currentPeriod={currentPeriod}
      futurePeriod={futurePeriod}
      comparison={comparison}
      palette={palette}
      hidden={hidden}
      onOpenComparison={onOpenComparison}
    />
  );
}

export function ScopeOverviewCard({
  scope,
  income,
  expense,
  balance,
  rate,
  periodText,
  todayLabel,
  currentPeriod,
  futurePeriod,
  comparison,
  palette,
  hidden,
  onOpenComparison,
  title = t('report.familySummary'),
  showComparison = true,
}: {
  scope: ReportScope;
  income: number;
  expense: number;
  balance: number;
  rate: number | null;
  periodText: string;
  todayLabel: string;
  currentPeriod: boolean;
  futurePeriod: boolean;
  comparison: FamilyComparison | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpenComparison?: () => void;
  title?: string;
  showComparison?: boolean;
}) {
  const { formatAmount } = useFamilyCurrency();
  const { width, fontScale } = useWindowDimensions();
  const rateText = rate == null ? '—' : `${Math.round(rate * 100)}%`;
  if (futurePeriod) {
    return (
      <ReportPreviewCard
        onPress={futurePeriod ? undefined : onOpenComparison}
        style={[styles.monthlyOverview, { backgroundColor: palette.card }]}
        accessible
      >
        <ThemedText style={[styles.overviewTitle, { color: palette.textPrimary }]}>
          {title} · {t('report.futurePeriod')}
        </ThemedText>
        <ThemedText style={[styles.chartSelection, { color: palette.textSecondary }]}>
          {t('report.futureReportHint')}
        </ThemedText>
      </ReportPreviewCard>
    );
  }
  const metrics =
    scope === 'income'
      ? [
          {
            label: t('report.thisIncome'),
            value: maskAmount(formatAmount(income), hidden),
            color: palette.amountIncome,
          },
          {
            label: t(balance < 0 ? 'report.deficit' : 'report.thisBalance'),
            value: maskAmount(formatAmount(balance), hidden),
            color: balance < 0 ? palette.chart.negativeBalance : palette.chart.balance,
          },
          {
            label: t('report.thisExpense'),
            value: maskAmount(formatAmount(expense, expense < 0 ? '-' : ''), hidden),
            color: palette.amountExpense,
          },
        ]
      : scope === 'balance'
        ? [
            {
              label: t(balance < 0 ? 'report.deficit' : 'report.thisBalance'),
              value: maskAmount(formatAmount(balance), hidden),
              color: balance < 0 ? palette.chart.negativeBalance : palette.chart.balance,
            },
            {
              label: t('report.savingsRateShort'),
              value: rateText,
              color: rate != null && rate < 0 ? palette.chart.negativeBalance : palette.textPrimary,
            },
            {
              label: t('report.thisExpense'),
              value: maskAmount(formatAmount(expense, expense < 0 ? '-' : ''), hidden),
              color: palette.amountExpense,
            },
          ]
        : [
            {
              label: t('report.thisExpense'),
              value: maskAmount(formatAmount(expense, expense < 0 ? '-' : ''), hidden),
              color: palette.amountExpense,
            },
            {
              label: t(balance < 0 ? 'report.deficit' : 'report.thisBalance'),
              value: maskAmount(formatAmount(balance), hidden),
              color: balance < 0 ? palette.chart.negativeBalance : palette.chart.balance,
            },
            {
              label: t('report.thisIncome'),
              value: maskAmount(formatAmount(income), hidden),
              color: palette.amountIncome,
            },
          ];

  const stacked = width < 375 || fontScale > 1.15 || metrics.some((metric) => metric.value.length > 11);

  return (
    <ReportPreviewCard
      onPress={futurePeriod ? undefined : onOpenComparison}
      accessibilityLabel={`${t('report.overviewA11y', {
        period: periodText,
        income: maskAmount(formatAmount(income, '+'), hidden),
        expense: maskAmount(formatAmount(expense, '-'), hidden),
        balance: maskAmount(formatAmount(balance, signForNet(balance)), hidden),
        suffix: currentPeriod ? t('report.overviewInProgress') : '',
      })}${comparison ? ` · ${comparison.shortLabel} · ${comparisonChangeText(scope, comparison, hidden, formatAmount)}` : ''}`}
      style={[styles.monthlyOverview, { backgroundColor: palette.card }]}
    >
      <View style={styles.overviewHeader}>
        <Text accessibilityRole="header" style={[styles.overviewTitle, { color: palette.textPrimary }]}>
          {title}
        </Text>
        <Text style={[styles.overviewStatusText, { color: palette.state.info.foreground }]}>
          {currentPeriod ? t('report.asOf', { date: todayLabel }) : t('dates.settled')}
        </Text>
      </View>
      <View>
        <View style={[styles.overviewMetrics, stacked && { flexDirection: 'column', gap: Space[3] }]}>
          {metrics.map((metric, index) => (
            <View
              key={metric.label}
              style={[
                styles.monthlyOverviewCell,
                stacked && { flex: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
                !stacked &&
                  index > 0 && { borderLeftColor: palette.separator, borderLeftWidth: StyleSheet.hairlineWidth },
              ]}
            >
              <ThemedText style={[styles.monthlyOverviewLabel, { color: palette.textSecondary }]}>
                {metric.label}
              </ThemedText>
              <ThemedText
                style={[styles.monthlyOverviewAmount, { color: metric.color }]}
                selectable
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.75}
              >
                {metric.value}
              </ThemedText>
            </View>
          ))}
        </View>
      </View>
      {showComparison ? (
        <View style={[styles.overviewComparison, { borderTopColor: palette.separator }]}>
          <Text style={[styles.overviewComparisonLabel, { color: palette.textSecondary }]}>
            {comparison
              ? `${t('report.samePeriodMetric', { metric: t(scope === 'balance' ? 'report.balance' : `record.${scope}`) })} · ${comparison.shortLabel}`
              : t('report.noComparableData')}
          </Text>
          {comparison ? (
            <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>
              {comparisonChangeText(scope, comparison, hidden, formatAmount)}
            </Text>
          ) : null}
          {onOpenComparison ? <SymbolView name="chevron.right" size={13} tintColor={palette.textSecondary} /> : null}
        </View>
      ) : null}
    </ReportPreviewCard>
  );
}

function comparisonChangeText(
  scope: ReportScope,
  comparison: FamilyComparison,
  hidden: boolean,
  formatAmount: ReturnType<typeof useFamilyCurrency>['formatAmount'],
): string {
  const change = reportComparisonChange(
    comparison.currentValues[scope],
    comparison.previousValues[scope],
    comparison.currentValues.hasRecords,
    comparison.previousValues.hasRecords,
    { amountOnly: scope === 'balance' },
  );
  if (change.kind === 'no-current') return t('report.noCurrentMatches');
  if (change.kind === 'no-previous') return t('report.noPreviousMatches');
  if (change.kind === 'no-records') return t('report.comparisonNoRecords');
  if (change.value === 0) return t('report.flat');
  if (change.kind === 'amount') return maskAmount(formatAmount(change.value, signForNet(change.value)), hidden);
  const pct = Math.abs(change.value);
  return `${change.value > 0 ? '↑' : '↓'} ${pct < 0.1 ? '<0.1' : pct.toFixed(1)}%`;
}

const styles = StyleSheet.create({
  overviewComparison: {
    minHeight: 24,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: Space[2],
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  overviewComparisonLabel: { flex: 1, fontSize: 12, lineHeight: 18 },
  monthlyOverview: { borderRadius: Radius.lg, padding: Space[4], paddingBottom: Space[2], gap: Space[2] },
  overviewHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  overviewTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700' },
  overviewStatusText: { fontSize: 11, lineHeight: 14, fontWeight: '700' },
  overviewMetrics: { flexDirection: 'row', alignItems: 'stretch' },
  monthlyOverviewCell: { flex: 1, minWidth: 0, gap: Space[1], paddingHorizontal: Space[2] },
  monthlyOverviewLabel: { fontSize: 13 },
  monthlyOverviewAmount: { fontSize: 18, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  chartSelection: { marginTop: Space[2], fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
});
