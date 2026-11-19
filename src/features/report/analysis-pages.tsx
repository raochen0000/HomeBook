import { useFamilyCurrency } from '@/features/family/currency-context';
import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, FlatList, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Line, Polyline, Rect } from 'react-native-svg';

import {
  useAccountingPrefs,
  useAllCategories,
  useCategoryDetail,
  useCategoryLayout,
  useFamilyMembers,
  useMyFamily,
  useReportAnalytics,
  useReportExpenseRanking,
  useReportExpenseRankingSummary,
  useTransaction,
  type Category,
  type CategoryLayout,
  type FamilyMember,
  type ReportAnalytics,
  type ReportAnalyticsInput,
} from '@/api';
import { UserAvatar } from '@/components/user-avatar';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { ComparisonChart, TrendChart } from '@/features/report/analysis-charts';
import { Donut } from '@/features/report/donut';
import { useReportInsights } from '@/features/report/insights-context';
import { buildExpensePeriodStats } from '@/features/report/more-stats';
import { displayCategoryName, i18n, t, useLocalePreference } from '@/i18n';
import { categoryColorKey, categorySymbol } from '@/lib/category-style';
import { buildCategoryHierarchy, categoryDescendantIds } from '@/lib/category-hierarchy';
import { calendarDateInTimeZone, maskAmount, signForNet } from '@/lib/format';
import { memberDisplayName } from '@/lib/member-name';
import { reportComparisonRangeLabel } from '@/lib/report-presentation';
import {
  balanceRate,
  calendarDayDifference,
  categoryChanges,
  equalPeriodIncomeExpenseSeries,
  incomeExpenseSeries,
  reportAccountingTotals,
  reportCalendarDayTimestamp,
  reportDayFlows,
  reportPeriodCashFlow,
  reportTrendAverage,
  type Dimension,
} from '@/lib/report';

export type ReportAnalysisView =
  | 'trend'
  | 'category'
  | 'balance'
  | 'member'
  | 'rhythm'
  | 'insights'
  | 'category-detail'
  | 'comparison'
  | 'category-change'
  | 'top-expenses';

const EMPTY_INPUT: ReportAnalyticsInput = {
  start: '1970-01-01',
  end: '1970-01-02',
  previousStart: '1969-12-31',
  historyStart: '1970-01-01',
  memberIds: [],
  categoryIds: [],
};

type RouteParams = Record<string, string | string[]>;
type AnalyticsRange = { start: Date; end: Date };
type ComparisonRanges = { current: AnalyticsRange; previous: AnalyticsRange };
type AnalysisScope = 'expense' | 'income' | 'balance';
type DisplayCategory = { id: string; name: string; amount: number; color: string };

function firstParam(params: RouteParams, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

function idParams(params: RouteParams, key: string): string[] {
  const value = firstParam(params, key);
  return value ? value.split(',').filter(Boolean) : [];
}

function parseDateKey(value: string | undefined): Date | null {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function addDays(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function routeInput(params: RouteParams): ReportAnalyticsInput | null {
  const start = firstParam(params, 'start');
  const end = firstParam(params, 'end');
  const previousStart = firstParam(params, 'previousStart');
  const historyStart = firstParam(params, 'historyStart');
  if (!parseDateKey(start) || !parseDateKey(end) || !parseDateKey(previousStart) || !parseDateKey(historyStart))
    return null;
  return {
    start: start ?? '',
    end: end ?? '',
    previousStart: previousStart ?? '',
    historyStart: historyStart ?? '',
    memberIds: idParams(params, 'members'),
    categoryIds: idParams(params, 'categories'),
  };
}

function comparisonRanges(params: RouteParams): ComparisonRanges | null {
  const currentStart = parseDateKey(firstParam(params, 'comparisonCurrentStart'));
  const currentEnd = parseDateKey(firstParam(params, 'comparisonCurrentEnd'));
  const previousStart = parseDateKey(firstParam(params, 'comparisonPreviousStart'));
  const previousEnd = parseDateKey(firstParam(params, 'comparisonPreviousEnd'));
  if (!currentStart || !currentEnd || !previousStart || !previousEnd) return null;
  if (currentEnd <= currentStart || previousEnd <= previousStart) return null;
  return { current: { start: currentStart, end: currentEnd }, previous: { start: previousStart, end: previousEnd } };
}

function scopeFromParam(value: string | undefined): AnalysisScope {
  if (value === 'income' || value === 'balance') return value;
  return 'expense';
}

function dimensionFromParam(value: string | undefined): Dimension {
  if (value === 'week' || value === 'year' || value === 'custom') return value;
  return 'month';
}

function useReportCurrency() {
  const { formatAmount } = useFamilyCurrency();
  return (value: number, sign: '+' | '-' | '' = '', hidden = false) => maskAmount(formatAmount(value, sign), hidden);
}

function SectionCard({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return <View style={[styles.card, { backgroundColor: palette.card }]}>{children}</View>;
}

function PageState({ loading, error, onRetry }: { loading: boolean; error: boolean; onRetry: () => void }) {
  const palette = usePalette();
  if (loading) {
    return (
      <View style={styles.state} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.state}>
        <SymbolView name="exclamationmark.triangle" tintColor={palette.warning} size={30} />
        <Text style={[styles.stateTitle, { color: palette.textPrimary }]}>{t('common.loadFailed')}</Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <Text style={{ color: palette.accent }}>{t('common.retry')}</Text>
        </Pressable>
      </View>
    );
  }
  return null;
}

function TrendAnalysis({
  analytics,
  range,
  dimension,
  scope,
  currentPeriod,
  hidden,
}: {
  analytics: ReportAnalytics;
  range: AnalyticsRange;
  dimension: Dimension;
  scope: AnalysisScope;
  currentPeriod: boolean;
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const series = useMemo(() => {
    const flows = reportDayFlows(analytics.days, true);
    return dimension === 'custom'
      ? equalPeriodIncomeExpenseSeries(range, flows)
      : incomeExpenseSeries(dimension, range.start, flows);
  }, [analytics.days, dimension, range]);
  const metric = scope === 'income' ? 'income' : 'expense';
  const { average, count } = reportTrendAverage(series.map((item) => item[metric]));
  const includesCurrent = currentPeriod && (series.at(-1)?.[metric] ?? 0) > 0;
  const periodsLabel = t(metric === 'income' ? 'report.activeIncomePeriods' : 'report.activeExpensePeriods', { count });
  const averageScope = `${periodsLabel}${includesCurrent ? ` · ${t('report.averageIncludesCurrent')}` : ''}`;

  return (
    <>
      <TrendChart series={series} metric={metric} hidden={hidden} currentPeriod={currentPeriod} average={average} />
      <Text
        style={[styles.caption, { color: palette.textSecondary, textAlign: 'center' }]}
        accessibilityLabel={`${t(metric === 'income' ? 'report.chartAvgIncome' : 'report.chartAvgExpense', {
          count,
          amount: currency(average, '', hidden),
        })} · ${averageScope} · ${t('report.ordinaryFlowScope')}${currentPeriod ? ` · ${t('report.inProgressTrendHint')}` : ''}`}
      >
        {averageScope}
      </Text>
    </>
  );
}

function categoriesFor(
  analytics: ReportAnalytics,
  categories: Category[],
  scope: 'expense' | 'income',
  colors: ReturnType<typeof useCategoryColors>,
): DisplayCategory[] {
  const byId = new Map(categories.map((category) => [category.id, category]));
  const display = (categoryId: string, amount: number) => {
    const category = byId.get(categoryId);
    const storedName = category?.name ?? (scope === 'income' ? '其他收入' : '未分类');
    return {
      id: categoryId,
      name: category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized'),
      amount,
      color: colors[categoryColorKey(storedName, scope, category?.color_key)],
    };
  };
  const rows =
    scope === 'income'
      ? analytics.incomeCategories.map((item) => display(item.categoryId, item.amount))
      : analytics.expenseCategories.map((item) => display(item.categoryId, item.currentAmount));
  return rows.filter((item) => item.amount > 0).sort((a, b) => b.amount - a.amount);
}

function ExpenseMixSummary({
  rows,
  total,
  hidden,
  formatShare,
}: {
  rows: DisplayCategory[];
  total: number;
  hidden: boolean;
  formatShare: (amount: number) => string;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const title = t('report.expenseMixPeriodTotal');
  const info = t('report.expenseMixDetailsInfo');
  const chartRows = rows.slice(0, 5);
  const remaining = rows.slice(5);
  if (remaining.length) {
    chartRows.push({
      id: '__remaining__',
      name: t('report.expenseMixRemaining', { count: remaining.length }),
      color: palette.separator,
      amount: remaining.reduce((sum, row) => sum + row.amount, 0),
    });
  }
  const selectedIndex = Math.max(
    0,
    chartRows.findIndex((row) => row.id === selectedId),
  );
  const selected = chartRows[selectedIndex];
  const topThree = rows.slice(0, 3).reduce((sum, row) => sum + row.amount, 0);
  return (
    <SectionCard>
      <View style={styles.expenseMixHeading}>
        <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
          {title}
        </Text>
      </View>
      <Text selectable style={[styles.heroAmount, { color: palette.textPrimary }]}>
        {currency(total, '', hidden)}
      </Text>
      {selected ? (
        <>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>
            {t('report.expenseMixCategoryCount', { count: rows.length })}
          </Text>
          <View style={styles.donutRow}>
            <Donut
              slices={hidden ? [] : chartRows.map((row) => ({ value: row.amount, color: row.color }))}
              size={152}
              strokeWidth={24}
              segmentGap={2}
              trackColor={palette.base}
              accessibilityLabel={t('report.expenseCategory')}
              accessibilityValue={`${selected.name} · ${formatShare(selected.amount)} · ${currency(selected.amount, '', hidden)}`}
              selectedSlice={hidden ? undefined : selectedIndex}
              onSlicePress={hidden ? undefined : (index) => setSelectedId(chartRows[index]?.id ?? null)}
            >
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[styles.expenseMixDonutValue, { color: palette.textPrimary }]}
              >
                {formatShare(selected.amount)}
              </Text>
            </Donut>
            <View
              style={[styles.expenseMixFocus, { borderStartColor: palette.separator }]}
              accessibilityLiveRegion="polite"
            >
              <Text style={[styles.caption, { color: palette.textSecondary }]}>
                {t(selectedIndex === 0 ? 'report.expenseMixLargest' : 'report.expenseMixSelected')}
              </Text>
              <View style={styles.expenseMixFocusName}>
                <View style={[styles.colorDot, { backgroundColor: selected.color }]} />
                <Text style={[styles.cardTitle, styles.flex, { color: palette.textPrimary }]}>{selected.name}</Text>
              </View>
              <Text style={[styles.expenseMixFocusAmount, { color: palette.memberExpense }]}>
                {currency(selected.amount, '', hidden)}
              </Text>
              {rows.length >= 3 ? (
                <Text
                  style={[
                    styles.expenseMixConcentration,
                    styles.caption,
                    { color: palette.textSecondary, borderTopColor: palette.separator },
                  ]}
                >
                  {t('report.expenseMixTopThree', { share: formatShare(topThree) })}
                </Text>
              ) : null}
            </View>
          </View>
        </>
      ) : (
        <View style={styles.chartEmpty}>
          <SymbolView name="chart.pie" tintColor={palette.textTertiary} size={34} />
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        </View>
      )}
      <Text style={[styles.caption, { color: palette.textSecondary }]}>{info}</Text>
    </SectionCard>
  );
}

function CategoryAnalysis({
  analytics,
  categories,
  scope,
  hidden,
  onOpenDetail,
}: {
  analytics: ReportAnalytics;
  categories: Category[];
  scope: 'expense' | 'income';
  hidden: boolean;
  onOpenDetail: (id?: string) => void;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const colors = useCategoryColors();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const rows = useMemo(
    () => categoriesFor(analytics, categories, scope, colors),
    [analytics, categories, scope, colors],
  );
  const total = rows.reduce((sum, item) => sum + item.amount, 0);
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const shareFormatter = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const formatShare = (amount: number) => {
    if (hidden) return '****';
    const ratio = total > 0 ? amount / total : 0;
    return ratio > 0 && ratio < 0.001 ? `<${shareFormatter.format(0.001)}` : shareFormatter.format(ratio);
  };

  return (
    <>
      {scope === 'expense' ? (
        <ExpenseMixSummary rows={rows} total={total} hidden={hidden} formatShare={formatShare} />
      ) : (
        <SectionCard>
          <View style={styles.categorySummaryHeader}>
            <Text selectable style={[styles.heroAmount, { color: palette.textPrimary }]}>
              {currency(total, '', hidden)}
            </Text>
            <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.ordinaryFlowScope')}</Text>
          </View>
          {rows.length === 0 ? (
            <View style={styles.chartEmpty}>
              <SymbolView name="chart.pie" tintColor={palette.textTertiary} size={34} />
              <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicIncome')}</Text>
            </View>
          ) : (
            <View style={styles.donutRow}>
              <Donut
                slices={rows.map((row) => ({ value: row.amount, color: row.color }))}
                size={152}
                strokeWidth={24}
                trackColor={palette.base}
                accessibilityLabel={t('report.incomeStructure')}
                onSlicePress={(index) => setSelectedId(rows[index]?.id ?? null)}
              />
              <View style={styles.donutSummary}>
                {selected ? (
                  <>
                    <Text style={[styles.donutSummaryValue, { color: palette.textPrimary }]}>
                      {Math.round((selected.amount / total) * 100)}%
                    </Text>
                    <Text style={[styles.caption, { color: palette.textSecondary }]}>{selected.name}</Text>
                  </>
                ) : (
                  <Text style={[styles.cardTitle, { color: palette.textSecondary }]}>
                    {t('report.categoryCount', { count: rows.length })}
                  </Text>
                )}
              </View>
            </View>
          )}
        </SectionCard>
      )}
      {rows.length > 0 ? (
        <SectionCard>
          <View style={[styles.cardHeader, scope === 'expense' && styles.expenseMixRankingHeader]}>
            <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.categoryRanking')}</Text>
            {scope === 'income' ? (
              <Pressable accessibilityRole="button" onPress={() => onOpenDetail()} style={styles.textAction}>
                <Text style={{ color: palette.accent }}>{t('report.viewCategoryDetail')}</Text>
                <SymbolView name="chevron.right" tintColor={palette.accent} size={12} />
              </Pressable>
            ) : null}
          </View>
          {(scope === 'expense' ? rows : rows.slice(0, 6)).map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              onPress={() => onOpenDetail(row.id)}
              style={[styles.categoryRow, { borderBottomColor: palette.separator }]}
            >
              <View style={[styles.colorDot, { backgroundColor: row.color }]} />
              <Text
                style={[styles.categoryName, { color: palette.textPrimary }]}
                numberOfLines={scope === 'income' ? 1 : undefined}
              >
                {row.name}
              </Text>
              <Text style={[styles.categoryPercent, { color: palette.textSecondary }]}>
                {scope === 'expense' ? formatShare(row.amount) : `${Math.round((row.amount / total) * 100)}%`}
              </Text>
              <Text style={[styles.amount, { color: scope === 'income' ? palette.income : palette.expense }]}>
                {currency(row.amount, scope === 'income' ? '+' : '-', hidden)}
              </Text>
              <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={14} />
            </Pressable>
          ))}
        </SectionCard>
      ) : null}
    </>
  );
}

function ComparisonAnalysis({
  analytics,
  ranges,
  scope,
  period,
  hidden,
}: {
  analytics: ReportAnalytics;
  ranges: ComparisonRanges;
  scope: AnalysisScope;
  period: string;
  hidden: boolean;
}) {
  const palette = usePalette();
  const initialMetric = scope === 'balance' ? 'balance' : scope;
  const current = reportPeriodCashFlow(analytics.days, dateKey(ranges.current.start), dateKey(ranges.current.end));
  const previous = reportPeriodCashFlow(analytics.days, dateKey(ranges.previous.start), dateKey(ranges.previous.end));
  const rangeLabel = t('report.comparisonRanges', {
    current: `${dateKey(ranges.current.start)}–${dateKey(addDays(ranges.current.end, -1))}`,
    previous: `${dateKey(ranges.previous.start)}–${dateKey(addDays(ranges.previous.end, -1))}`,
    currentDays: calendarDayDifference(ranges.current.start, ranges.current.end),
    previousDays: calendarDayDifference(ranges.previous.start, ranges.previous.end),
  });

  if (!current.hasRecords && !previous.hasRecords) {
    return <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.noComparableData')}</Text>;
  }
  const currentDays = calendarDayDifference(ranges.current.start, ranges.current.end);
  const previousDays = calendarDayDifference(ranges.previous.start, ranges.previous.end);
  return (
    <ComparisonChart
      current={current}
      previous={previous}
      initialMetric={initialMetric}
      currentLabel={reportComparisonRangeLabel(
        ranges.current.start,
        addDays(ranges.current.end, -1),
        new Date(),
        i18n.language,
      )}
      previousLabel={reportComparisonRangeLabel(
        ranges.previous.start,
        addDays(ranges.previous.end, -1),
        new Date(),
        i18n.language,
      )}
      rangeDescription={`${period} · ${rangeLabel} · ${t('report.familyBaseline')} · ${t('report.balanceRateScopeHint')}`}
      footer={t(currentDays === previousDays ? 'report.comparisonScopeDays' : 'report.comparisonScopeUnequalDays', {
        count: currentDays,
        current: currentDays,
        previous: previousDays,
      })}
      hidden={hidden}
    />
  );
}

function CategoryChangeAnalysis({
  current,
  previous,
  ranges,
  today,
  categories,
  hidden,
  onOpenDetail,
}: {
  current: ReportAnalytics;
  previous: ReportAnalytics;
  ranges: ComparisonRanges;
  today: Date;
  categories: Category[];
  hidden: boolean;
  onOpenDetail: (id: string) => void;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const colors = useCategoryColors();
  const rows = useMemo(() => {
    const byId = new Map(categories.map((category) => [category.id, category]));
    return categoryChanges(
      current.expenseCategories.map((item) => ({ categoryId: item.categoryId, currentAmount: item.currentAmount })),
      previous.expenseCategories.map((item) => ({ categoryId: item.categoryId, currentAmount: item.currentAmount })),
    ).map((item) => {
      const category = byId.get(item.categoryId);
      const storedName = category?.name ?? '';
      return {
        ...item,
        name: category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized'),
        color: colors[categoryColorKey(storedName, 'expense', category?.color_key)],
      };
    });
  }, [categories, colors, current.expenseCategories, previous.expenseCategories]);
  const max = Math.max(1, ...rows.flatMap((row) => [row.currentAmount, row.previousAmount]));

  if (rows.length === 0) {
    return (
      <SectionCard>
        <Text style={{ color: palette.textSecondary }}>{t('report.noComparableData')}</Text>
      </SectionCard>
    );
  }

  const periods = [
    { key: 'previous', label: t('report.prevPeriod'), amount: previous.summary.expenseNormalAmount },
    { key: 'current', label: t('report.thisPeriod'), amount: current.summary.expenseNormalAmount },
  ] as const;
  const [previousPeriod, currentPeriod] = periods;
  const maxTotal = Math.max(1, currentPeriod.amount, previousPeriod.amount);
  const totalDelta = currentPeriod.amount - previousPeriod.amount;
  const percentFormatter = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });
  const changePercent = (difference: number, base: number) => {
    const ratio = Math.abs(difference) / base;
    const percent = ratio < 0.001 ? `<${percentFormatter.format(0.001)}` : percentFormatter.format(ratio);
    return `${difference > 0 ? '↑' : '↓'} ${percent}`;
  };
  const changeColor = (difference: number) =>
    difference > 0 ? palette.memberExpense : difference < 0 ? palette.memberIncome : palette.textSecondary;
  const totalChange = hidden
    ? '****'
    : totalDelta === 0
      ? t('report.flat')
      : `${t(totalDelta > 0 ? 'report.spentMore' : 'report.spentLess', {
          amount: currency(totalDelta),
        })} · ${previousPeriod.amount > 0 ? changePercent(totalDelta, previousPeriod.amount) : t('report.noPreviousBase')}`;

  return (
    <>
      <SectionCard>
        <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
          {t('report.comparedExpenses')}
        </Text>
        <Text style={[styles.amount, { color: hidden ? palette.textSecondary : changeColor(totalDelta) }]}>
          {totalChange}
        </Text>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.changeColumns, { borderBottomColor: palette.separator }]}
        >
          {periods.map(({ key, amount }) => (
            <View key={key} style={styles.changeColumn}>
              <Text style={[styles.amount, styles.changePeriodText, { color: palette.textPrimary }]}>
                {currency(amount, '', hidden)}
              </Text>
              {!hidden && amount > 0 ? (
                <View
                  style={[
                    styles.changeColumnBar,
                    { height: (amount / maxTotal) * 112 },
                    key === 'previous'
                      ? { borderColor: palette.textSecondary, borderWidth: 2, borderBottomWidth: 0 }
                      : { backgroundColor: palette.expense },
                  ]}
                />
              ) : null}
            </View>
          ))}
        </View>
        <View style={styles.changePeriodLabels}>
          {periods.map(({ key, label, amount }) => {
            const { start, end } = ranges[key];
            const date = reportComparisonRangeLabel(start, addDays(end, -1), today, i18n.language);
            return (
              <View
                key={key}
                style={styles.changeColumn}
                accessible
                accessibilityLabel={`${label} ${date} · ${currency(amount, '', hidden)}`}
              >
                <Text style={[styles.caption, styles.changePeriodText, { color: palette.textSecondary }]}>
                  {label} {date}
                </Text>
              </View>
            );
          })}
        </View>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.comparedExpenseScope')}</Text>
      </SectionCard>
      <SectionCard>
        <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
          {t('report.categoryChangesTitle')}
        </Text>
        {rows.map((row) => {
          const difference = row.currentAmount - row.previousAmount;
          const isNew = row.previousAmount === 0 && row.currentAmount > 0;
          const change = hidden
            ? '****'
            : isNew
              ? t('report.newItem')
              : difference === 0
                ? t('report.flat')
                : changePercent(difference, row.previousAmount);
          const delta = hidden || difference === 0 ? '' : currency(difference, signForNet(difference));
          const changeDetail = !hidden && isNew ? `${delta} · ${t('report.noPreviousBase')}` : delta;
          const amounts = { previous: row.previousAmount, current: row.currentAmount };
          return (
            <Pressable
              key={row.categoryId}
              accessibilityRole="button"
              accessibilityLabel={`${row.name} · ${t('report.summaryComparisonMetric', {
                metric: t('record.expense'),
                current: currency(row.currentAmount, '', hidden),
                previous: currency(row.previousAmount, '', hidden),
              })} · ${change}${changeDetail ? ` · ${changeDetail}` : ''}`}
              onPress={() => onOpenDetail(row.categoryId)}
              style={({ pressed }) => [
                styles.changeRow,
                { borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
              ]}
            >
              <View style={styles.changeRowHeader}>
                <View style={[styles.colorDot, { backgroundColor: row.color }]} />
                <Text style={[styles.flex, styles.changeCategoryName, { color: palette.textPrimary }]}>{row.name}</Text>
                <View style={styles.categoryChangeText}>
                  <Text style={[styles.amount, { color: hidden ? palette.textSecondary : changeColor(difference) }]}>
                    {change}
                  </Text>
                  {changeDetail ? (
                    <Text style={[styles.caption, styles.changeAmountText, { color: palette.textSecondary }]}>
                      {changeDetail}
                    </Text>
                  ) : null}
                </View>
                <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={13} />
              </View>
              <View style={styles.changeBars}>
                {periods.map(({ key, label }) => (
                  <View key={key} style={styles.changeBarRow}>
                    <Text style={[styles.caption, styles.changeBarLabel, { color: palette.textSecondary }]}>
                      {label}
                    </Text>
                    <View style={[styles.changeTrack, styles.changeBarTrack, { backgroundColor: palette.base }]}>
                      {!hidden && amounts[key] > 0 ? (
                        <View
                          style={[
                            styles.changeFill,
                            { width: `${(amounts[key] / max) * 100}%` },
                            key === 'previous'
                              ? { borderColor: row.color, borderWidth: 1.5, backgroundColor: palette.card }
                              : { backgroundColor: row.color },
                          ]}
                        />
                      ) : null}
                    </View>
                    <Text style={[styles.caption, styles.changeBarAmount, { color: palette.textPrimary }]}>
                      {currency(amounts[key], '', hidden)}
                    </Text>
                  </View>
                ))}
              </View>
            </Pressable>
          );
        })}
      </SectionCard>
    </>
  );
}

function TopExpensesAnalysis() {
  const currency = useReportCurrency();
  useLocalePreference();
  const params = useLocalSearchParams<'/report/[view]', RouteParams>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const familyQ = useMyFamily();
  const categoriesQ = useAllCategories();
  const prefsQ = useAccountingPrefs();
  const hidden = prefsQ.data?.amount_privacy ?? true;
  const [selected, setSelected] = useState<ReportAnalytics['topExpenses'][number] | null>(null);
  const input = routeInput(params);
  const family = familyQ.data;
  const fullRanking = firstParam(params, 'ranking') === 'all';
  const groupId = firstParam(params, 'rankingCategory');
  const overview = !fullRanking && !groupId;
  const rankingScope =
    input && input.start < input.end && family
      ? {
          start: input.start,
          end: input.end,
          memberIds: input.memberIds,
          categoryIds: input.categoryIds,
          familyId: family.id,
        }
      : null;
  const summaryQ = useReportExpenseRankingSummary(fullRanking ? null : rankingScope);
  const summary = summaryQ.data;
  const group = summary?.groups.find((entry) => entry.categoryId === groupId);
  const boundary = summary?.top.at(-1);
  const rankingQ = useReportExpenseRanking(
    rankingScope && family && (fullRanking || (group && boundary))
      ? {
          ...rankingScope,
          timeZone: family.timezone,
          ...(group && boundary
            ? {
                categoryIds: [group.categoryId],
                startAfter: { id: boundary.id, occurredAt: boundary.occurredAt, amount: boundary.amount },
              }
            : {}),
        }
      : null,
  );
  const rankedRows = useMemo(() => {
    const ranked = new Map<string, ReportAnalytics['topExpenses'][number]>();
    for (const page of rankingQ.data?.pages ?? []) {
      for (const item of page.rows) {
        if (!ranked.has(item.id)) ranked.set(item.id, item);
      }
    }
    return [...ranked.values()];
  }, [rankingQ.data]);
  const categoriesById = useMemo(
    () => new Map(categoriesQ.data?.map((category) => [category.id, category])),
    [categoriesQ.data],
  );
  const shortDate = new Intl.DateTimeFormat(i18n.language, {
    month: 'numeric',
    day: 'numeric',
    timeZone: family?.timezone,
  });
  const fullDate = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: family?.timezone });
  const listing = fullRanking || !!group;
  const rows = overview ? (summary?.top ?? []) : rankedRows;
  const restCount = summary ? summary.totalCount - summary.top.length : 0;
  const available = !!categoriesQ.data && (listing ? !!rankingQ.data : !!summary);

  const openRanking = (next: { ranking: 'all' } | { rankingCategory: string }) =>
    router.push({ pathname: '/report/[view]', params: { ...params, ...next } });
  const openAllRanking = () => openRanking({ ranking: 'all' });
  const retry = () => {
    if (!family) void familyQ.refetch();
    if (!categoriesQ.data) void categoriesQ.refetch();
    if (rankingScope && !fullRanking && (!summary || summaryQ.isError)) void summaryQ.refetch();
    if (rankingScope && listing && (!rankingQ.data || rankingQ.isError)) void rankingQ.refetch();
  };
  const loadNextPage = () => {
    if (rankingQ.hasNextPage && rankingQ.fetchStatus === 'idle') {
      void rankingQ.fetchNextPage({ cancelRefetch: false });
    }
  };

  if (!available) {
    const error =
      !input ||
      input.start >= input.end ||
      (!family && (familyQ.isError || familyQ.fetchStatus === 'paused' || familyQ.isSuccess)) ||
      (!categoriesQ.data && (categoriesQ.isError || categoriesQ.fetchStatus === 'paused')) ||
      (!fullRanking && !summary && (summaryQ.isError || summaryQ.fetchStatus === 'paused')) ||
      (listing && !rankingQ.data && (rankingQ.isError || rankingQ.fetchStatus === 'paused'));
    return (
      <View style={[styles.flex, { backgroundColor: palette.base }]}>
        <PageState loading={!error} error={error} onRetry={retry} />
        {overview && rankingScope && error ? (
          <Pressable accessibilityRole="button" onPress={openAllRanking} style={styles.loadMore}>
            <Text style={{ color: palette.accent }}>{t('report.viewFullExpenseRanking')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        style={{ backgroundColor: palette.base }}
        contentContainerStyle={[styles.expenseList, { paddingBottom: insets.bottom + Space[3] }]}
        contentInsetAdjustmentBehavior="never"
        showsVerticalScrollIndicator={false}
        bounces={false}
        onEndReached={listing && !rankingQ.isFetchNextPageError ? loadNextPage : undefined}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <>
            {summaryQ.isRefetchError || rankingQ.isRefetchError ? (
              <Pressable
                accessibilityRole="button"
                onPress={retry}
                style={[styles.inlineNotice, { backgroundColor: palette.card, marginBottom: Space[3] }]}
              >
                <Text style={{ color: palette.textSecondary }}>{t('report.refreshFailedCached')}</Text>
                <Text style={{ color: palette.accent }}>{t('common.retry')}</Text>
              </Pressable>
            ) : null}
            {overview && summary && rows.length > 0 ? (
              <ExpenseRankingSummary summary={summary} hidden={hidden} />
            ) : null}
            {rows.length > 0 ? (
              <View style={[styles.expenseListHeader, { backgroundColor: palette.card }]}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
                  {overview
                    ? t('report.expenseRankingHighlights')
                    : group
                      ? expenseCategoryName(categoriesById.get(group.categoryId))
                      : t('report.topExpensesRanking')}
                </Text>
                {overview && restCount > 0 ? (
                  <Pressable accessibilityRole="button" onPress={openAllRanking} style={styles.textAction}>
                    <Text style={{ color: palette.accent, flexShrink: 1 }}>{t('report.viewFullExpenseRanking')}</Text>
                    <SymbolView name="chevron.right" tintColor={palette.accent} size={12} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          <SectionCard>
            <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
          </SectionCard>
        }
        renderItem={({ item, index }) => {
          const category = categoriesById.get(item.categoryId);
          const categoryName = expenseCategoryName(category);
          const date = shortDate.format(new Date(item.occurredAt));
          const amount = currency(item.amount, '-', hidden);
          const title = item.note?.trim() || categoryName;
          const detail = title === categoryName ? date : `${categoryName} · ${date}`;
          return (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[group ? null : index + 1, title, detail, amount].filter(Boolean).join(' · ')}
              onPress={() => setSelected(item)}
              style={({ pressed }) => [
                styles.topExpenseRow,
                { backgroundColor: palette.card, borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
              ]}
            >
              {group ? null : <Text style={[styles.topRank, { color: palette.textSecondary }]}>{index + 1}</Text>}
              <ExpenseRankingCategoryIcon category={category} />
              <View style={styles.expenseRankingRowHeader}>
                <View style={styles.expenseRankingName}>
                  <Text style={[styles.expenseRankingTitle, { color: palette.textPrimary }]}>{title}</Text>
                  <Text style={[styles.caption, { color: palette.textSecondary }]}>{detail}</Text>
                </View>
                <Text style={[styles.amount, { color: palette.textPrimary }]}>{amount}</Text>
              </View>
              <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={13} />
            </Pressable>
          );
        }}
        ListFooterComponent={
          rows.length > 0 ? (
            <View style={[styles.expenseListFooter, { backgroundColor: palette.card }]}>
              {overview && summary && restCount > 0 ? (
                <>
                  <View style={[styles.expenseRestHeader, { backgroundColor: palette.base }]}>
                    <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
                      {t('report.expenseRankingRemainingCount', { count: restCount })}
                    </Text>
                  </View>
                  {summary.groups.map((entry) => {
                    const category = categoriesById.get(entry.categoryId);
                    return (
                      <Pressable
                        key={entry.categoryId}
                        accessibilityRole="button"
                        onPress={() => openRanking({ rankingCategory: entry.categoryId })}
                        style={({ pressed }) => [
                          styles.topExpenseRow,
                          { borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
                        ]}
                      >
                        <ExpenseRankingCategoryIcon category={category} />
                        <View style={styles.expenseRankingRowHeader}>
                          <View style={styles.expenseRankingName}>
                            <Text style={[styles.expenseRankingTitle, { color: palette.textPrimary }]}>
                              {expenseCategoryName(category)}
                            </Text>
                            <Text style={[styles.caption, { color: palette.textSecondary }]}>
                              {t('report.countWithUnit', { count: entry.count })}
                            </Text>
                          </View>
                          <Text style={[styles.amount, { color: palette.textPrimary }]}>
                            {currency(entry.amount, '-', hidden)}
                          </Text>
                        </View>
                        <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={13} />
                      </Pressable>
                    );
                  })}
                </>
              ) : null}
              {listing && rankingQ.hasNextPage ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={rankingQ.fetchStatus !== 'idle'}
                  onPress={loadNextPage}
                  style={styles.loadMore}
                >
                  <Text style={{ color: rankingQ.fetchStatus === 'idle' ? palette.accent : palette.textSecondary }}>
                    {rankingQ.fetchStatus === 'paused'
                      ? t('common.connectForMore')
                      : rankingQ.isFetchingNextPage
                        ? t('common.loadingMore')
                        : rankingQ.isFetchNextPageError
                          ? t('common.retry')
                          : t('common.loadMore')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null
        }
      />
      <TransactionPeekSheet
        item={selected}
        type="expense"
        hidden={hidden}
        dateLabel={selected ? fullDate.format(new Date(selected.occurredAt)) : undefined}
        onClose={() => setSelected(null)}
      />
    </>
  );
}

function ExpenseRankingSummary({
  summary: { top, totalCount, totalAmount },
  hidden,
}: {
  summary: { top: ReportAnalytics['topExpenses']; totalCount: number; totalAmount: number };
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const topTotal = top.reduce((sum, item) => sum + item.amount, 0);
  const remainingCount = totalCount - top.length;
  const share = totalAmount > 0 ? Math.min(1, topTotal / totalAmount) : 0;
  const formatter = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });
  const shareLabel = share > 0 && share < 0.001 ? `<${formatter.format(0.001)}` : formatter.format(share);
  return (
    <View style={[styles.expenseRankingSummary, { backgroundColor: palette.card }]}>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
        {t('report.expenseRankingDistribution')}
      </Text>
      <Text style={[styles.heroAmount, { color: hidden ? palette.textSecondary : palette.accent }]}>
        {maskAmount(shareLabel, hidden)}
      </Text>
      <Text style={[styles.caption, { color: palette.textSecondary }]}>
        {t('report.expenseRankingShare', { count: top.length })}
      </Text>
      <View style={[styles.expenseRankingShareTrack, { backgroundColor: palette.base }]}>
        {hidden ? null : (
          <View style={[styles.barFill, { width: `${share * 100}%`, backgroundColor: palette.accent }]} />
        )}
      </View>
      <View style={styles.expenseRankingShareLabels}>
        <View style={styles.expenseRankingShareLabel}>
          <View style={[styles.colorDot, { backgroundColor: palette.accent }]} />
          <Text style={[styles.caption, { color: palette.textPrimary, flexShrink: 1 }]}>
            {t('report.expenseRankingTopCount', { count: top.length })} · {currency(topTotal, '', hidden)}
          </Text>
        </View>
        {remainingCount > 0 ? (
          <View style={styles.expenseRankingShareLabel}>
            <View style={[styles.colorDot, { backgroundColor: palette.textTertiary }]} />
            <Text style={[styles.caption, { color: palette.textPrimary, flexShrink: 1 }]}>
              {t('report.expenseRankingRestCount', { count: remainingCount })} ·{' '}
              {currency(totalAmount - topTotal, '', hidden)}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function ExpenseRankingCategoryIcon({ category }: { category: Category | undefined }) {
  const colors = useCategoryColors();
  const color = colors[categoryColorKey(category?.name ?? '', 'expense', category?.color_key)];
  return (
    <View style={[styles.expenseRankingIcon, { backgroundColor: `${color}20` }]}>
      <Image
        source={`sf:${categorySymbol(category?.icon ?? null, 'expense')}`}
        tintColor={color}
        style={{ width: 18, height: 18 }}
      />
    </View>
  );
}

function expenseCategoryName(category: Category | undefined): string {
  return category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized');
}

type WaterfallItem = { label: string; delta: number; color: string };

function WaterfallChart({ rows, hidden }: { rows: WaterfallItem[]; hidden: boolean }) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const W = 328;
  const H = 214;
  const top = 20;
  const bottom = H - 38;
  const left = 8;
  const width = W - left - 8;
  const cumulative = rows.reduce<number[]>(
    (values, row, index) => [
      ...values,
      index === rows.length - 1 ? (values.at(-1) ?? 0) : (values.at(-1) ?? 0) + row.delta,
    ],
    [0],
  );
  const values = [...cumulative, ...cumulative.slice(1)];
  const min = Math.min(0, ...values);
  const max = Math.max(1, ...values);
  const span = Math.max(1, max - min);
  const yOf = (value: number) => top + ((max - value) / span) * (bottom - top);
  const groupWidth = width / Math.max(1, rows.length);
  const barWidth = Math.min(26, groupWidth * 0.58);
  const finalIndex = rows.length - 1;

  return (
    <>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} accessibilityRole="image">
        <Line x1={left} y1={yOf(0)} x2={W - 8} y2={yOf(0)} stroke={palette.separator} strokeWidth="1" />
        {rows.map((row, index) => {
          const previous = cumulative[index] ?? 0;
          const next = cumulative[index + 1] ?? previous;
          const terminal = index === finalIndex;
          const from = terminal ? 0 : previous;
          const to = terminal ? previous : next;
          const y = yOf(Math.max(from, to));
          const height = Math.max(2, Math.abs(yOf(from) - yOf(to)));
          const x = left + groupWidth * index + (groupWidth - barWidth) / 2;
          return (
            <Rect
              key={row.label}
              x={x}
              y={y}
              width={barWidth}
              height={height}
              rx={4}
              fill={row.color}
              opacity={terminal ? 1 : 0.88}
              stroke={selectedIndex === index ? palette.accent : 'transparent'}
              strokeWidth={selectedIndex === index ? 2 : 0}
              onPress={() => setSelectedIndex(index)}
            />
          );
        })}
      </Svg>
      <View style={styles.waterfallLabels}>
        {rows.map((row) => (
          <Text key={row.label} style={[styles.waterfallLabel, { color: palette.textSecondary }]} numberOfLines={1}>
            {row.label}
          </Text>
        ))}
      </View>
      <View style={styles.waterfallList}>
        {rows.map((row, index) => (
          <Pressable
            key={row.label}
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

function BalanceRateChart({
  series,
  currentPeriod,
}: {
  series: { label: string; income: number; expense: number }[];
  currentPeriod: boolean;
}) {
  const palette = usePalette();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const rates = series.map((item) => ({
    label: item.label,
    rate: item.income > 0 ? (item.income - item.expense) / item.income : null,
  }));
  const values = rates.map((item) => item.rate).filter((value): value is number => value != null);
  const W = 320;
  const H = 136;
  const left = 16;
  const right = W - 8;
  const top = 14;
  const bottom = H - 30;
  const min = Math.min(0, ...values);
  const max = Math.max(0.25, ...values);
  const span = Math.max(0.1, max - min);
  const xOf = (index: number) => left + ((right - left) * index) / Math.max(1, rates.length - 1);
  const yOf = (rate: number) => top + ((max - rate) / span) * (bottom - top);
  const points = rates
    .map((item, index) => (item.rate == null ? null : `${xOf(index)},${yOf(item.rate)}`))
    .filter((point): point is string => point != null)
    .join(' ');
  const selected = selectedIndex == null ? null : rates[selectedIndex];
  const latest = rates.at(-1)?.rate ?? null;

  if (values.length === 0) {
    return (
      <View style={styles.chartEmpty}>
        <SymbolView name="chart.line.uptrend.xyaxis" tintColor={palette.textTertiary} size={34} />
        <Text style={{ color: palette.textSecondary }}>{t('report.savingsRateZero')}</Text>
      </View>
    );
  }

  return (
    <>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} accessibilityRole="image">
        <Line x1={left} y1={yOf(0)} x2={right} y2={yOf(0)} stroke={palette.separator} strokeWidth="1" />
        <Polyline points={points} fill="none" stroke={palette.info} strokeWidth={2.5} strokeLinejoin="round" />
        {rates.map((item, index) =>
          item.rate == null ? null : (
            <Circle
              key={item.label}
              cx={xOf(index)}
              cy={yOf(item.rate)}
              r={selectedIndex === index ? 5 : 3.5}
              fill={selectedIndex === index ? palette.accent : palette.info}
              opacity={currentPeriod && index === rates.length - 1 ? 0.7 : 1}
              onPress={() => setSelectedIndex(index)}
            />
          ),
        )}
      </Svg>
      <View style={styles.chartLabels}>
        {rates.map((item, index) => (
          <Pressable
            key={item.label}
            accessibilityRole="button"
            accessibilityState={{ selected: selectedIndex === index }}
            onPress={() => setSelectedIndex(index)}
            style={styles.chartLabelPressable}
          >
            <Text style={[styles.chartLabel, { color: palette.textSecondary }]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[styles.chartSelection, { color: palette.textSecondary }]}>
        {selected?.rate != null
          ? t('report.selectedRate', { label: selected.label, pct: Math.round(selected.rate * 100) })
          : t('report.chartLatestRate', {
              value: latest == null ? t('report.noValue') : `${Math.round(latest * 100)}%`,
            })}
      </Text>
    </>
  );
}

function BalanceAnalysis({
  analytics,
  categories,
  range,
  dimension,
  currentPeriod,
  hidden,
}: {
  analytics: ReportAnalytics;
  categories: Category[];
  range: AnalyticsRange;
  dimension: Dimension;
  currentPeriod: boolean;
  hidden: boolean;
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
  const top = categoryRows.slice(0, 4);
  const topTotal = top.reduce((sum, row) => sum + row.amount, 0);
  const otherExpense = Math.max(0, totals.normalExpense - topTotal);
  const rows: WaterfallItem[] = [
    { label: t('report.normalIncome'), delta: totals.normalIncome, color: palette.income },
    ...(totals.goalWithdrawals > 0
      ? [{ label: t('report.goalWithdrawals'), delta: totals.goalWithdrawals, color: palette.income }]
      : []),
    ...top.map((row) => ({ label: row.name, delta: -row.amount, color: row.color })),
    ...(otherExpense > 0
      ? [{ label: t('report.otherConsumption'), delta: -otherExpense, color: palette.textTertiary }]
      : []),
    ...(totals.goalDeposits > 0
      ? [{ label: t('report.goalDeposits'), delta: -totals.goalDeposits, color: palette.expense }]
      : []),
    { label: t('report.balance'), delta: totals.balance, color: totals.balance < 0 ? palette.danger : palette.info },
  ];
  const flows = useMemo(() => {
    const daily = reportDayFlows(analytics.days, false);
    return dimension === 'custom'
      ? equalPeriodIncomeExpenseSeries(range, daily)
      : incomeExpenseSeries(dimension, range.start, daily);
  }, [analytics.days, dimension, range]);
  const rate = balanceRate(totals.income, totals.balance);

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.periodBalance')}</Text>
        <Text style={[styles.heroAmount, { color: totals.balance < 0 ? palette.danger : palette.info }]}>
          {currency(totals.balance, signForNet(totals.balance), hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {rate == null ? t('report.noIncome') : t('report.periodRate', { pct: Math.round(rate * 100) })}
        </Text>
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.familyBreakdown')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.balanceRateScopeHint')}</Text>
        <WaterfallChart rows={rows} hidden={hidden} />
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.savingsRateShort')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.balanceRateScopeHint')}</Text>
        <BalanceRateChart series={flows} currentPeriod={currentPeriod} />
      </SectionCard>
    </>
  );
}

/** Two aligned text layers keep amounts legible across the fill boundary without a label background. */
function MemberAmountBar({
  value,
  max,
  metric,
  hidden,
}: {
  value: number;
  max: number;
  metric: 'income' | 'expense';
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  const fitsFill = labelWidth > 0 && (width * value) / max >= labelWidth + 8;
  const color = metric === 'income' ? palette.memberIncome : palette.memberExpense;
  const label = currency(value, metric === 'income' ? '+' : '-', hidden);
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.contributionTrack, { backgroundColor: palette.base }]}
    >
      <Text
        onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}
        style={[
          styles.contributionAmount,
          {
            color: fitsFill ? palette.onInk : color,
            marginRight: fitsFill ? width * (1 - value / max) : 0,
            zIndex: fitsFill ? 1 : 0,
          },
        ]}
      >
        {label}
      </Text>
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.contributionFill, { backgroundColor: color, width: `${(value / max) * 100}%` }]}
      >
        {!fitsFill ? (
          <View style={[styles.contributionOverlay, { width }]}>
            <Text style={[styles.contributionAmount, { color: palette.onInk }]}>{label}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function MemberAnalysis({
  expenseAnalytics,
  incomeAnalytics,
  members,
  categories,
  hidden,
}: {
  expenseAnalytics: ReportAnalytics;
  incomeAnalytics: ReportAnalytics;
  members: { id: string; nickname: string; departed: boolean; avatarUrl: string | null }[];
  categories: Category[];
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const colors = useCategoryColors();
  const membersById = new Map(members.map((member) => [member.id, member]));
  const expenseById = new Map(expenseAnalytics.members.map((member) => [member.userId, member]));
  const incomeById = new Map(incomeAnalytics.members.map((member) => [member.userId, member.incomeAmount]));
  const categoriesById = new Map(categories.map((category) => [category.id, category]));
  const preferenceByMember = new Map<string, { name: string; amount: number; color: string }>();
  for (const item of expenseAnalytics.memberCategories) {
    const category = categoriesById.get(item.categoryId);
    const current = preferenceByMember.get(item.userId);
    if (current && current.amount >= item.amount) continue;
    preferenceByMember.set(item.userId, {
      name: category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized'),
      amount: item.amount,
      color: colors[categoryColorKey(category?.name ?? '', 'expense', category?.color_key)],
    });
  }
  const memberIds = Array.from(
    new Set([...members.map((member) => member.id), ...expenseById.keys(), ...incomeById.keys()]),
  );
  const rows = memberIds
    .map((id) => ({
      id,
      name: memberDisplayName(
        membersById.get(id)?.nickname ?? t('common.member'),
        membersById.get(id)?.departed ?? false,
      ),
      avatarUrl: membersById.get(id)?.avatarUrl ?? null,
      nickname: membersById.get(id)?.nickname ?? t('common.member'),
      count: expenseById.get(id)?.count ?? 0,
      expense: expenseById.get(id)?.expenseAmount ?? 0,
      income: incomeById.get(id) ?? 0,
      preference: preferenceByMember.get(id) ?? null,
    }))
    .sort((a, b) => b.count - a.count || b.expense - a.expense);
  const maxCount = Math.max(1, ...rows.map((row) => row.count));
  const maxAmount = Math.max(1, ...rows.flatMap((row) => [row.income, row.expense]));

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.participation')}</Text>
        <Text style={[styles.heroAmount, { color: palette.accent }]}>
          {hidden ? '****' : t('report.countWithUnit', { count: expenseAnalytics.summary.transactionCount })}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.memberScopeHint')}</Text>
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.participation')}</Text>
        {rows.length === 0 ? (
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        ) : (
          rows.map((row) => (
            <View
              key={row.id}
              style={styles.memberRow}
              accessible
              accessibilityLabel={`${row.name} · ${hidden ? '****' : t('report.countWithUnit', { count: row.count })}`}
            >
              <UserAvatar avatarUrl={row.avatarUrl} nickname={row.nickname} size={32} />
              <View style={[styles.barTrack, { backgroundColor: palette.base }]}>
                <View
                  style={[
                    styles.barFill,
                    { backgroundColor: palette.accent, width: `${Math.max(5, (row.count / maxCount) * 100)}%` },
                  ]}
                />
              </View>
              <Text style={[styles.memberAmount, { color: palette.textPrimary }]}>
                {hidden ? '****' : t('report.countWithUnit', { count: row.count })}
              </Text>
            </View>
          ))
        )}
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.contribution')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.incomeSlashExpense')}</Text>
        {rows.map((row) => (
          <View
            key={row.id}
            style={styles.contributionRow}
            accessible
            accessibilityLabel={`${row.name} · ${t('record.income')} ${currency(row.income, '+', hidden)} · ${t('record.expense')} ${currency(row.expense, '-', hidden)}`}
          >
            <UserAvatar avatarUrl={row.avatarUrl} nickname={row.nickname} size={32} />
            <View style={styles.contributionBars}>
              {(['income', 'expense'] as const).map((metric) => (
                <MemberAmountBar key={metric} value={row[metric]} max={maxAmount} metric={metric} hidden={hidden} />
              ))}
            </View>
          </View>
        ))}
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.expensePref')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.topCategoryShort')}</Text>
        {rows.some((row) => row.preference) ? (
          rows
            .filter((row) => row.preference)
            .map((row) => (
              <View
                key={row.id}
                style={styles.preferenceRow}
                accessible
                accessibilityLabel={`${row.name} · ${row.preference?.name ?? ''} · ${currency(row.preference?.amount ?? 0, '-', hidden)}`}
              >
                <UserAvatar avatarUrl={row.avatarUrl} nickname={row.nickname} size={32} />
                <View style={styles.preferenceCategory}>
                  <View style={[styles.colorDot, { backgroundColor: row.preference?.color ?? palette.textTertiary }]} />
                  <Text style={[styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                    {row.preference?.name}
                  </Text>
                </View>
                <Text style={[styles.memberAmount, { color: row.preference?.color ?? palette.expense }]}>
                  {currency(row.preference?.amount ?? 0, '-', hidden)}
                </Text>
              </View>
            ))
        ) : (
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        )}
      </SectionCard>
    </>
  );
}

function RhythmAnalysis({
  analytics,
  range,
  today,
  dimension,
  hidden,
}: {
  analytics: ReportAnalytics;
  range: AnalyticsRange;
  today: Date;
  dimension: Dimension;
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const stats = useMemo(() => buildExpensePeriodStats(analytics.days, range, today), [analytics.days, range, today]);
  const short = dimension === 'week' || (dimension === 'custom' && stats.days.length <= 7);
  const usesMonthPicker = !short && dimension !== 'month';
  const visibleDays = usesMonthPicker
    ? stats.days.filter((day) => day.date.startsWith(selectedMonth ?? '---'))
    : stats.days;
  const selected = visibleDays.find((day) => day.date === selectedDate) ?? null;
  const peak = Math.max(1, ...stats.days.map((day) => day.amount));
  const heatOffset = (range.start.getDay() + 6) % 7;
  const heatColumns = Math.ceil((heatOffset + stats.days.length) / 7);
  const showRhythm = stats.days.filter((day) => !day.future).length >= 14 && stats.recordedDays >= 2;
  const weekdayTotals = useMemo(() => {
    const values = Array.from({ length: 7 }, () => 0);
    for (const day of stats.days) {
      if (!day.future) {
        const date = parseDateKey(day.date);
        if (date) values[date.getDay()] += day.amount;
      }
    }
    return values;
  }, [stats.days]);
  const labels = [
    t('dates.weekdaySun'),
    t('dates.weekdayMon'),
    t('dates.weekdayTue'),
    t('dates.weekdayWed'),
    t('dates.weekdayThu'),
    t('dates.weekdayFri'),
    t('dates.weekdaySat'),
  ];

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>
          {t('report.expenseDays', { count: stats.recordedDays })}
        </Text>
        <Text style={[styles.heroAmount, { color: palette.expense }]}>
          {stats.recordedDayAverage == null ? '—' : currency(Math.round(stats.recordedDayAverage), '', hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {stats.recordedDayAverage == null
            ? t('report.noExpenseStats')
            : t('report.expenseDayAvg', { amount: currency(Math.round(stats.recordedDayAverage), '', hidden) })}
        </Text>
      </SectionCard>
      {dimension === 'year' ? (
        <SectionCard>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.annualHeat')}</Text>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.annualHeatHint')}</Text>
          <View accessible accessibilityLabel={t('report.annualHeatAccessible', { count: stats.recordedDays })}>
            {Array.from({ length: 7 }, (_, row) => (
              <View key={row} style={styles.heatRow}>
                {Array.from({ length: heatColumns }, (_, column) => {
                  const day = stats.days[column * 7 + row - heatOffset];
                  return (
                    <View
                      key={column}
                      style={[
                        styles.heatCell,
                        {
                          backgroundColor: !day
                            ? 'transparent'
                            : day.future
                              ? palette.textTertiary
                              : day.amount > 0
                                ? palette.expense
                                : palette.base,
                          opacity: !day
                            ? 0
                            : day.future
                              ? 0.25
                              : day.amount > 0 && !hidden
                                ? 0.35 + (0.65 * day.amount) / peak
                                : 1,
                        },
                      ]}
                    />
                  );
                })}
              </View>
            ))}
          </View>
        </SectionCard>
      ) : null}
      {usesMonthPicker ? (
        <SectionCard>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.monthlyExpense')}</Text>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.monthlyExpenseHint')}</Text>
          {stats.months.map((month) => (
            <Pressable
              key={month.month}
              accessibilityRole="button"
              accessibilityState={{ expanded: selectedMonth === month.month }}
              onPress={() => {
                setSelectedMonth((current) => (current === month.month ? null : month.month));
                setSelectedDate(null);
              }}
              style={[styles.monthRow, { borderBottomColor: palette.separator }]}
            >
              <Text style={{ color: palette.textPrimary }}>{month.month}</Text>
              <Text style={[styles.amount, { color: palette.expense }]}>{currency(month.amount, '-', hidden)}</Text>
              <SymbolView
                name={selectedMonth === month.month ? 'chevron.up' : 'chevron.down'}
                tintColor={palette.textTertiary}
                size={14}
              />
            </Pressable>
          ))}
        </SectionCard>
      ) : null}
      {visibleDays.length > 0 ? (
        <SectionCard>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>
            {short || usesMonthPicker ? t('report.dailyExpense') : t('report.expenseCalendar')}
          </Text>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.calendarHint')}</Text>
          <View style={styles.calendarGrid}>
            {visibleDays.map((day) => (
              <Pressable
                key={day.date}
                accessibilityRole="button"
                accessibilityLabel={`${day.date} · ${
                  day.future
                    ? t('report.futureDay')
                    : day.amount > 0
                      ? currency(day.amount, '-', hidden)
                      : t('report.noExpenseDay')
                }`}
                accessibilityState={{ selected: selectedDate === day.date, disabled: day.future }}
                disabled={day.future}
                onPress={() => setSelectedDate(day.date)}
                style={[
                  styles.calendarDay,
                  {
                    backgroundColor: day.future ? palette.base : day.amount > 0 ? palette.expense : palette.base,
                    opacity: day.future ? 0.25 : day.amount > 0 && !hidden ? 0.3 + (0.7 * day.amount) / peak : 1,
                    borderColor: selectedDate === day.date ? palette.accent : 'transparent',
                  },
                ]}
              >
                <Text style={{ color: day.amount > 0 && !hidden ? palette.onAccent : palette.textPrimary }}>
                  {Number(day.date.slice(-2))}
                </Text>
              </Pressable>
            ))}
          </View>
        </SectionCard>
      ) : null}
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.spendingRhythmTitle')}</Text>
        {showRhythm ? (
          <>
            <Text style={[styles.caption, { color: palette.textSecondary }]}>
              {t('report.workdayAverage', {
                count: stats.workday.days,
                amount: stats.workday.average == null ? '—' : currency(Math.round(stats.workday.average), '', hidden),
              })}
            </Text>
            <Text style={[styles.caption, { color: palette.textSecondary }]}>
              {t('report.weekendAverage', {
                count: stats.weekend.days,
                amount: stats.weekend.average == null ? '—' : currency(Math.round(stats.weekend.average), '', hidden),
              })}
            </Text>
            {labels.map((label, index) => (
              <View key={label} style={styles.weekdayRow}>
                <Text style={[styles.flex, { color: palette.textPrimary }]}>{label}</Text>
                <Text style={{ color: palette.textSecondary }}>{currency(weekdayTotals[index], '-', hidden)}</Text>
              </View>
            ))}
          </>
        ) : (
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.rhythmInsufficient')}</Text>
        )}
      </SectionCard>
      <DayAmountSheet day={selected} hidden={hidden} onClose={() => setSelectedDate(null)} />
    </>
  );
}

function InsightsAnalysis() {
  const palette = usePalette();
  const { insights } = useReportInsights();
  if (!insights)
    return (
      <SectionCard>
        <Text style={{ color: palette.textSecondary }}>{t('common.loadFailed')}</Text>
      </SectionCard>
    );

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.insightStatus')}</Text>
        <Text style={[styles.heroAmount, { color: palette.accent }]}>
          {t('report.insightCount', { count: insights.length })}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.insightGenerated')}</Text>
      </SectionCard>
      {insights.map((insight) => (
        <SectionCard key={`${insight.title}-${insight.body}`}>
          <View style={styles.insightHeader}>
            <View
              style={[
                styles.insightIcon,
                {
                  backgroundColor:
                    insight.tone === 'danger'
                      ? palette.danger
                      : insight.tone === 'warn'
                        ? palette.warning
                        : palette.info,
                },
              ]}
            >
              <SymbolView
                name={insight.tone === 'ok' ? 'checkmark.circle.fill' : 'exclamationmark.triangle.fill'}
                tintColor={palette.onAccent}
                size={18}
              />
            </View>
            <View style={styles.flex}>
              <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{insight.title}</Text>
              <Text style={[styles.caption, { color: palette.textSecondary }]}>{insight.body}</Text>
              <Text style={[styles.caption, { color: palette.textPrimary }]}>{insight.action}</Text>
            </View>
          </View>
        </SectionCard>
      ))}
    </>
  );
}

function CategoryDetail({
  analytics,
  input,
  range,
  dimension,
  categories,
  layout,
  categoryId,
  type,
  hidden,
  familyId,
  timeZone,
  members,
}: {
  analytics: ReportAnalytics;
  input: ReportAnalyticsInput;
  range: AnalyticsRange;
  dimension: Dimension;
  categories: Category[];
  layout: CategoryLayout[];
  categoryId?: string;
  type: 'expense' | 'income';
  hidden: boolean;
  familyId: string;
  timeZone: string;
  members: FamilyMember[];
}) {
  const currency = useReportCurrency();
  const router = useRouter();
  const palette = usePalette();
  const categoryColors = useCategoryColors();
  const rawParams = useLocalSearchParams<'/report/[view]', RouteParams>();
  const hierarchy = useMemo(() => buildCategoryHierarchy(categories, layout), [categories, layout]);
  const category = categoryId ? hierarchy.byId.get(categoryId) : null;
  const directOnly = firstParam(rawParams, 'direct') === '1';
  const pushCategory = (nextCategoryId: string, direct = false) => {
    const { direct: _direct, ...paramsWithoutDirect } = rawParams;
    router.push({
      pathname: '/report/[view]',
      params: {
        ...paramsWithoutDirect,
        view: 'category-detail',
        categoryId: nextCategoryId,
        ...(direct ? { direct: '1' } : {}),
      },
    });
  };
  const descendants = categoryId ? (directOnly ? [categoryId] : categoryDescendantIds(categoryId, hierarchy)) : [];
  const allowedIds = input.categoryIds.length
    ? descendants.filter((id) => input.categoryIds.includes(id))
    : descendants;
  const detailQ = useCategoryDetail(
    categoryId && allowedIds.length
      ? {
          start: input.start,
          end: input.end,
          historyStart: input.historyStart,
          categoryIds: allowedIds,
          memberIds: input.memberIds,
          type,
          familyId,
        }
      : null,
  );
  const rootRows = useMemo(
    () =>
      (type === 'income'
        ? analytics.incomeCategories.map((item) => ({ id: item.categoryId, amount: item.amount }))
        : analytics.expenseCategories.map((item) => ({ id: item.categoryId, amount: item.currentAmount }))
      )
        .filter((item) => item.amount > 0)
        .sort((a, b) => b.amount - a.amount),
    [analytics, type],
  );
  const children = categoryId
    ? type === 'income'
      ? analytics.incomeCategoryChildren
          .filter((item) => item.parentId === categoryId && item.amount > 0)
          .map((item) => ({ id: item.categoryId, amount: item.amount }))
      : analytics.expenseCategoryChildren
          .filter((item) => item.parentId === categoryId && item.currentAmount > 0)
          .map((item) => ({ id: item.categoryId, amount: item.currentAmount }))
    : [];
  const firstPage = detailQ.data?.pages[0];
  const rows = detailQ.data?.pages.flatMap((page) => page.rows) ?? [];
  const visibleChildren = directOnly ? [] : children;
  const directAmount = directOnly
    ? 0
    : Math.max(0, (firstPage?.amount ?? 0) - visibleChildren.reduce((sum, item) => sum + item.amount, 0));
  const trend = useMemo(() => {
    const flows = (firstPage?.days ?? []).flatMap((item) => {
      const occurred_at = reportCalendarDayTimestamp(item.date);
      return occurred_at ? [{ occurred_at, type, amount: item.amount }] : [];
    });
    return dimension === 'custom'
      ? equalPeriodIncomeExpenseSeries(range, flows)
      : incomeExpenseSeries(dimension, range.start, flows);
  }, [firstPage?.days, dimension, range, type]);
  const [selectedTransaction, setSelectedTransaction] = useState<(typeof rows)[number] | null>(null);
  const transactionQ = useTransaction(type === 'expense' ? selectedTransaction?.id : null);
  const transaction = transactionQ.data && !transactionQ.data.is_deleted ? transactionQ.data : null;
  const dateFormatter = new Intl.DateTimeFormat(i18n.language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  });

  if (!categoryId) {
    return (
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.categoryRanking')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.catShareHint')}</Text>
        {rootRows.length === 0 ? (
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        ) : (
          rootRows.map((row) => {
            const current = hierarchy.byId.get(row.id);
            return (
              <Pressable
                key={row.id}
                accessibilityRole="button"
                onPress={() => pushCategory(row.id)}
                style={[styles.categoryRow, { borderBottomColor: palette.separator }]}
              >
                <Text style={[styles.categoryName, styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                  {current ? displayCategoryName(current.name, current.is_system) : t('common.uncategorized')}
                </Text>
                <Text style={[styles.amount, { color: type === 'income' ? palette.income : palette.expense }]}>
                  {currency(row.amount, type === 'income' ? '+' : '-', hidden)}
                </Text>
                <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={14} />
              </Pressable>
            );
          })
        )}
      </SectionCard>
    );
  }

  if (!category || allowedIds.length === 0) {
    return (
      <SectionCard>
        <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
      </SectionCard>
    );
  }

  if (detailQ.isLoading && !firstPage) return <PageState loading error={false} onRetry={() => undefined} />;
  if ((detailQ.isError || detailQ.fetchStatus === 'paused') && !firstPage)
    return <PageState loading={false} error onRetry={() => void detailQ.refetch()} />;

  const name = directOnly ? t('category.unspecified') : displayCategoryName(category.name, category.is_system);
  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{name}</Text>
        <Text style={[styles.heroAmount, { color: type === 'income' ? palette.income : palette.expense }]}>
          {currency(firstPage?.amount ?? 0, type === 'income' ? '+' : '-', hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {t('report.allCount', { count: firstPage?.count ?? 0 })}
        </Text>
      </SectionCard>
      {type === 'income' && (visibleChildren.length > 0 || directAmount > 0) ? (
        <SectionCard>
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('category.subcategories')}</Text>
          {directAmount > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => pushCategory(categoryId, true)}
              style={[styles.categoryRow, { borderBottomColor: palette.separator }]}
            >
              <Text style={[styles.categoryName, styles.flex, { color: palette.textPrimary }]}>
                {t('category.unspecified')}
              </Text>
              <Text style={[styles.amount, { color: type === 'income' ? palette.income : palette.expense }]}>
                {currency(directAmount, type === 'income' ? '+' : '-', hidden)}
              </Text>
              <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={14} />
            </Pressable>
          ) : null}
          {visibleChildren.map((child) => {
            const childCategory = hierarchy.byId.get(child.id);
            return (
              <Pressable
                key={child.id}
                accessibilityRole="button"
                onPress={() => pushCategory(child.id)}
                style={[styles.categoryRow, { borderBottomColor: palette.separator }]}
              >
                <Text style={[styles.categoryName, styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                  {childCategory
                    ? displayCategoryName(childCategory.name, childCategory.is_system)
                    : t('common.uncategorized')}
                </Text>
                <Text style={[styles.amount, { color: type === 'income' ? palette.income : palette.expense }]}>
                  {currency(child.amount, type === 'income' ? '+' : '-', hidden)}
                </Text>
                <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={14} />
              </Pressable>
            );
          })}
        </SectionCard>
      ) : null}
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.catTrend', { name })}</Text>
        <TrendChart
          series={trend}
          metric={type}
          hidden={hidden}
          currentPeriod={false}
          average={reportTrendAverage(trend.map((item) => item[type])).average}
        />
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.detailTxns')}</Text>
        {rows.length === 0 ? (
          <Text style={{ color: palette.textSecondary }}>
            {t(type === 'income' ? 'report.emptyCatIncome' : 'report.emptyCatExpense')}
          </Text>
        ) : (
          rows.map((row) => {
            const rowCategory = row.categoryId ? hierarchy.byId.get(row.categoryId) : null;
            const categoryName = rowCategory
              ? row.categoryId === categoryId && (hierarchy.childrenByParent.get(categoryId)?.length ?? 0) > 0
                ? t('category.unspecified')
                : displayCategoryName(rowCategory.name, rowCategory.is_system)
              : t('common.uncategorized');
            const member = members.find((item) => item.id === row.recorderId);
            const memberName = member?.nickname
              ? memberDisplayName(member.nickname, member.departed)
              : t('common.member');
            const categoryColor =
              categoryColors[categoryColorKey(rowCategory?.name ?? '', type, rowCategory?.color_key)];
            const dateLabel = dateFormatter.format(new Date(row.occurredAt));
            const amountLabel = currency(row.amount, type === 'income' ? '+' : '-', hidden);
            return (
              <View key={row.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={[
                    categoryName,
                    `${t('record.recorder')}: ${memberName}`,
                    dateLabel,
                    row.note?.trim(),
                    amountLabel,
                  ]
                    .filter(Boolean)
                    .join('，')}
                  onPress={() => setSelectedTransaction(row)}
                  style={[styles.transactionRow, { borderBottomColor: palette.separator }]}
                >
                  <View style={[styles.transactionCategoryIcon, { backgroundColor: categoryColor }]}>
                    <Image
                      source={`sf:${categorySymbol(rowCategory?.icon ?? null, type)}`}
                      tintColor="#FFFFFF"
                      style={{ width: 20, height: 20 }}
                    />
                  </View>
                  <View style={styles.flex}>
                    <Text style={{ color: palette.textPrimary }} numberOfLines={1}>
                      {categoryName}
                    </Text>
                    <View style={styles.transactionMeta}>
                      <UserAvatar avatarUrl={member?.avatar_url} nickname={member?.nickname || memberName} size={20} />
                      <Text style={[styles.caption, { color: palette.textSecondary, flexShrink: 1 }]}>{dateLabel}</Text>
                    </View>
                    {row.note?.trim() ? (
                      <Text style={[styles.caption, { color: palette.textSecondary }]}>{row.note}</Text>
                    ) : null}
                  </View>
                  <Text style={{ color: type === 'income' ? palette.income : palette.expense }}>{amountLabel}</Text>
                </Pressable>
                {type === 'expense' && selectedTransaction?.id === row.id && !transaction ? (
                  <View accessibilityLiveRegion="polite">
                    {transactionQ.isError || transactionQ.fetchStatus === 'paused' ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void transactionQ.refetch()}
                        style={styles.loadMore}
                      >
                        <Text style={{ color: palette.accent }}>
                          {t('common.loadFailed')} · {t('common.retry')}
                        </Text>
                      </Pressable>
                    ) : transactionQ.isSuccess ? (
                      <Text style={[styles.caption, { color: palette.textSecondary }]}>
                        {t('summary.entryUnavailable')}
                      </Text>
                    ) : (
                      <ActivityIndicator accessibilityLabel={t('common.loading')} color={palette.accent} />
                    )}
                  </View>
                ) : null}
              </View>
            );
          })
        )}
        {detailQ.hasNextPage ? (
          <Pressable
            accessibilityRole="button"
            disabled={detailQ.isFetchingNextPage}
            onPress={() => void detailQ.fetchNextPage()}
            style={styles.loadMore}
          >
            <Text style={{ color: palette.accent }}>
              {t(
                detailQ.isFetchingNextPage
                  ? 'common.loadingMore'
                  : detailQ.isFetchNextPageError
                    ? 'common.retry'
                    : 'common.loadMore',
              )}
            </Text>
          </Pressable>
        ) : null}
      </SectionCard>
      {type === 'expense' ? (
        <TransactionDetailSheet
          visible={!!selectedTransaction && !!transaction}
          transaction={transaction}
          hidden={hidden}
          onClose={() => setSelectedTransaction(null)}
        />
      ) : (
        <TransactionPeekSheet
          item={selectedTransaction}
          type={type}
          hidden={hidden}
          onClose={() => setSelectedTransaction(null)}
        />
      )}
    </>
  );
}

function DayAmountSheet({
  day,
  hidden,
  onClose,
}: {
  day: { date: string; amount: number; future: boolean } | null;
  hidden: boolean;
  onClose: () => void;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  return (
    <Modal visible={!!day} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable style={styles.modalScrim} onPress={onClose} />
        <View style={[styles.peekSheet, { backgroundColor: palette.sheet }]}>
          <View style={[styles.grabber, { backgroundColor: palette.separator }]} />
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{day?.date}</Text>
          <Text style={[styles.heroAmount, { color: palette.expense }]}>
            {day?.future ? t('report.futureDay') : currency(day?.amount ?? 0, '-', hidden)}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

function TransactionPeekSheet({
  item,
  type,
  hidden,
  dateLabel,
  onClose,
}: {
  item: { id: string; note: string | null; amount: number; occurredAt: string } | null;
  type: 'income' | 'expense';
  hidden: boolean;
  dateLabel?: string;
  onClose: () => void;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  return (
    <Modal visible={!!item} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable style={styles.modalScrim} onPress={onClose} />
        <View style={[styles.peekSheet, { backgroundColor: palette.sheet }]}>
          <View style={[styles.grabber, { backgroundColor: palette.separator }]} />
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{item?.note || t('report.noNote')}</Text>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>
            {dateLabel ?? item?.occurredAt.slice(0, 10)}
          </Text>
          <Text style={[styles.heroAmount, { color: type === 'income' ? palette.income : palette.expense }]}>
            {currency(item?.amount ?? 0, type === 'income' ? '+' : '-', hidden)}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

export function ReportAnalysisScreen({ view }: { view: ReportAnalysisView }) {
  return view === 'top-expenses' ? <TopExpensesAnalysis /> : <ReportTopicAnalysisScreen view={view} />;
}

function ReportTopicAnalysisScreen({ view }: { view: Exclude<ReportAnalysisView, 'top-expenses'> }) {
  useLocalePreference();
  const insets = useSafeAreaInsets();
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const rawParams = useLocalSearchParams<'/report/[view]', RouteParams>();
  const palette = usePalette();
  const router = useRouter();
  const familyQ = useMyFamily();
  const categoriesQ = useAllCategories();
  const layoutQ = useCategoryLayout();
  const membersQ = useFamilyMembers();
  const prefsQ = useAccountingPrefs();
  const input = useMemo(() => routeInput(rawParams), [rawParams]);
  const comparison = useMemo(() => comparisonRanges(rawParams), [rawParams]);
  const scope = scopeFromParam(firstParam(rawParams, 'scope'));
  const dimension = dimensionFromParam(firstParam(rawParams, 'dimension'));
  const selectedType = firstParam(rawParams, 'type') === 'income' ? 'income' : 'expense';
  const range = useMemo<AnalyticsRange | null>(() => {
    const start = parseDateKey(input?.start);
    const routeEnd = parseDateKey(firstParam(rawParams, 'rangeEnd'));
    const queriedEnd = parseDateKey(input?.end);
    if (!start || !queriedEnd) return null;
    const end = routeEnd && routeEnd > start ? routeEnd : queriedEnd;
    return end > start ? { start, end } : { start, end: addDays(start, 1) };
  }, [input?.start, input?.end, rawParams]);
  const analyticsQ = useReportAnalytics(input ?? EMPTY_INPUT, !!input);
  const incomeInput = useMemo<ReportAnalyticsInput>(() => {
    const categories = idParams(rawParams, 'incomeCategories');
    return input ? { ...input, categoryIds: categories } : EMPTY_INPUT;
  }, [input, rawParams]);
  const incomeQ = useReportAnalytics(incomeInput, view === 'member' && !!input);
  const categoryChangeCurrentInput: ReportAnalyticsInput | null =
    input && comparison
      ? {
          ...input,
          start: dateKey(comparison.current.start),
          end: dateKey(comparison.current.end),
          previousStart: dateKey(comparison.previous.start),
          historyStart: dateKey(comparison.current.start),
        }
      : null;
  const categoryChangePreviousInput: ReportAnalyticsInput | null =
    input && comparison
      ? {
          ...input,
          start: dateKey(comparison.previous.start),
          end: dateKey(comparison.previous.end),
          previousStart: dateKey(addDays(comparison.previous.start, -1)),
          historyStart: dateKey(comparison.previous.start),
        }
      : null;
  const categoryChangeCurrentQ = useReportAnalytics(
    categoryChangeCurrentInput ?? EMPTY_INPUT,
    view === 'category-change' && !!categoryChangeCurrentInput,
  );
  const categoryChangePreviousQ = useReportAnalytics(
    categoryChangePreviousInput ?? EMPTY_INPUT,
    view === 'category-change' && !!categoryChangePreviousInput,
  );
  const today = useMemo(() => {
    const date = calendarDateInTimeZone(familyQ.data?.timezone, new Date());
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  }, [familyQ.data?.timezone]);
  const categories = categoriesQ.data ?? [];
  const layout = layoutQ.data ?? [];
  const hidden = prefsQ.data?.amount_privacy ?? true;
  const currentPeriod = firstParam(rawParams, 'current') === '1';
  const period = firstParam(rawParams, 'period') ?? '';
  const needsCategories =
    view === 'category' ||
    view === 'balance' ||
    view === 'member' ||
    view === 'insights' ||
    view === 'category-detail' ||
    view === 'category-change';
  const needsMembers = view === 'member' || view === 'category-detail';
  const needsCategoryChangeData = view === 'category-change';
  const dependencyFailed =
    (needsCategories && (categoriesQ.isError || categoriesQ.fetchStatus === 'paused')) ||
    (needsMembers && (membersQ.isError || membersQ.fetchStatus === 'paused')) ||
    (view === 'category-detail' &&
      (layoutQ.isError || layoutQ.fetchStatus === 'paused' || familyQ.isError || familyQ.fetchStatus === 'paused'));
  const ready =
    !!input &&
    !!range &&
    !!analyticsQ.data &&
    (!needsCategories || !!categoriesQ.data) &&
    (!needsMembers || !!membersQ.data) &&
    (view !== 'category-detail' || (!!layoutQ.data && !!familyQ.data)) &&
    (!needsCategoryChangeData || (!!categoryChangeCurrentQ.data && !!categoryChangePreviousQ.data)) &&
    (view !== 'comparison' || !!comparison);
  const error =
    !input ||
    !range ||
    (analyticsQ.isError && !analyticsQ.data) ||
    (analyticsQ.fetchStatus === 'paused' && !analyticsQ.data) ||
    dependencyFailed ||
    ((view === 'comparison' || view === 'category-change') && !comparison) ||
    (needsCategoryChangeData &&
      ((categoryChangeCurrentQ.isError && !categoryChangeCurrentQ.data) ||
        (categoryChangePreviousQ.isError && !categoryChangePreviousQ.data) ||
        (categoryChangeCurrentQ.fetchStatus === 'paused' && !categoryChangeCurrentQ.data) ||
        (categoryChangePreviousQ.fetchStatus === 'paused' && !categoryChangePreviousQ.data)));
  const categoryId = firstParam(rawParams, 'categoryId');
  const chartPage = view === 'comparison' || view === 'trend';

  const openCategoryDetail = (id?: string) => {
    router.push({
      pathname: '/report/[view]',
      params: {
        ...rawParams,
        view: 'category-detail',
        type: scope === 'income' ? 'income' : 'expense',
        ...(id ? { categoryId: id } : {}),
      },
    });
  };

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      onContentSizeChange={(_width, height) => setContentHeight(height)}
      scrollEnabled={contentHeight > viewportHeight + 1}
      showsVerticalScrollIndicator={false}
      bounces={false}
      style={{ flex: 1, backgroundColor: chartPage ? palette.card : palette.base }}
      contentContainerStyle={[
        styles.content,
        chartPage && styles.chartContent,
        { backgroundColor: chartPage ? palette.card : palette.base, paddingBottom: insets.bottom + Space[3] },
      ]}
    >
      {!ready ? (
        <PageState
          loading={
            analyticsQ.isLoading ||
            categoriesQ.isLoading ||
            (needsMembers && membersQ.isLoading) ||
            (view === 'category-detail' && (layoutQ.isLoading || familyQ.isLoading)) ||
            (needsCategoryChangeData && (categoryChangeCurrentQ.isLoading || categoryChangePreviousQ.isLoading))
          }
          error={error}
          onRetry={() => {
            void analyticsQ.refetch();
            if (needsCategories && !categoriesQ.data) void categoriesQ.refetch();
            if (needsMembers && !membersQ.data) void membersQ.refetch();
            if (view === 'category-detail') {
              if (!layoutQ.data) void layoutQ.refetch();
              if (!familyQ.data) void familyQ.refetch();
            }
            if (needsCategoryChangeData) {
              void categoryChangeCurrentQ.refetch();
              void categoryChangePreviousQ.refetch();
            }
          }}
        />
      ) : null}
      {ready && analyticsQ.data && range ? (
        <>
          {analyticsQ.isError ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void analyticsQ.refetch()}
              style={[styles.inlineNotice, { backgroundColor: palette.card }]}
            >
              <Text style={{ color: palette.textSecondary }}>{t('report.refreshFailedCached')}</Text>
              <Text style={{ color: palette.accent }}>{t('common.retry')}</Text>
            </Pressable>
          ) : null}
          {view === 'trend' ? (
            <TrendAnalysis
              analytics={analyticsQ.data}
              range={range}
              dimension={dimension}
              scope={scope}
              currentPeriod={currentPeriod}
              hidden={hidden}
            />
          ) : null}
          {view === 'comparison' && comparison ? (
            <ComparisonAnalysis
              analytics={analyticsQ.data}
              ranges={comparison}
              scope={scope}
              period={period}
              hidden={hidden}
            />
          ) : null}
          {view === 'category' ? (
            <CategoryAnalysis
              analytics={analyticsQ.data}
              categories={categories}
              scope={scope === 'income' ? 'income' : 'expense'}
              hidden={hidden}
              onOpenDetail={openCategoryDetail}
            />
          ) : null}
          {view === 'category-change' && comparison && categoryChangeCurrentQ.data && categoryChangePreviousQ.data ? (
            <CategoryChangeAnalysis
              current={categoryChangeCurrentQ.data}
              previous={categoryChangePreviousQ.data}
              ranges={comparison}
              today={today}
              categories={categories}
              hidden={hidden}
              onOpenDetail={openCategoryDetail}
            />
          ) : null}
          {view === 'balance' ? (
            <BalanceAnalysis
              analytics={analyticsQ.data}
              categories={categories}
              range={range}
              dimension={dimension}
              currentPeriod={currentPeriod}
              hidden={hidden}
            />
          ) : null}
          {view === 'member' && incomeQ.data ? (
            <MemberAnalysis
              expenseAnalytics={analyticsQ.data}
              incomeAnalytics={incomeQ.data}
              members={(membersQ.data ?? []).map((member) => ({
                id: member.id,
                nickname: member.nickname,
                departed: member.departed,
                avatarUrl: member.avatar_url,
              }))}
              categories={categories}
              hidden={hidden}
            />
          ) : null}
          {view === 'member' && !incomeQ.data ? (
            <PageState loading={incomeQ.isLoading} error={incomeQ.isError} onRetry={() => void incomeQ.refetch()} />
          ) : null}
          {view === 'rhythm' ? (
            <RhythmAnalysis
              analytics={analyticsQ.data}
              range={range}
              today={today}
              dimension={dimension}
              hidden={hidden}
            />
          ) : null}
          {view === 'insights' ? <InsightsAnalysis /> : null}
          {view === 'category-detail' && input && familyQ.data && membersQ.data ? (
            <CategoryDetail
              analytics={analyticsQ.data}
              input={input}
              range={range}
              dimension={dimension}
              categories={categories}
              layout={layout}
              categoryId={categoryId}
              type={selectedType}
              hidden={hidden}
              familyId={familyQ.data.id}
              timeZone={familyQ.data.timezone}
              members={membersQ.data}
            />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chartContent: { paddingHorizontal: Space[5], paddingTop: Space[4] },
  content: { padding: Space[4], paddingBottom: Space[8], gap: Space[3] },
  flex: { flex: 1 },
  card: { borderRadius: Radius.lg, padding: Space[4], gap: Space[2] },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  eyebrow: { fontSize: 13, lineHeight: 18 },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  state: { minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: Space[3] },
  stateTitle: { fontSize: 16, fontWeight: '600' },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space[3] },
  chartEmpty: { minHeight: 150, justifyContent: 'center', alignItems: 'center', gap: Space[2] },
  chartLabels: { flexDirection: 'row', paddingHorizontal: Space[1] },
  chartLabelPressable: { flex: 1, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chartLabel: { fontSize: 11, textAlign: 'center' },
  chartSelection: { minHeight: 22, textAlign: 'center', fontSize: 13, lineHeight: 20 },
  categorySummaryHeader: { gap: Space[2] },
  expenseMixHeading: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  expenseMixRankingHeader: { flexWrap: 'wrap', rowGap: 0 },
  expenseMixDonutValue: { maxWidth: 100, fontSize: 27, fontWeight: '700', fontVariant: ['tabular-nums'] },
  expenseMixFocus: {
    flex: 1,
    minWidth: 120,
    borderStartWidth: StyleSheet.hairlineWidth,
    paddingStart: Space[4],
    gap: Space[2],
  },
  expenseMixFocusName: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  expenseMixFocusAmount: { fontSize: 22, fontWeight: '700', fontVariant: ['tabular-nums'] },
  expenseMixConcentration: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: Space[1], paddingTop: Space[2] },
  donutRow: {
    flexWrap: 'wrap',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[4],
    paddingTop: Space[2],
  },
  donutSummary: { flex: 1, minWidth: 90, gap: Space[1] },
  donutSummaryValue: { fontSize: 28, lineHeight: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  textAction: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 2 },
  categoryRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colorDot: { width: 9, height: 9, borderRadius: Radius.full },
  categoryName: { flex: 1, fontSize: 16, lineHeight: 22 },
  categoryPercent: { fontSize: 13, fontVariant: ['tabular-nums'] },
  changeColumns: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: Space[4],
    paddingTop: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  changePeriodLabels: { flexDirection: 'row', gap: Space[4] },
  changeColumn: { flex: 1, minWidth: 0, alignItems: 'center', gap: Space[1] },
  changeColumnBar: { width: '66%', maxWidth: 120, borderTopLeftRadius: Radius.sm, borderTopRightRadius: Radius.sm },
  changePeriodText: { textAlign: 'center' },
  changeRow: { gap: Space[1], paddingVertical: Space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  changeRowHeader: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  changeCategoryName: { fontSize: 16, fontWeight: '600' },
  categoryChangeText: { flexShrink: 1, maxWidth: '55%', alignItems: 'flex-end' },
  changeAmountText: { textAlign: 'right', fontVariant: ['tabular-nums'] },
  changeBars: { gap: 4 },
  changeBarRow: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  changeBarLabel: { flexBasis: '24%' },
  changeBarTrack: { flex: 1 },
  changeBarAmount: { flexBasis: '34%', textAlign: 'right', fontVariant: ['tabular-nums'] },
  changeTrack: { height: 7, borderRadius: Radius.full, overflow: 'hidden' },
  changeFill: { height: '100%', borderRadius: Radius.full },
  expenseList: { padding: Space[4] },
  expenseRankingSummary: { padding: Space[4], gap: Space[2], borderRadius: Radius.lg },
  expenseRankingShareTrack: { height: 14, borderRadius: Radius.full, overflow: 'hidden', marginTop: Space[2] },
  expenseRankingShareLabels: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: Space[2] },
  expenseRankingShareLabel: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: Space[1] },
  expenseListHeader: {
    marginTop: Space[3],
    minHeight: 54,
    paddingHorizontal: Space[4],
    paddingVertical: Space[1],
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: Space[2],
  },
  expenseListFooter: {
    paddingBottom: Space[2],
    borderBottomLeftRadius: Radius.lg,
    borderBottomRightRadius: Radius.lg,
  },
  expenseRestHeader: {
    marginHorizontal: Space[3],
    marginVertical: Space[2],
    padding: Space[2],
    borderRadius: Radius.sm,
  },
  expenseRankingRowHeader: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space[2] },
  expenseRankingName: { minWidth: 84, flexBasis: 84, flexGrow: 1 },
  expenseRankingTitle: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  expenseRankingIcon: {
    width: 30,
    height: 30,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topExpenseRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    paddingHorizontal: Space[4],
    paddingVertical: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRank: { minWidth: 20, textAlign: 'center', fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  waterfallLabels: { flexDirection: 'row', gap: 1 },
  waterfallLabel: { flex: 1, fontSize: 10, textAlign: 'center' },
  waterfallList: { gap: Space[1], marginTop: Space[2] },
  waterfallRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    minHeight: 44,
    paddingHorizontal: Space[2],
    borderRadius: Radius.sm,
  },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 48 },
  memberAmount: { minWidth: 78, textAlign: 'right', fontSize: 12, fontVariant: ['tabular-nums'] },
  barTrack: { flex: 1, height: 8, borderRadius: Radius.full, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: Radius.full },
  contributionRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 56 },
  contributionBars: { flex: 1, minWidth: 0, gap: Space[2] },
  contributionTrack: {
    minHeight: 24,
    borderRadius: Radius.sm,
    overflow: 'hidden',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  contributionFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: Radius.sm, overflow: 'hidden' },
  contributionOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  contributionAmount: {
    fontSize: 12,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 4,
    fontWeight: '500',
    maxWidth: '100%',
    textAlign: 'right',
  },
  preferenceRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 44 },
  preferenceCategory: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 3 },
  calendarDay: {
    width: '13.8%',
    aspectRatio: 1,
    borderRadius: Radius.sm,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heatRow: { flexDirection: 'row', gap: 1, marginBottom: 1 },
  heatCell: { flex: 1, aspectRatio: 1, borderRadius: 1 },
  monthRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  weekdayRow: { flexDirection: 'row', alignItems: 'center', minHeight: 34 },
  insightHeader: { flexDirection: 'row', gap: Space[3], alignItems: 'flex-start' },
  insightIcon: { width: 38, height: 38, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  transactionRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Space[2],
  },
  transactionCategoryIcon: { width: 40, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  transactionMeta: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  loadMore: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  inlineNotice: {
    minHeight: 44,
    borderRadius: Radius.md,
    paddingHorizontal: Space[3],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  modalScrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(0,0,0,0.35)' },
  peekSheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    padding: Space[4],
    paddingBottom: Space[6],
    alignItems: 'center',
    gap: Space[2],
  },
  grabber: { width: 36, height: 5, borderRadius: Radius.full, marginBottom: Space[1] },
});
