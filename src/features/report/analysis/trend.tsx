import { useMemo } from 'react';
import { StyleSheet, Text } from 'react-native';
import { type ReportAnalytics } from '@/api';
import { usePalette } from '@/constants/design';
import { TrendChart } from '@/features/report/analysis-charts';
import { t } from '@/i18n';
import {
  equalPeriodIncomeExpenseSeries,
  incomeExpenseSeries,
  reportDayFlows,
  reportTrendAverage,
  type Dimension,
} from '@/lib/report';
import type { AnalysisScope, AnalyticsRange } from './route';
import { useReportCurrency } from './shared';

export function TrendAnalysis({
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

const styles = StyleSheet.create({
  caption: { fontSize: 13, lineHeight: 19 },
});
