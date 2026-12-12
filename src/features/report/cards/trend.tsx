import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { ReportCardHeader } from '@/features/report/presentation';
import { WaterfallGraph, type WaterfallItem } from '@/features/report/waterfall-graph';
import { i18n, t } from '@/i18n';
import { fromI18nLanguage } from '@/i18n/locale';
import { maskAmount } from '@/lib/format';
import { netSavingsWaterfallStep, reportTrendAverage } from '@/lib/report';
import { SymbolView } from 'expo-symbols';
import { Fragment, useId, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Defs, G, Line, Pattern, Polyline, Rect, Text as SvgText } from 'react-native-svg';
import type { CatSlice } from './types';

function chartTicks(max: number, count = 3): number[] {
  const top = Math.max(1, max);
  return Array.from({ length: count }, (_, index) => Math.round((top * (count - 1 - index)) / (count - 1)));
}

function axisAmountLabel(value: number): string {
  const yuan = Math.round(value / 100);
  if (yuan >= 10000 && fromI18nLanguage(i18n.language) === 'zh') {
    return t('report.wan', { n: Math.round(yuan / 1000) / 10 });
  }
  if (yuan >= 1000) return `${Math.round(yuan / 100) / 10}k`;
  return String(yuan);
}

function SvgYAxis({
  ticks,
  x,
  width,
  yOf,
  chartRight,
  color,
  gridColor,
  hidden = false,
  suffix = '',
  formatter = axisAmountLabel,
}: {
  ticks: number[];
  x: number;
  width: number;
  yOf: (value: number) => number;
  chartRight: number;
  color: string;
  gridColor: string;
  hidden?: boolean;
  suffix?: string;
  formatter?: (value: number) => string;
}) {
  return (
    <>
      {ticks.map((tick) => {
        const y = yOf(tick);
        return (
          <Fragment key={`${tick}-${suffix}`}>
            <Line x1={x + width + 6} y1={y} x2={chartRight} y2={y} stroke={gridColor} strokeWidth="1" opacity={0.42} />
            <SvgText x={x + width} y={y + 3} fontSize="9" fill={color} textAnchor="end">
              {hidden ? '****' : `${formatter(tick)}${suffix}`}
            </SvgText>
          </Fragment>
        );
      })}
    </>
  );
}

export function MonthlyExpenseTrendCard(props: AmountTrendProps) {
  return <AmountTrendCard {...props} metric="expense" />;
}

export function MonthlyIncomeTrendCard(props: AmountTrendProps) {
  return <AmountTrendCard {...props} metric="income" />;
}
type AmountTrendProps = {
  series: { label: string; income: number; expense: number }[];
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  currentPeriod: boolean;
  onOpen?: () => void;
};

function AmountTrendCard({
  series,
  palette,
  hidden,
  currentPeriod,
  onOpen,
  metric,
}: AmountTrendProps & { metric: 'income' | 'expense' }) {
  const { formatAmount } = useFamilyCurrency();
  const [navigationPressed, setNavigationPressed] = useState(false);
  const [selectedLabel, setSelectedLabel] = useState<string | null>(null);
  const selectedIndex = Math.max(
    0,
    series.findIndex((item) => item.label === selectedLabel),
  );
  const activeIndex =
    selectedLabel !== null && series.some((item) => item.label === selectedLabel) ? selectedIndex : series.length - 1;
  const patternId = `trend-${useId().replace(/:/g, '')}`;
  const { width, fontScale } = useWindowDimensions();
  const [contentWidth, setContentWidth] = useState(Math.max(1, width - 64));
  const axisW = 36 * Math.min(fontScale, 1.5);
  const W = Math.max(contentWidth, axisW + series.length * 44 + 2),
    H = 194,
    bottom = H - 12,
    right = W - 2;
  const max = Math.max(1, ...series.map((item) => item[metric]));
  const groupW = (right - axisW) / Math.max(1, series.length);
  const barW = Math.min(24, groupW * 0.5);
  const yOf = (value: number) => bottom - ((bottom - 38) * value) / max;
  const average = reportTrendAverage(series.map((item) => item[metric])).average;
  const color = palette[metric];
  const title = t(metric === 'income' ? 'report.incomeTrend' : 'report.expenseTrend');
  const valueText = (item: AmountTrendProps['series'][number]) =>
    t(metric === 'income' ? 'report.selectedIncome' : 'report.selectedExpense', {
      label: item.label,
      amount: maskAmount(formatAmount(item[metric], metric === 'income' ? '+' : '-'), hidden),
    });
  const hasData = series.some((item) => item[metric] > 0);
  return (
    <View style={[styles.card, { backgroundColor: palette.card, opacity: navigationPressed ? 0.65 : 1 }]}>
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={t('report.viewDetails')}
          onPress={onOpen}
          onPressIn={() => setNavigationPressed(true)}
          onPressOut={() => setNavigationPressed(false)}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <View pointerEvents="none">
        <ReportCardHeader title={title} />
      </View>
      {hasData ? (
        <View onLayout={(event) => setContentWidth(event.nativeEvent.layout.width)}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ width: W }}>
              {onOpen ? (
                <Pressable
                  accessible={false}
                  onPress={onOpen}
                  onPressIn={() => setNavigationPressed(true)}
                  onPressOut={() => setNavigationPressed(false)}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} accessible={false} pointerEvents="none">
                <Defs>
                  <Pattern id={patternId} width={7} height={7} patternUnits="userSpaceOnUse">
                    <Line x1={-2} y1={7} x2={7} y2={-2} stroke={palette.card} strokeWidth={2} />
                  </Pattern>
                </Defs>
                <SvgYAxis
                  ticks={chartTicks(max)}
                  x={0}
                  width={axisW - 8}
                  yOf={yOf}
                  chartRight={right}
                  color={palette.textSecondary}
                  gridColor={palette.separator}
                  hidden={hidden}
                />
                <Line
                  x1={axisW}
                  x2={right}
                  y1={yOf(average)}
                  y2={yOf(average)}
                  stroke={palette.textSecondary}
                  strokeDasharray="4 4"
                  strokeWidth={1}
                />
                {series.map((item, index) => {
                  const x = axisW + groupW * index + (groupW - barW) / 2;
                  const h = item[metric] > 0 ? Math.max(2, bottom - yOf(item[metric])) : 0;
                  const ongoing = currentPeriod && index === series.length - 1;
                  return (
                    <Fragment key={item.label}>
                      {h > 0 ? (
                        <>
                          <Rect
                            x={x}
                            y={bottom - h}
                            width={barW}
                            height={h}
                            rx={4}
                            fill={activeIndex === index ? palette.chart.highlight : color}
                          />
                          {ongoing ? (
                            <Rect x={x} y={bottom - h} width={barW} height={h} rx={4} fill={`url(#${patternId})`} />
                          ) : null}
                        </>
                      ) : (
                        <Circle
                          cx={x + barW / 2}
                          cy={bottom}
                          r={3}
                          fill={palette.card}
                          stroke={activeIndex === index ? palette.chart.highlight : palette.textSecondary}
                          strokeWidth={1.5}
                        />
                      )}
                      {activeIndex === index ? (
                        <SvgText
                          x={index === series.length - 1 ? W - 2 : x + barW / 2}
                          y={Math.max(18, bottom - h - 10)}
                          fontSize={12}
                          fontWeight="600"
                          fill={palette.chart.highlight}
                          textAnchor={index === series.length - 1 ? 'end' : 'middle'}
                        >
                          {maskAmount(formatAmount(item[metric], ''), hidden)}
                        </SvgText>
                      ) : null}
                    </Fragment>
                  );
                })}
              </Svg>
              {series.map((item, index) => {
                const x = axisW + groupW * index + (groupW - barW) / 2;
                const h = item[metric] > 0 ? Math.max(2, bottom - yOf(item[metric])) : 0;
                return (
                  <Pressable
                    key={item.label}
                    accessibilityRole="button"
                    accessibilityState={{ selected: activeIndex === index }}
                    accessibilityLabel={`${valueText(item)}${currentPeriod && index === series.length - 1 ? ` · ${t('dates.inProgress')}` : ''}`}
                    onPress={() => setSelectedLabel(item.label)}
                    style={{
                      position: 'absolute',
                      left: x - 10,
                      top: Math.max(0, bottom - h - 10),
                      width: barW + 20,
                      height: Math.max(44, h + 20),
                    }}
                  />
                );
              })}
              <View pointerEvents="none" style={{ flexDirection: 'row', paddingLeft: axisW, paddingRight: 2 }}>
                {series.map((item, index) => (
                  <View
                    key={item.label}
                    style={{ flex: 1, minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
                  >
                    <Text
                      style={{
                        color: activeIndex === index ? palette.chart.highlight : palette.textSecondary,
                        fontSize: 12,
                      }}
                    >
                      {item.label}
                    </Text>
                    {currentPeriod && index === series.length - 1 ? (
                      <Text style={{ color: palette.chart.highlight, fontSize: 11 }}>{t('dates.inProgress')}</Text>
                    ) : null}
                  </View>
                ))}
              </View>
            </View>
          </ScrollView>
        </View>
      ) : (
        <Text style={[styles.chartSelection, { color: palette.textSecondary }]}>{t('report.noTrendRecords')}</Text>
      )}
    </View>
  );
}

export function BalanceWaterfallCard({
  normalIncome,
  normalExpense,
  goalWithdrawals,
  goalDeposits,
  balance,
  categories,
  palette,
  hidden,
  onOpen,
}: {
  normalIncome: number;
  normalExpense: number;
  goalWithdrawals: number;
  goalDeposits: number;
  balance: number;
  categories: CatSlice[];
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpen?: () => void;
}) {
  const [pressed, setPressed] = useState(false);
  const categoryTotal = categories.reduce((sum, item) => sum + item.amount, 0);
  const otherExpense = Math.max(0, normalExpense - categoryTotal);
  const savingsStep = netSavingsWaterfallStep(goalDeposits, goalWithdrawals);
  const rows: WaterfallItem[] = [
    { label: t('report.normalIncome'), delta: normalIncome, color: palette.income },
    ...categories.map((category) => ({
      label: category.name,
      delta: -category.amount,
      color: category.color,
      share: normalExpense > 0 ? category.amount / normalExpense : undefined,
    })),
    ...(otherExpense > 0
      ? [
          {
            label: t('report.otherConsumption'),
            delta: -otherExpense,
            color: palette.textHint,
            share: normalExpense > 0 ? otherExpense / normalExpense : undefined,
          },
        ]
      : []),
    ...(savingsStep
      ? [
          {
            label: t(savingsStep.direction === 'deposit' ? 'report.goalDeposits' : 'report.goalWithdrawals'),
            delta: savingsStep.delta,
            color: savingsStep.direction === 'deposit' ? palette.expense : palette.income,
          },
        ]
      : []),
    {
      label: t('report.balance'),
      delta: balance,
      color: balance < 0 ? palette.chart.negativeBalance : palette.chart.balance,
    },
  ];

  return (
    <View style={[styles.card, { backgroundColor: palette.card, opacity: pressed ? 0.65 : 1 }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityHint={t('report.viewDetails')}
        onPress={onOpen}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
      >
        <ThemedText style={[styles.sectionTitle, { color: palette.textPrimary }]}>
          {t('report.familyBreakdown')}
        </ThemedText>
      </Pressable>
      <WaterfallGraph rows={rows} hidden={hidden} onPress={onOpen} />
    </View>
  );
}

export function SavingsRateTrendCard({
  series,
  palette,
  currentPeriod,
  hidden,
}: {
  series: { label: string; income: number; expense: number }[];
  palette: ReturnType<typeof usePalette>;
  currentPeriod: boolean;
  hidden: boolean;
}) {
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const rates = series.map((item) => ({
    label: item.label,
    rate: item.income > 0 ? (item.income - item.expense) / item.income : null,
  }));
  const focusedIndex = selectedIndex ?? rates.length - 1;
  const selected = rates[focusedIndex] ?? null;
  const values = rates.map((item) => item.rate).filter((value): value is number => value != null);
  const hasData = values.length > 0;
  const W = 320;
  const H = 122;
  const axisW = 34;
  const chartRight = W - 2;
  const padY = 12;
  const min = Math.min(0, ...values);
  const max = Math.max(0.5, ...values);
  const span = Math.max(0.1, max - min);
  const stepX = (chartRight - axisW) / Math.max(1, rates.length);
  const xOf = (i: number) => axisW + (i + 0.5) * stepX;
  const yOf = (rate: number) => padY + (H - padY * 2) * (1 - (rate - min) / span);
  const points = rates
    .map((item, index) => (item.rate == null ? null : `${xOf(index)},${yOf(item.rate)}`))
    .filter((point): point is string => point != null)
    .join(' ');
  const latest = rates[rates.length - 1]?.rate;

  return (
    <View style={[styles.card, { backgroundColor: palette.card }]}>
      <ReportCardHeader title={t('report.familyRate')} />
      <View style={styles.cardHeaderRow}>
        <ThemedText style={[styles.chartMeta, { color: palette.textSecondary }]}>
          {hidden
            ? '****'
            : latest == null
              ? t('report.noIncome')
              : t('report.periodRate', { pct: Math.round(latest * 100) })}
          {currentPeriod ? ` · ${t('dates.inProgress')}` : ''}
        </ThemedText>
      </View>
      {hidden ? null : !hasData ? (
        <View style={styles.emptyBox}>
          <SymbolView name="chart.line.uptrend.xyaxis" tintColor={palette.iconMuted} size={36} />
          <ThemedText style={{ color: palette.textSecondary }}>{t('report.savingsRateZero')}</ThemedText>
        </View>
      ) : (
        <>
          <View>
            <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" accessible={false}>
              <SvgYAxis
                ticks={[max, (max + min) / 2, min]}
                x={0}
                width={axisW - 8}
                yOf={yOf}
                chartRight={chartRight}
                color={palette.textHint}
                gridColor={palette.separator}
                formatter={(value) => `${Math.round(value * 100)}%`}
              />
              <Line x1={axisW} y1={yOf(0)} x2={chartRight} y2={yOf(0)} stroke={palette.separator} strokeWidth="1" />
              <Polyline
                points={points}
                fill="none"
                stroke={palette.chart.highlight}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              {rates.map((item, index) =>
                item.rate == null ? null : (
                  <G key={index}>
                    {focusedIndex === index ? (
                      <Circle cx={xOf(index)} cy={yOf(item.rate)} r={8} fill={palette.chart.highlight} opacity={0.16} />
                    ) : null}
                    <Circle
                      cx={xOf(index)}
                      cy={yOf(item.rate)}
                      r={focusedIndex === index ? 5 : 3}
                      fill={palette.chart.highlight}
                    />
                  </G>
                ),
              )}
            </Svg>
            <View
              style={{
                position: 'absolute',
                top: 0,
                bottom: 0,
                left: '10.625%',
                right: '0.625%',
                flexDirection: 'row',
              }}
            >
              {rates.map((item, index) => (
                <Pressable
                  key={index}
                  style={{ flex: 1 }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: focusedIndex === index }}
                  accessibilityLabel={
                    item.rate == null
                      ? `${item.label} · ${t('report.noIncome')}`
                      : t('report.selectedRate', { label: item.label, pct: Math.round(item.rate * 100) })
                  }
                  onPress={() => setSelectedIndex(index)}
                />
              ))}
            </View>
          </View>
          <View style={[styles.trendLabels, { paddingLeft: '10.625%', paddingRight: '0.625%' }]}>
            {rates.map((item, index) => (
              <Text
                key={item.label}
                style={[
                  styles.trendLabel,
                  {
                    color: focusedIndex === index ? palette.chart.highlight : palette.textHint,
                  },
                ]}
              >
                {item.label}
              </Text>
            ))}
          </View>
          <ThemedText style={[styles.chartSelection, { color: palette.textSecondary }]}>
            {selected != null
              ? selected.rate == null
                ? `${selected.label} · ${t('report.noIncome')}`
                : t('report.selectedRate', { label: selected.label, pct: Math.round(selected.rate * 100) })
              : t('report.chartLatestRate', {
                  value: latest == null ? t('report.noValue') : `${Math.round(latest * 100)}%`,
                })}
          </ThemedText>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4] },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  chartMeta: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  chartSelection: { marginTop: Space[2], fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  sectionTitle: { fontSize: 17, fontWeight: '600', marginBottom: Space[3] },
  emptyBox: { alignItems: 'center', justifyContent: 'center', gap: Space[2], paddingVertical: Space[6] },
  trendLabels: { flexDirection: 'row', justifyContent: 'space-between', marginTop: Space[1] },
  trendLabel: { fontSize: 10, flex: 1, textAlign: 'center' },
});
