import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type ReportAnalytics } from '@/api';
import { Radius, Space, usePalette } from '@/constants/design';
import { buildExpensePeriodStats } from '@/features/report/more-stats';
import { t } from '@/i18n';
import { localDateKey as dateKey } from '@/lib/local-date';
import { type Dimension } from '@/lib/report';
import { AnalyticsRange, parseDateKey } from './route';
import { SectionCard, useReportCurrency } from './shared';

export function RhythmAnalysis({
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
  const [calendarWidth, setCalendarWidth] = useState(0);
  const cellSize = Math.max(0, (calendarWidth - 24) / 7);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [selectedWeekday, setSelectedWeekday] = useState<number | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const stats = useMemo(() => buildExpensePeriodStats(analytics.days, range, today), [analytics.days, range, today]);
  const short = dimension === 'week' || (dimension === 'custom' && stats.days.length <= 7);
  const usesMonthPicker = !short && dimension !== 'month';
  const visibleDays = usesMonthPicker
    ? stats.days.filter((day) => day.date.startsWith(selectedMonth ?? '---'))
    : dimension === 'month'
      ? stats.days.filter((day) => day.date.slice(0, 7) === dateKey(range.start).slice(0, 7))
      : stats.days;
  const activeDate = selectedDate ?? dateKey(today);
  const selected = visibleDays.find((day) => day.date === activeDate && !day.future) ?? null;
  const firstDate = visibleDays[0] ? parseDateKey(visibleDays[0].date) : null;
  const calendarOffset = firstDate ? (firstDate.getDay() + 6) % 7 : 0;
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

  const weekdayOrder = [1, 2, 3, 4, 5, 6, 0];
  const heatLevels = [0.16, 0.27, 0.38, 0.49, 0.6];
  const weekdayPeak = Math.max(1, ...weekdayTotals);
  const activeWeekday = selectedWeekday ?? today.getDay();

  return (
    <>
      <SectionCard>
        <View style={styles.summaryLabels}>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>
            {t('report.expenseDays', { count: stats.recordedDays })}
          </Text>
          <Text style={[styles.caption, { color: palette.textSecondary }]}>
            {stats.recordedDayAverage == null
              ? t('report.noExpenseStats')
              : t('report.expenseDayAvg', { amount: currency(Math.round(stats.recordedDayAverage), '', hidden) })}
          </Text>
        </View>
        <Text style={[styles.heroAmount, { color: palette.amountExpense }]}>
          {stats.recordedDayAverage == null ? '—' : currency(Math.round(stats.recordedDayAverage), '', hidden)}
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
                              ? palette.textHint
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
              <Text style={[styles.amount, { color: palette.amountExpense }]}>
                {currency(month.amount, '-', hidden)}
              </Text>
              <SymbolView
                name={selectedMonth === month.month ? 'chevron.up' : 'chevron.down'}
                tintColor={palette.iconMuted}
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
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.calendarHeatHint')}</Text>
          <View style={styles.calendarGrid} onLayout={(event) => setCalendarWidth(event.nativeEvent.layout.width)}>
            {weekdayOrder.map((index) => (
              <View key={index} style={[styles.calendarHeading, { width: cellSize }]}>
                <Text style={{ color: palette.textSecondary }}>{labels[index]}</Text>
              </View>
            ))}
            {Array.from({ length: calendarOffset }, (_, index) => (
              <View
                key={`empty-${index}`}
                style={[styles.calendarPlaceholder, { width: cellSize, height: cellSize }]}
              />
            ))}
            {visibleDays.map((day) => (
              <Pressable
                key={day.date}
                accessibilityRole="button"
                accessibilityLabel={`${day.date} · ${day.future ? t('report.futureDay') : day.amount > 0 ? currency(day.amount, '-', hidden) : t('report.noExpenseDay')}`}
                accessibilityState={{ selected: selected?.date === day.date, disabled: day.future }}
                disabled={day.future}
                onPress={() => {
                  setSelectedDate(day.date);
                }}
                style={[
                  styles.calendarDay,
                  {
                    width: cellSize,
                    height: cellSize,
                    backgroundColor: palette.base,
                    borderColor: selected?.date === day.date ? palette.expense : 'transparent',
                  },
                ]}
              >
                {!day.future && day.amount > 0 && (
                  <View
                    pointerEvents="none"
                    style={[
                      StyleSheet.absoluteFill,
                      {
                        backgroundColor: palette.expense,
                        opacity: hidden ? 0.38 : heatLevels[Math.min(4, Math.ceil((day.amount / peak) * 5) - 1)],
                        borderRadius: Radius.sm,
                      },
                    ]}
                  />
                )}
                <View pointerEvents="none" style={styles.calendarLabel}>
                  <Text style={{ color: day.future ? palette.textHint : palette.textPrimary, textAlign: 'center' }}>
                    {Number(day.date.slice(-2))}
                  </Text>
                </View>
              </Pressable>
            ))}
          </View>
          <View style={styles.heatLegend} accessibilityLabel={t('report.heatLegend')}>
            <Text style={{ color: palette.textSecondary }}>{t('report.heatLess')}</Text>
            {heatLevels.map((opacity) => (
              <View
                key={opacity}
                style={{ width: 12, height: 12, borderRadius: 3, backgroundColor: palette.expense, opacity }}
              />
            ))}
            <Text style={{ color: palette.textSecondary }}>{t('report.heatMore')}</Text>
          </View>
          {selected ? (
            <View style={[styles.calendarDetail, { backgroundColor: palette.base }]}>
              <Text style={{ color: palette.textPrimary }}>{selected.date}</Text>
              <Text style={[styles.amount, { color: palette.amountExpense }]}>
                {currency(selected.amount, '-', hidden)}
              </Text>
            </View>
          ) : null}
        </SectionCard>
      ) : null}
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.spendingRhythmTitle')}</Text>
        {showRhythm ? (
          <>
            <View style={styles.rhythmSummary}>
              {[stats.workday, stats.weekend].map((item, index) => (
                <View key={index} style={styles.flex}>
                  <Text style={[styles.caption, { color: palette.textSecondary }]}>
                    {t(index === 0 ? 'report.workdayLabel' : 'report.weekendLabel')}
                  </Text>
                  <Text style={[styles.rhythmAmount, { color: palette.textPrimary }]}>
                    {item.average == null ? '—' : currency(Math.round(item.average), '', hidden)}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.rhythmChart}>
              {weekdayOrder.map((index) => (
                <Pressable
                  key={index}
                  accessibilityRole="button"
                  accessibilityLabel={`${labels[index]} · ${currency(weekdayTotals[index], '-', hidden)}`}
                  accessibilityState={{ selected: activeWeekday === index }}
                  onPress={() => setSelectedWeekday(index)}
                  style={[styles.rhythmColumn, { zIndex: activeWeekday === index ? 1 : 0 }]}
                >
                  <View style={styles.rhythmBarArea}>
                    {activeWeekday === index && (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rhythmValue,
                          {
                            color: palette.textPrimary,
                            bottom: (hidden ? 55 : Math.max(2, (100 * weekdayTotals[index]) / weekdayPeak)) + 4,
                          },
                        ]}
                      >
                        {currency(weekdayTotals[index], '-', hidden)}
                      </Text>
                    )}
                    <View
                      style={{
                        width: '72%',
                        height: hidden ? 55 : Math.max(2, (100 * weekdayTotals[index]) / weekdayPeak),
                        backgroundColor: palette.expense,
                        opacity: activeWeekday === index ? 1 : 0.55,
                        borderTopLeftRadius: Radius.sm,
                        borderTopRightRadius: Radius.sm,
                      }}
                    />
                  </View>
                  <Text style={{ color: palette.textSecondary }}>{labels[index]}</Text>
                </Pressable>
              ))}
            </View>
          </>
        ) : (
          <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.rhythmInsufficient')}</Text>
        )}
      </SectionCard>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  calendarGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 4, rowGap: 4 },
  calendarHeading: { width: '13.4%', height: 32, alignItems: 'center', justifyContent: 'center' },
  calendarDetail: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: Radius.sm,
  },
  heatLegend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  summaryLabels: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 16 },
  calendarLabel: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rhythmSummary: { flexDirection: 'row', gap: 16 },
  rhythmAmount: { fontSize: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  rhythmChart: { flexDirection: 'row', alignItems: 'flex-end' },
  rhythmColumn: { flex: 1, minHeight: 140, alignItems: 'center', justifyContent: 'flex-end', gap: 6 },
  rhythmBarArea: { height: 100, width: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  calendarPlaceholder: { width: '13.4%', aspectRatio: 1 },
  rhythmValue: {
    position: 'absolute',
    fontSize: 12,
    fontWeight: '600',
    minWidth: 110,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  calendarDay: {
    width: '13.4%',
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
});
