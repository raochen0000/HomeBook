import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type Category, type ReportAnalytics } from '@/api';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { displayCategoryName, i18n, t } from '@/i18n';
import { categoryColorKey, categorySwatchColor } from '@/lib/category-style';
import { signForNet } from '@/lib/format';
import { addDays } from '@/lib/local-date';
import { reportComparisonRangeLabel } from '@/lib/report-presentation';
import { categoryChanges } from '@/lib/report';
import type { ComparisonRanges } from './route';
import { SectionCard, useReportCurrency } from './shared';

export function CategoryChangeAnalysis({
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
        color: categorySwatchColor(colors, categoryColorKey(storedName, 'expense', category?.color_key)),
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
    difference > 0 ? palette.amountExpense : difference < 0 ? palette.amountIncome : palette.textSecondary;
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
                <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={13} />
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

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  colorDot: { width: 9, height: 9, borderRadius: Radius.full },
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
});
