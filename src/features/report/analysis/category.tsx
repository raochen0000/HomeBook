import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { type Category, type ReportAnalytics } from '@/api';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { Donut } from '@/features/report/donut';
import { displayCategoryName, i18n, t } from '@/i18n';
import { categoryColorKey, categorySwatchColor } from '@/lib/category-style';
import type { DisplayCategory } from './route';
import { SectionCard, useReportCurrency } from './shared';

export function categoriesFor(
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
      color: categorySwatchColor(colors, categoryColorKey(storedName, scope, category?.color_key)),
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
  const chartRows = rows;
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
              <Text style={[styles.expenseMixFocusAmount, { color: palette.amountExpense }]}>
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
          <SymbolView name="chart.pie" tintColor={palette.iconMuted} size={34} />
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        </View>
      )}
    </SectionCard>
  );
}

export function CategoryAnalysis({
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
              <SymbolView name="chart.pie" tintColor={palette.iconMuted} size={34} />
              <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicIncome')}</Text>
            </View>
          ) : (
            <View style={styles.donutRow}>
              <Donut
                slices={hidden ? [] : rows.map((row) => ({ value: row.amount, color: row.color }))}
                size={152}
                strokeWidth={24}
                trackColor={palette.base}
                accessibilityLabel={t('report.incomeStructure')}
                onSlicePress={hidden ? undefined : (index) => setSelectedId(rows[index]?.id ?? null)}
              />
              <View style={styles.donutSummary}>
                {selected ? (
                  <>
                    <Text style={[styles.donutSummaryValue, { color: palette.textPrimary }]}>
                      {formatShare(selected.amount)}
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
          </View>
          {rows.map((row) => (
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
              <Text style={[styles.categoryPercent, { color: palette.textSecondary }]}>{formatShare(row.amount)}</Text>
              <Text
                style={[styles.amount, { color: scope === 'income' ? palette.amountIncome : palette.amountExpense }]}
              >
                {currency(row.amount, scope === 'income' ? '+' : '-', hidden)}
              </Text>
              <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={14} />
            </Pressable>
          ))}
        </SectionCard>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  chartEmpty: { minHeight: 150, justifyContent: 'center', alignItems: 'center', gap: Space[2] },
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
});
