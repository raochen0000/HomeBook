import { SymbolView } from 'expo-symbols';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Polyline, Rect } from 'react-native-svg';

import {
  useAccountingPrefs,
  useAllCategories,
  useCategoryDetail,
  useCategoryLayout,
  useFamilyMembers,
  useMyFamily,
  useReportAnalytics,
  type Category,
  type CategoryLayout,
  type ReportAnalytics,
  type ReportAnalyticsInput,
} from '@/api';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { Donut } from '@/features/report/donut';
import { useReportInsights } from '@/features/report/insights-context';
import { buildExpensePeriodStats } from '@/features/report/more-stats';
import { displayCategoryName, t, useLocalePreference } from '@/i18n';
import { categoryColorKey } from '@/lib/category-style';
import { buildCategoryHierarchy, categoryDescendantIds } from '@/lib/category-hierarchy';
import { calendarDateInTimeZone, formatAmount, maskAmount, signForNet } from '@/lib/format';
import { memberDisplayName } from '@/lib/member-name';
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

function currency(value: number, sign: '+' | '-' | '' = '', hidden = false): string {
  return maskAmount(formatAmount(value, sign), hidden);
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

function DetailIntro({ period, scope }: { period: string; scope: AnalysisScope }) {
  const palette = usePalette();
  const label =
    scope === 'income' ? t('record.income') : scope === 'balance' ? t('report.balance') : t('record.expense');
  return (
    <View style={styles.intro}>
      <Text style={[styles.introKicker, { color: palette.textSecondary }]}>{period}</Text>
      <Text style={[styles.introText, { color: palette.textPrimary }]}>{label}</Text>
    </View>
  );
}

function DetailBarChart({
  series,
  metric,
  hidden,
  currentPeriod,
}: {
  series: { label: string; income: number; expense: number }[];
  metric: 'income' | 'expense';
  hidden: boolean;
  currentPeriod: boolean;
}) {
  const palette = usePalette();
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const values = series.map((item) => item[metric]);
  const max = Math.max(1, ...values);
  const selected = selectedIndex == null ? null : series[selectedIndex];
  const W = 320;
  const H = 174;
  const left = 10;
  const bottom = H - 32;
  const groupWidth = (W - left - 8) / Math.max(1, series.length);
  const barWidth = Math.min(28, groupWidth * 0.54);
  const color = metric === 'income' ? palette.income : palette.expense;
  const hasData = values.some((value) => value > 0);

  if (!hasData) {
    return (
      <View style={styles.chartEmpty}>
        <SymbolView name="chart.bar.xaxis" tintColor={palette.textTertiary} size={34} />
        <Text style={{ color: palette.textSecondary }}>{t('report.noTrendRecords')}</Text>
      </View>
    );
  }

  return (
    <>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} accessibilityRole="image">
        <Line x1={left} y1={bottom} x2={W - 8} y2={bottom} stroke={palette.separator} strokeWidth="1" />
        {series.map((item, index) => {
          const value = item[metric];
          const height = value > 0 ? Math.max(3, ((bottom - 14) * value) / max) : 0;
          const x = left + groupWidth * index + (groupWidth - barWidth) / 2;
          const selectedBar = selectedIndex === index;
          return (
            <Rect
              key={item.label}
              x={x}
              y={bottom - height}
              width={barWidth}
              height={height || 2}
              rx={5}
              fill={selectedBar ? palette.accent : color}
              opacity={currentPeriod && index === series.length - 1 ? 0.7 : 1}
              onPress={() => setSelectedIndex(index)}
            />
          );
        })}
      </Svg>
      <View style={styles.chartLabels}>
        {series.map((item) => (
          <Pressable
            key={item.label}
            accessibilityRole="button"
            accessibilityState={{ selected: selectedIndex === series.indexOf(item) }}
            onPress={() => setSelectedIndex(series.indexOf(item))}
            style={styles.chartLabelPressable}
          >
            <Text style={[styles.chartLabel, { color: palette.textSecondary }]}>{item.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[styles.chartSelection, { color: palette.textSecondary }]}>
        {selected
          ? `${selected.label} · ${currency(selected[metric], metric === 'income' ? '+' : '-', hidden)}`
          : t('report.tapBarExact')}
      </Text>
    </>
  );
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
  const palette = usePalette();
  const series = useMemo(() => {
    const flows = reportDayFlows(analytics.days, true);
    return dimension === 'custom'
      ? equalPeriodIncomeExpenseSeries(range, flows)
      : incomeExpenseSeries(dimension, range.start, flows);
  }, [analytics.days, dimension, range]);
  const metric = scope === 'income' ? 'income' : 'expense';
  const total = series.reduce((sum, item) => sum + item[metric], 0);
  const { average, count } = reportTrendAverage(
    series.map((item) => item[metric]),
    currentPeriod,
  );

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>
          {scope === 'income' ? t('report.incomeTrend') : t('report.expenseTrend')}
        </Text>
        <Text style={[styles.heroAmount, { color: metric === 'income' ? palette.income : palette.expense }]}>
          {currency(total, metric === 'income' ? '+' : '-', hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {metric === 'income'
            ? t('report.chartAvgIncome', { count, amount: currency(average, '', hidden) })
            : t('report.chartAvgExpense', { count, amount: currency(average, '', hidden) })}
        </Text>
        {currentPeriod ? (
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.inProgressTrendHint')}</Text>
        ) : null}
      </SectionCard>
      <SectionCard>
        <DetailBarChart series={series} metric={metric} hidden={hidden} currentPeriod={currentPeriod} />
      </SectionCard>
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
  const palette = usePalette();
  const colors = useCategoryColors();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const rows = useMemo(
    () => categoriesFor(analytics, categories, scope, colors),
    [analytics, categories, scope, colors],
  );
  const total = rows.reduce((sum, item) => sum + item.amount, 0);
  const selected = rows.find((row) => row.id === selectedId) ?? null;
  const title = scope === 'income' ? t('report.incomeStructure') : t('report.expenseMix');

  return (
    <>
      <SectionCard>
        <View style={styles.cardHeader}>
          <View>
            <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{title}</Text>
            <Text style={[styles.caption, { color: palette.textSecondary }]}>
              {scope === 'income' ? t('report.ordinaryFlowScope') : t('report.ordinaryFlowScope')}
            </Text>
          </View>
          <Text style={[styles.amount, { color: palette.textPrimary }]}>{currency(total, '', hidden)}</Text>
        </View>
        {rows.length === 0 ? (
          <View style={styles.chartEmpty}>
            <SymbolView name="chart.pie" tintColor={palette.textTertiary} size={34} />
            <Text style={{ color: palette.textSecondary }}>
              {scope === 'income' ? t('report.emptyTopicIncome') : t('report.emptyTopicExpense')}
            </Text>
          </View>
        ) : (
          <View style={styles.donutRow}>
            <Donut
              slices={rows.map((row) => ({ value: row.amount, color: row.color }))}
              size={152}
              strokeWidth={24}
              trackColor={palette.base}
              accessibilityLabel={title}
              onSlicePress={(index) => setSelectedId(rows[index]?.id ?? null)}
            />
            <View style={styles.donutSummary}>
              <Text style={[styles.donutSummaryValue, { color: palette.textPrimary }]}>
                {selected ? `${Math.round((selected.amount / total) * 100)}%` : `${rows.length}`}
              </Text>
              <Text style={[styles.caption, { color: palette.textSecondary }]} numberOfLines={2}>
                {selected ? selected.name : t('report.categoryCount', { count: rows.length })}
              </Text>
            </View>
          </View>
        )}
      </SectionCard>
      {rows.length > 0 ? (
        <SectionCard>
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.categoryRanking')}</Text>
            <Pressable accessibilityRole="button" onPress={() => onOpenDetail()} style={styles.textAction}>
              <Text style={{ color: palette.accent }}>{t('report.viewCategoryDetail')}</Text>
              <SymbolView name="chevron.right" tintColor={palette.accent} size={12} />
            </Pressable>
          </View>
          {rows.slice(0, 6).map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              onPress={() => onOpenDetail(row.id)}
              style={[styles.categoryRow, { borderBottomColor: palette.separator }]}
            >
              <View style={[styles.colorDot, { backgroundColor: row.color }]} />
              <Text style={[styles.categoryName, { color: palette.textPrimary }]} numberOfLines={1}>
                {row.name}
              </Text>
              <Text style={[styles.categoryPercent, { color: palette.textSecondary }]}>
                {Math.round((row.amount / total) * 100)}%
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

type ComparisonMetric = 'income' | 'expense' | 'balance';
type CashFlowComparison = ReturnType<typeof reportPeriodCashFlow>;

function metricTitle(metric: ComparisonMetric): string {
  if (metric === 'income') return t('record.income');
  if (metric === 'expense') return t('record.expense');
  return t('report.balance');
}

function PeriodComparisonChart({
  current,
  previous,
  selectedMetric,
  hidden,
  onSelect,
}: {
  current: CashFlowComparison;
  previous: CashFlowComparison;
  selectedMetric: ComparisonMetric;
  hidden: boolean;
  onSelect: (metric: ComparisonMetric) => void;
}) {
  const palette = usePalette();
  const metrics: { key: ComparisonMetric; color: string }[] = [
    { key: 'income', color: palette.income },
    { key: 'expense', color: palette.expense },
    { key: 'balance', color: current.balance < 0 ? palette.danger : palette.info },
  ];
  const max = Math.max(1, ...metrics.flatMap(({ key }) => [Math.abs(current[key]), Math.abs(previous[key])]));
  const W = 320;
  const H = 186;
  const top = 16;
  const baseline = 92;
  const bottom = H - 38;
  const groupWidth = (W - 18) / metrics.length;
  const barWidth = Math.min(26, groupWidth * 0.28);
  const heightOf = (value: number) => (Math.abs(value) / max) * (value >= 0 ? baseline - top : bottom - baseline);
  const selected = metrics.find((item) => item.key === selectedMetric) ?? metrics[0];

  return (
    <>
      <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} accessibilityRole="image">
        <Line x1={8} y1={baseline} x2={W - 8} y2={baseline} stroke={palette.separator} strokeWidth="1" />
        {metrics.map((metric, index) => {
          const groupCenter = 10 + groupWidth * index + groupWidth / 2;
          const currentHeight = heightOf(current[metric.key]);
          const previousHeight = heightOf(previous[metric.key]);
          const currentY = current[metric.key] >= 0 ? baseline - currentHeight : baseline;
          const previousY = previous[metric.key] >= 0 ? baseline - previousHeight : baseline;
          return (
            <G key={metric.key}>
              <Rect
                x={groupCenter - barWidth - 2}
                y={previousY}
                width={barWidth}
                height={Math.max(2, previousHeight)}
                rx={4}
                fill={palette.textTertiary}
                opacity={0.72}
              />
              <Rect
                x={groupCenter + 2}
                y={currentY}
                width={barWidth}
                height={Math.max(2, currentHeight)}
                rx={4}
                fill={metric.color}
                stroke={selectedMetric === metric.key ? palette.accent : 'transparent'}
                strokeWidth={selectedMetric === metric.key ? 2 : 0}
              />
            </G>
          );
        })}
      </Svg>
      <View style={styles.comparisonMetricButtons}>
        {metrics.map((metric) => (
          <Pressable
            key={metric.key}
            accessibilityRole="button"
            accessibilityState={{ selected: selectedMetric === metric.key }}
            onPress={() => onSelect(metric.key)}
            style={({ pressed }) => [
              styles.comparisonMetricButton,
              {
                backgroundColor: selectedMetric === metric.key ? palette.cardPill : 'transparent',
                opacity: pressed ? 0.68 : 1,
              },
            ]}
          >
            <View style={[styles.colorDot, { backgroundColor: metric.color }]} />
            <Text style={[styles.comparisonMetricLabel, { color: palette.textPrimary }]}>
              {metricTitle(metric.key)}
            </Text>
          </Pressable>
        ))}
      </View>
      <Text style={[styles.chartSelection, { color: palette.textSecondary }]}>
        {t('report.summaryComparisonMetric', {
          metric: metricTitle(selected.key),
          current: currency(
            current[selected.key],
            selected.key === 'balance' ? signForNet(current[selected.key]) : '',
            hidden,
          ),
          previous: currency(
            previous[selected.key],
            selected.key === 'balance' ? signForNet(previous[selected.key]) : '',
            hidden,
          ),
        })}
      </Text>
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
  const initialMetric: ComparisonMetric = scope === 'balance' ? 'balance' : scope;
  const [selectedMetric, setSelectedMetric] = useState<ComparisonMetric>(initialMetric);
  const current = reportPeriodCashFlow(analytics.days, dateKey(ranges.current.start), dateKey(ranges.current.end));
  const previous = reportPeriodCashFlow(analytics.days, dateKey(ranges.previous.start), dateKey(ranges.previous.end));
  const selectedValue = current[selectedMetric];
  const rangeLabel = t('report.comparisonRanges', {
    current: `${dateKey(ranges.current.start)}–${dateKey(addDays(ranges.current.end, -1))}`,
    previous: `${dateKey(ranges.previous.start)}–${dateKey(addDays(ranges.previous.end, -1))}`,
    currentDays: calendarDayDifference(ranges.current.start, ranges.current.end),
    previousDays: calendarDayDifference(ranges.previous.start, ranges.previous.end),
  });

  if (!current.hasRecords && !previous.hasRecords) {
    return (
      <SectionCard>
        <Text style={{ color: palette.textSecondary }}>{t('report.noComparableData')}</Text>
      </SectionCard>
    );
  }

  return (
    <>
      <DetailIntro period={period} scope={selectedMetric} />
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{metricTitle(selectedMetric)}</Text>
        <Text
          style={[
            styles.heroAmount,
            {
              color:
                selectedMetric === 'income'
                  ? palette.income
                  : selectedMetric === 'expense'
                    ? palette.expense
                    : selectedValue < 0
                      ? palette.danger
                      : palette.info,
            },
          ]}
        >
          {currency(selectedValue, selectedMetric === 'balance' ? signForNet(selectedValue) : '', hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{rangeLabel}</Text>
      </SectionCard>
      <SectionCard>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendBar, { backgroundColor: palette.textTertiary }]} />
            <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.prevPeriod')}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendBar, { backgroundColor: palette.accent }]} />
            <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.thisPeriod')}</Text>
          </View>
        </View>
        <PeriodComparisonChart
          current={current}
          previous={previous}
          selectedMetric={selectedMetric}
          hidden={hidden}
          onSelect={setSelectedMetric}
        />
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.familyBaseline')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.balanceRateScopeHint')}</Text>
      </SectionCard>
    </>
  );
}

function CategoryChangeAnalysis({
  current,
  previous,
  categories,
  hidden,
  onOpenDetail,
}: {
  current: ReportAnalytics;
  previous: ReportAnalytics;
  categories: Category[];
  hidden: boolean;
  onOpenDetail: (id: string) => void;
}) {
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

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.categoryMom')}</Text>
        <Text style={[styles.heroAmount, { color: palette.expense }]}>
          {t('report.categoryCount', { count: rows.length })}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.ordinaryFlowScope')}</Text>
      </SectionCard>
      <SectionCard>
        <View style={styles.legendRow}>
          <View style={styles.legendItem}>
            <View style={[styles.legendBar, { backgroundColor: palette.textTertiary }]} />
            <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.prevPeriod')}</Text>
          </View>
          <View style={styles.legendItem}>
            <View style={[styles.legendBar, { backgroundColor: palette.expense }]} />
            <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.thisPeriod')}</Text>
          </View>
        </View>
        {rows.map((row) => {
          const difference = row.currentAmount - row.previousAmount;
          const pct = row.previousAmount > 0 ? Math.round((difference / row.previousAmount) * 100) : null;
          const change =
            pct == null
              ? row.currentAmount > 0
                ? t('report.newItem')
                : t('report.noCurrentMatches')
              : `${pct > 0 ? '↑' : pct < 0 ? '↓' : '–'} ${Math.abs(pct)}%`;
          return (
            <Pressable
              key={row.categoryId}
              accessibilityRole="button"
              accessibilityLabel={`${row.name} · ${change}`}
              onPress={() => onOpenDetail(row.categoryId)}
              style={({ pressed }) => [
                styles.changeRow,
                { borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
              ]}
            >
              <View style={styles.changeRowHeader}>
                <View style={[styles.colorDot, { backgroundColor: row.color }]} />
                <Text style={[styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                  {row.name}
                </Text>
                <Text
                  style={{
                    color: difference > 0 ? palette.expense : difference < 0 ? palette.income : palette.textSecondary,
                  }}
                >
                  {change}
                </Text>
                <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={13} />
              </View>
              <View style={styles.changeBars}>
                <View style={[styles.changeTrack, { backgroundColor: palette.base }]}>
                  <View
                    style={[
                      styles.changeFill,
                      { backgroundColor: palette.textTertiary, width: `${(row.previousAmount / max) * 100}%` },
                    ]}
                  />
                </View>
                <View style={[styles.changeTrack, { backgroundColor: palette.base }]}>
                  <View
                    style={[
                      styles.changeFill,
                      { backgroundColor: row.color, width: `${(row.currentAmount / max) * 100}%` },
                    ]}
                  />
                </View>
              </View>
              <Text style={[styles.caption, { color: palette.textSecondary }]}>
                {t('report.prevPeriod')} {currency(row.previousAmount, '-', hidden)} · {t('report.thisPeriod')}{' '}
                {currency(row.currentAmount, '-', hidden)}
              </Text>
            </Pressable>
          );
        })}
      </SectionCard>
    </>
  );
}

function TopExpensesAnalysis({
  analytics,
  categories,
  hidden,
}: {
  analytics: ReportAnalytics;
  categories: Category[];
  hidden: boolean;
}) {
  const palette = usePalette();
  const colors = useCategoryColors();
  const [selected, setSelected] = useState<(typeof analytics.topExpenses)[number] | null>(null);
  const byId = new Map(categories.map((category) => [category.id, category]));
  const rows = analytics.topExpenses.map((item) => {
    const category = byId.get(item.categoryId);
    const storedName = category?.name ?? '';
    return {
      ...item,
      categoryName: category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized'),
      color: colors[categoryColorKey(storedName, 'expense', category?.color_key)],
    };
  });
  const max = Math.max(1, ...rows.map((item) => item.amount));

  if (rows.length === 0) {
    return (
      <SectionCard>
        <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
      </SectionCard>
    );
  }

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.topExpenses')}</Text>
        <Text style={[styles.heroAmount, { color: palette.expense }]}>
          {currency(rows[0]?.amount ?? 0, '-', hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {rows[0]?.note || rows[0]?.categoryName || t('report.noNote')}
        </Text>
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>
          {t('report.topExpensesN', { count: rows.length })}
        </Text>
        {rows.map((item, index) => (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={`${index + 1}. ${item.note || item.categoryName} · ${currency(item.amount, '-', hidden)}`}
            onPress={() => setSelected(item)}
            style={({ pressed }) => [
              styles.topExpenseRow,
              { borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
            ]}
          >
            <Text style={[styles.topRank, { color: palette.textTertiary }]}>{index + 1}</Text>
            <View style={styles.flex}>
              <View style={styles.changeRowHeader}>
                <View style={[styles.colorDot, { backgroundColor: item.color }]} />
                <Text style={[styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                  {item.note || item.categoryName}
                </Text>
                <Text style={[styles.amount, { color: palette.expense }]}>{currency(item.amount, '-', hidden)}</Text>
              </View>
              <Text style={[styles.caption, { color: palette.textSecondary }]}>
                {item.categoryName} · {item.occurredAt.slice(0, 10)}
              </Text>
              <View style={[styles.changeTrack, { backgroundColor: palette.base }]}>
                <View
                  style={[styles.changeFill, { backgroundColor: item.color, width: `${(item.amount / max) * 100}%` }]}
                />
              </View>
            </View>
            <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={13} />
          </Pressable>
        ))}
      </SectionCard>
      <TransactionPeekSheet item={selected} type="expense" hidden={hidden} onClose={() => setSelected(null)} />
    </>
  );
}

type WaterfallItem = { label: string; delta: number; color: string };

function WaterfallChart({ rows, hidden }: { rows: WaterfallItem[]; hidden: boolean }) {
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

function MemberAnalysis({
  expenseAnalytics,
  incomeAnalytics,
  members,
  categories,
  hidden,
}: {
  expenseAnalytics: ReportAnalytics;
  incomeAnalytics: ReportAnalytics;
  members: { id: string; nickname: string; departed: boolean }[];
  categories: Category[];
  hidden: boolean;
}) {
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
            <View key={row.id} style={styles.memberRow}>
              <Text style={[styles.memberName, { color: palette.textPrimary }]} numberOfLines={1}>
                {row.name}
              </Text>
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
          <View key={row.id} style={styles.contributionRow}>
            <Text style={[styles.memberName, { color: palette.textPrimary }]} numberOfLines={1}>
              {row.name}
            </Text>
            <View style={styles.contributionBars}>
              <View style={[styles.barTrack, { backgroundColor: palette.base }]}>
                <View
                  style={[
                    styles.barFill,
                    { backgroundColor: palette.income, width: `${Math.max(3, (row.income / maxAmount) * 100)}%` },
                  ]}
                />
              </View>
              <View style={[styles.barTrack, { backgroundColor: palette.base }]}>
                <View
                  style={[
                    styles.barFill,
                    { backgroundColor: palette.expense, width: `${Math.max(3, (row.expense / maxAmount) * 100)}%` },
                  ]}
                />
              </View>
            </View>
            <View>
              <Text style={[styles.memberAmount, { color: palette.income }]}>{currency(row.income, '+', hidden)}</Text>
              <Text style={[styles.memberAmount, { color: palette.expense }]}>
                {currency(row.expense, '-', hidden)}
              </Text>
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
              <View key={row.id} style={styles.preferenceRow}>
                <Text style={[styles.memberName, { color: palette.textPrimary }]} numberOfLines={1}>
                  {row.name}
                </Text>
                <View style={[styles.colorDot, { backgroundColor: row.preference?.color ?? palette.textTertiary }]} />
                <Text style={[styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                  {row.preference?.name}
                </Text>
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
}) {
  const router = useRouter();
  const palette = usePalette();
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
  if (detailQ.isError && !firstPage) return <PageState loading={false} error onRetry={() => void detailQ.refetch()} />;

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
      {visibleChildren.length > 0 || directAmount > 0 ? (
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
        <DetailBarChart series={trend} metric={type} hidden={hidden} currentPeriod={false} />
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.detailTxns')}</Text>
        {rows.length === 0 ? (
          <Text style={{ color: palette.textSecondary }}>
            {t(type === 'income' ? 'report.emptyCatIncome' : 'report.emptyCatExpense')}
          </Text>
        ) : (
          rows.map((row) => (
            <Pressable
              key={row.id}
              accessibilityRole="button"
              onPress={() => setSelectedTransaction(row)}
              style={[styles.transactionRow, { borderBottomColor: palette.separator }]}
            >
              <View style={styles.flex}>
                <Text style={{ color: palette.textPrimary }} numberOfLines={1}>
                  {row.note || t('report.noNote')}
                </Text>
                <Text style={[styles.caption, { color: palette.textSecondary }]}>{row.occurredAt.slice(0, 10)}</Text>
              </View>
              <Text style={{ color: type === 'income' ? palette.income : palette.expense }}>
                {currency(row.amount, type === 'income' ? '+' : '-', hidden)}
              </Text>
            </Pressable>
          ))
        )}
        {detailQ.hasNextPage ? (
          <Pressable accessibilityRole="button" onPress={() => void detailQ.fetchNextPage()} style={styles.loadMore}>
            <Text style={{ color: palette.accent }}>{t('common.loadMore')}</Text>
          </Pressable>
        ) : null}
      </SectionCard>
      <TransactionPeekSheet
        item={selectedTransaction}
        type={type}
        hidden={hidden}
        onClose={() => setSelectedTransaction(null)}
      />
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
  onClose,
}: {
  item: { id: string; note: string | null; amount: number; occurredAt: string } | null;
  type: 'income' | 'expense';
  hidden: boolean;
  onClose: () => void;
}) {
  const palette = usePalette();
  return (
    <Modal visible={!!item} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalRoot}>
        <Pressable style={styles.modalScrim} onPress={onClose} />
        <View style={[styles.peekSheet, { backgroundColor: palette.sheet }]}>
          <View style={[styles.grabber, { backgroundColor: palette.separator }]} />
          <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{item?.note || t('report.noNote')}</Text>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{item?.occurredAt.slice(0, 10)}</Text>
          <Text style={[styles.heroAmount, { color: type === 'income' ? palette.income : palette.expense }]}>
            {currency(item?.amount ?? 0, type === 'income' ? '+' : '-', hidden)}
          </Text>
        </View>
      </View>
    </Modal>
  );
}

export function ReportAnalysisScreen({ view }: { view: ReportAnalysisView }) {
  useLocalePreference();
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
    view === 'category-change' ||
    view === 'top-expenses';
  const needsMembers = view === 'member';
  const needsCategoryChangeData = view === 'category-change';
  const dependencyFailed =
    (needsCategories && (categoriesQ.isError || categoriesQ.fetchStatus === 'paused')) ||
    (needsMembers && (membersQ.isError || membersQ.fetchStatus === 'paused')) ||
    (view === 'category-detail' && (layoutQ.isError || layoutQ.fetchStatus === 'paused'));
  const ready =
    !!input &&
    !!range &&
    !!analyticsQ.data &&
    (!needsCategories || !!categoriesQ.data) &&
    (!needsMembers || !!membersQ.data) &&
    (view !== 'category-detail' || !!layoutQ.data) &&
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
  const detailScope = selectedType === 'income' ? 'income' : scope;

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
    <ScrollView contentContainerStyle={[styles.content, { backgroundColor: palette.base }]}>
      {view !== 'comparison' ? <DetailIntro period={period} scope={detailScope} /> : null}
      {!ready ? (
        <PageState
          loading={
            analyticsQ.isLoading ||
            categoriesQ.isLoading ||
            (needsMembers && membersQ.isLoading) ||
            (view === 'category-detail' && layoutQ.isLoading) ||
            (needsCategoryChangeData && (categoryChangeCurrentQ.isLoading || categoryChangePreviousQ.isLoading))
          }
          error={error}
          onRetry={() => {
            void analyticsQ.refetch();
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
          {view === 'category-change' && categoryChangeCurrentQ.data && categoryChangePreviousQ.data ? (
            <CategoryChangeAnalysis
              current={categoryChangeCurrentQ.data}
              previous={categoryChangePreviousQ.data}
              categories={categories}
              hidden={hidden}
              onOpenDetail={openCategoryDetail}
            />
          ) : null}
          {view === 'top-expenses' ? (
            <TopExpensesAnalysis analytics={analyticsQ.data} categories={categories} hidden={hidden} />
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
          {view === 'category-detail' && input ? (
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
            />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: Space[4], paddingBottom: Space[8], gap: Space[3] },
  flex: { flex: 1 },
  intro: { paddingVertical: Space[2], gap: 2 },
  introKicker: { fontSize: 13, lineHeight: 18 },
  introText: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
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
  donutRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[4],
    paddingTop: Space[2],
  },
  donutSummary: { flex: 1, gap: Space[1] },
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
  legendRow: { flexDirection: 'row', alignItems: 'center', gap: Space[4] },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: Space[1] },
  legendBar: { width: 12, height: 6, borderRadius: Radius.full },
  comparisonMetricButtons: { flexDirection: 'row', gap: Space[1] },
  comparisonMetricButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[1],
  },
  comparisonMetricLabel: { fontSize: 12, lineHeight: 16 },
  changeRow: { gap: Space[1], paddingVertical: Space[3], borderBottomWidth: StyleSheet.hairlineWidth },
  changeRowHeader: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  changeBars: { gap: 4 },
  changeTrack: { height: 7, borderRadius: Radius.full, overflow: 'hidden' },
  changeFill: { height: '100%', borderRadius: Radius.full },
  topExpenseRow: {
    minHeight: 68,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    paddingVertical: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRank: { width: 20, textAlign: 'center', fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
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
  memberName: { width: 76, fontSize: 15, lineHeight: 20 },
  memberAmount: { minWidth: 78, textAlign: 'right', fontSize: 12, fontVariant: ['tabular-nums'] },
  barTrack: { flex: 1, height: 8, borderRadius: Radius.full, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: Radius.full },
  contributionRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 56 },
  contributionBars: { flex: 1, gap: 4 },
  preferenceRow: { flexDirection: 'row', alignItems: 'center', gap: Space[2], minHeight: 44 },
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
  },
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
