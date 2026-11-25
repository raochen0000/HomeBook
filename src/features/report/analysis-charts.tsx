import { useFamilyCurrency } from '@/features/family/currency-context';
import { useId, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, Line, Pattern, Rect } from 'react-native-svg';

import { Radius, Space, usePalette } from '@/constants/design';
import { i18n, t } from '@/i18n';
import { maskAmount, signForNet } from '@/lib/format';
import { reportChartScale, reportComparisonChange } from '@/lib/report-presentation';

type Metric = 'income' | 'expense' | 'balance';
type ComparisonValues = { income: number; expense: number; balance: number; hasRecords: boolean };

function metricTitle(metric: Metric): string {
  return t(metric === 'balance' ? 'report.balance' : `record.${metric}`);
}

function useChartAmounts() {
  const { formatAmount } = useFamilyCurrency();
  return {
    amount: (value: number, hidden: boolean, signed = false) =>
      maskAmount(formatAmount(value, signed || value < 0 ? signForNet(value) : ''), hidden),
    metricAmount: (value: number, metric: Metric, hidden: boolean) =>
      maskAmount(
        formatAmount(value, metric === 'income' ? '+' : metric === 'expense' ? '-' : signForNet(value)),
        hidden,
      ),
  };
}

function Axis({
  values,
  width,
  height,
  hidden,
  left,
}: {
  values: number[];
  width: number;
  height: number;
  hidden: boolean;
  left: number;
}) {
  const palette = usePalette();
  const scale = reportChartScale(values);
  const y = (value: number) => 12 + ((scale.max - value) / (scale.max - scale.min)) * (height - 24);
  const formatter = new Intl.NumberFormat(i18n.language, { notation: 'compact', maximumFractionDigits: 2 });
  return (
    <>
      {scale.ticks.map((tick) => (
        <View key={tick} pointerEvents="none" style={[styles.tick, { top: y(tick) - 9, width: left - 8 }]}>
          <Text style={[styles.tickText, { color: palette.textSecondary }]}>
            {hidden ? '****' : formatter.format(tick / 100)}
          </Text>
        </View>
      ))}
      <Svg pointerEvents="none" accessible={false} width={width} height={height}>
        {scale.ticks.map((tick) => (
          <Line
            key={tick}
            x1={left}
            x2={width}
            y1={y(tick)}
            y2={y(tick)}
            stroke={palette.separator}
            strokeWidth={tick === 0 ? 1 : 0.5}
          />
        ))}
      </Svg>
    </>
  );
}

/** Shared scale and real native text keep selected values readable at large Dynamic Type sizes. */
export function ComparisonChart({
  current,
  previous,
  initialMetric,
  currentLabel,
  previousLabel,
  rangeDescription,
  footer,
  hidden,
}: {
  current: ComparisonValues;
  previous: ComparisonValues;
  initialMetric: Metric;
  currentLabel: string;
  previousLabel: string;
  rangeDescription: string;
  footer: string;
  hidden: boolean;
}) {
  const { amount, metricAmount } = useChartAmounts();
  const palette = usePalette();
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(Math.max(1, screenWidth - 40));
  const [selected, setSelected] = useState(initialMetric);
  const metrics: Metric[] = ['income', 'expense', 'balance'];
  const values = metrics.flatMap((metric) => [current[metric], previous[metric]]);
  const scale = reportChartScale(values);
  const left = Math.min(48 * fontScale, Math.max(48, width - 132));
  const plotHeight = 240;
  const columnWidth = (width - left) / 3;
  const barWidth = Math.min(30, columnWidth * 0.33);
  const y = (value: number) => 12 + ((scale.max - value) / (scale.max - scale.min)) * (plotHeight - 24);
  const zero = y(0);
  const selectedIndex = metrics.indexOf(selected);
  const center = left + columnWidth * (selectedIndex + 0.5);
  const calloutWidth = Math.min(width, Math.max(190, 190 * fontScale));
  const calloutLeft = Math.max(0, Math.min(width - calloutWidth, center - calloutWidth / 2));
  const metricColor = (metric: Metric) =>
    metric === 'balance'
      ? current.balance < 0
        ? palette.chart.negativeBalance
        : palette.chart.balance
      : palette[metric];
  const change = reportComparisonChange(current[selected], previous[selected], current.hasRecords, previous.hasRecords);
  const delta = current[selected] - previous[selected];
  const deltaText = hidden
    ? '****'
    : change.kind === 'no-current'
      ? t('report.noCurrentMatches')
      : change.kind === 'no-previous'
        ? t('report.noPreviousMatches')
        : change.kind === 'no-records'
          ? t('report.comparisonNoRecords')
          : delta === 0
            ? t('report.flat')
            : change.kind === 'percent'
              ? `${delta > 0 ? '↑' : '↓'} ${Math.abs(change.value) < 0.1 ? '<0.1' : Math.abs(change.value).toFixed(1)}% · ${amount(delta, false, true)}`
              : amount(delta, false, true);
  const selectedDescription = t('report.summaryComparisonMetric', {
    metric: metricTitle(selected),
    current: metricAmount(current[selected], selected, hidden),
    previous: metricAmount(previous[selected], selected, hidden),
  });

  return (
    <View style={styles.comparison} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <View style={styles.periods} accessible accessibilityLabel={rangeDescription}>
        <View style={styles.period}>
          <View style={[styles.periodMark, { backgroundColor: palette.textSecondary }]} />
          <Text style={[styles.periodText, { color: palette.textSecondary }]}>
            {t('report.prevPeriod')} {previousLabel}
          </Text>
        </View>
        <View style={styles.period}>
          <View style={[styles.periodMark, { borderColor: palette.textPrimary, borderWidth: 1.5 }]} />
          <Text style={[styles.periodText, { color: palette.textPrimary }]}>
            {t('report.thisPeriod')} {currentLabel}
          </Text>
        </View>
      </View>
      <View style={styles.comparisonPlot}>
        <View
          accessibilityLiveRegion="polite"
          accessibilityLabel={selectedDescription}
          accessible
          style={[
            styles.callout,
            {
              width: calloutWidth,
              marginLeft: calloutLeft,
              backgroundColor: palette.card,
              borderColor: palette.separator,
            },
          ]}
        >
          <View style={styles.valueRow}>
            <Text style={[styles.valueLabel, { color: palette.textSecondary }]}>{t('report.thisPeriod')}</Text>
            <Text selectable style={[styles.value, { color: palette.textPrimary }]}>
              {amount(current[selected], hidden, selected === 'balance')}
            </Text>
          </View>
          <View style={styles.valueRow}>
            <Text style={[styles.valueLabel, { color: palette.textSecondary }]}>{t('report.prevPeriod')}</Text>
            <Text selectable style={[styles.value, { color: palette.textSecondary }]}>
              {amount(previous[selected], hidden, selected === 'balance')}
            </Text>
          </View>
        </View>
        <View style={{ height: plotHeight + 64 * fontScale }}>
          <View style={StyleSheet.absoluteFill}>
            <Axis values={values} width={width} height={plotHeight} hidden={hidden} left={left} />
          </View>
          <Svg width={width} height={plotHeight} accessible={false} pointerEvents="none">
            <Line
              x1={center}
              x2={center}
              y1={0}
              y2={y(current[selected])}
              stroke={palette.chart.guide}
              strokeWidth={0.75}
            />
            {metrics.flatMap((metric, index) => {
              const middle = left + columnWidth * (index + 0.5);
              return [previous[metric], current[metric]].map((value, periodIndex) => {
                const x = middle + (periodIndex === 0 ? -barWidth - 2 : 2);
                const color = periodIndex === 0 ? palette.chart.previous : metricColor(metric);
                return value === 0 ? (
                  <Circle key={`${metric}-${periodIndex}`} cx={x + barWidth / 2} cy={zero} r={2.5} fill={color} />
                ) : (
                  <Rect
                    key={`${metric}-${periodIndex}`}
                    x={x}
                    y={Math.min(zero, y(value))}
                    width={barWidth}
                    height={Math.abs(y(value) - zero)}
                    rx={5}
                    fill={color}
                  />
                );
              });
            })}
          </Svg>
          <View style={[StyleSheet.absoluteFill, styles.columns, { left }]}>
            {metrics.map((metric) => (
              <Pressable
                key={metric}
                accessibilityRole="button"
                accessibilityState={{ selected: selected === metric }}
                accessibilityLabel={t('report.summaryComparisonMetric', {
                  metric: metricTitle(metric),
                  current: metricAmount(current[metric], metric, hidden),
                  previous: metricAmount(previous[metric], metric, hidden),
                })}
                onPress={() => setSelected(metric)}
                style={({ pressed }) => [styles.column, { opacity: pressed ? 0.6 : 1 }]}
              >
                <View style={{ height: plotHeight }} />
                <Text
                  style={[
                    styles.metric,
                    {
                      color: selected === metric ? palette.textPrimary : palette.textSecondary,
                      fontWeight: selected === metric ? '600' : '400',
                    },
                  ]}
                >
                  {metricTitle(metric)}
                </Text>
                <View
                  style={[
                    styles.selection,
                    { backgroundColor: selected === metric ? metricColor(metric) : 'transparent' },
                  ]}
                />
              </Pressable>
            ))}
          </View>
        </View>
      </View>
      <Text
        accessibilityLiveRegion="polite"
        style={[styles.delta, { color: hidden || delta === 0 ? palette.textSecondary : metricColor(selected) }]}
      >
        {deltaText}
      </Text>
      <Text style={[styles.footer, { color: palette.textSecondary }]}>{footer}</Text>
    </View>
  );
}

export function TrendChart({
  series,
  metric,
  hidden,
  currentPeriod,
  average,
  onSelect,
}: {
  series: { label: string; income: number; expense: number }[];
  metric: 'income' | 'expense';
  hidden: boolean;
  currentPeriod: boolean;
  average: number;
  onSelect?: (index: number) => void;
}) {
  const { amount, metricAmount } = useChartAmounts();
  const palette = usePalette();
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(Math.max(1, screenWidth - 40));
  const [selectedIndex, setSelectedIndex] = useState(Math.max(0, series.length - 1));
  const selected = series[selectedIndex] ?? series.at(-1);
  const patternId = `analysis-trend-${useId().replace(/:/g, '')}`;
  const values = [...series.map((item) => item[metric]), average];
  const scale = reportChartScale(values);
  const left = Math.min(48 * fontScale, Math.max(48, width - 132));
  const plotHeight = 240;
  const chartWidth = Math.max(width, left + series.length * 44);
  const groupWidth = (chartWidth - left) / Math.max(1, series.length);
  const y = (value: number) => 12 + ((scale.max - value) / (scale.max - scale.min)) * (plotHeight - 24);
  if (!selected || !series.some((item) => item[metric] > 0))
    return <Text style={[styles.footer, { color: palette.textSecondary }]}>{t('report.noTrendRecords')}</Text>;
  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.trend}>
      <View style={styles.trendValue} accessibilityLiveRegion="polite">
        <Text style={[styles.periodText, { color: palette.textSecondary }]}>
          {selected.label}
          {currentPeriod && selectedIndex === series.length - 1 ? ` · ${t('dates.inProgress')}` : ''}
        </Text>
        <Text selectable style={[styles.trendAmount, { color: palette.chart.highlight }]}>
          {metricAmount(selected[metric], metric, hidden)}
        </Text>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View style={{ width: chartWidth, minHeight: plotHeight + 64 * fontScale }}>
          <Axis values={values} width={chartWidth} height={plotHeight} hidden={hidden} left={left} />
          <Svg
            style={StyleSheet.absoluteFill}
            width={chartWidth}
            height={plotHeight}
            accessible={false}
            pointerEvents="none"
          >
            <Defs>
              <Pattern id={patternId} width={7} height={7} patternUnits="userSpaceOnUse">
                <Line x1={-2} y1={7} x2={7} y2={-2} stroke={palette.card} strokeWidth={2} />
              </Pattern>
            </Defs>
            <Line
              x1={left}
              x2={chartWidth}
              y1={y(average)}
              y2={y(average)}
              stroke={palette.chart.guide}
              strokeDasharray="4 4"
              strokeWidth={1}
            />
            {series.map((item, index) => {
              const barWidth = Math.min(30, groupWidth * 0.55);
              const x = left + groupWidth * (index + 0.5) - barWidth / 2;
              const height = y(0) - y(item[metric]);
              if (height === 0)
                return (
                  <Circle
                    key={item.label}
                    cx={x + barWidth / 2}
                    cy={y(0)}
                    r={3}
                    fill={palette.card}
                    stroke={selectedIndex === index ? palette.chart.highlight : palette[metric]}
                    strokeWidth={1.5}
                  />
                );
              return (
                <Rect
                  key={item.label}
                  x={x}
                  y={y(item[metric])}
                  width={barWidth}
                  height={height}
                  rx={5}
                  fill={selectedIndex === index ? palette.chart.highlight : palette[metric]}
                />
              );
            })}
            {currentPeriod ? (
              <Rect
                x={left + groupWidth * (series.length - 0.5) - Math.min(30, groupWidth * 0.55) / 2}
                y={y(series.at(-1)?.[metric] ?? 0)}
                width={Math.min(30, groupWidth * 0.55)}
                height={y(0) - y(series.at(-1)?.[metric] ?? 0)}
                rx={5}
                fill={`url(#${patternId})`}
              />
            ) : null}
          </Svg>
          <View style={[StyleSheet.absoluteFill, styles.columns, { left }]}>
            {series.map((item, index) => (
              <Pressable
                key={item.label}
                accessibilityRole="button"
                accessibilityState={{ selected: selectedIndex === index }}
                accessibilityLabel={`${item.label} ${metricAmount(item[metric], metric, hidden)}${currentPeriod && index === series.length - 1 ? ` · ${t('dates.inProgress')}` : ''}`}
                onPress={() => {
                  setSelectedIndex(index);
                  onSelect?.(index);
                }}
                style={({ pressed }) => [styles.column, { opacity: pressed ? 0.6 : 1 }]}
              >
                <View style={{ height: plotHeight }} />
                <Text
                  style={[
                    styles.trendLabel,
                    { color: selectedIndex === index ? palette.chart.highlight : palette.textSecondary },
                  ]}
                >
                  {item.label}
                </Text>
                <View
                  style={[
                    styles.selection,
                    { backgroundColor: selectedIndex === index ? palette.chart.highlight : 'transparent' },
                  ]}
                />
              </Pressable>
            ))}
          </View>
        </View>
      </ScrollView>
      <Text style={[styles.footer, { color: palette.textSecondary }]}>
        {t('report.chartAvgLine', { amount: amount(average, hidden) })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  comparison: { gap: Space[4], paddingTop: Space[2] },
  periods: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: Space[4] },
  period: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  periodMark: { width: 15, height: 10, borderRadius: 3 },
  periodText: { fontSize: 13, lineHeight: 19 },
  comparisonPlot: { gap: Space[2], paddingTop: Space[2] },
  callout: { borderWidth: StyleSheet.hairlineWidth, borderRadius: Radius.sm, padding: Space[3], gap: Space[2] },
  valueRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: Space[2],
  },
  valueLabel: { fontSize: 13, lineHeight: 19 },
  value: { fontSize: 17, lineHeight: 23, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1 },
  tick: { position: 'absolute', alignItems: 'flex-end', zIndex: 1 },
  tickText: { fontSize: 11, fontVariant: ['tabular-nums'] },
  columns: { flexDirection: 'row' },
  column: { flex: 1, minWidth: 44, alignItems: 'center' },
  metric: { fontSize: 17, lineHeight: 24, paddingTop: Space[2], textAlign: 'center' },
  selection: { height: 3, width: 24, borderRadius: 2, marginTop: Space[2] },
  delta: { fontSize: 23, lineHeight: 32, fontWeight: '600', textAlign: 'center', fontVariant: ['tabular-nums'] },
  footer: { fontSize: 13, lineHeight: 20, textAlign: 'center', paddingVertical: Space[3] },
  trend: { gap: Space[5], paddingTop: Space[4] },
  trendValue: { gap: Space[2], alignItems: 'center' },
  trendAmount: { fontSize: 28, lineHeight: 36, fontWeight: '600', fontVariant: ['tabular-nums'], textAlign: 'center' },
  trendLabel: { fontSize: 12, lineHeight: 18, textAlign: 'center', paddingTop: Space[2] },
});
