import { StyleSheet, Text } from 'react-native';
import { type ReportAnalytics } from '@/api';
import { usePalette } from '@/constants/design';
import { ComparisonChart } from '@/features/report/analysis-charts';
import { i18n, t } from '@/i18n';
import { addDays, localDateKey as dateKey } from '@/lib/local-date';
import { reportComparisonRangeLabel } from '@/lib/report-presentation';
import { calendarDayDifference, reportPeriodCashFlow } from '@/lib/report';
import type { AnalysisScope, ComparisonRanges } from './route';

export function ComparisonAnalysis({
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

const styles = StyleSheet.create({
  caption: { fontSize: 13, lineHeight: 19 },
});
