import { useFamilyCurrency } from '@/features/family/currency-context';
import { SymbolView } from 'expo-symbols';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Svg, { Circle, Polyline } from 'react-native-svg';
import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette } from '@/constants/design';
import { Donut } from '@/features/report/donut';
import { i18n, t, useLocalePreference } from '@/i18n';
import { maskAmount } from '@/lib/format';
import type { CatSlice, CategoryDetail, DisplayCatSlice } from './types';

const EXPENSE_CATEGORY_TOP_COUNT = 5;
export const EXPENSE_CATEGORY_OTHER_ID = '__other__';

function buildExpenseCategoryRows(categories: CatSlice[], otherColor: string): DisplayCatSlice[] {
  if (categories.length <= EXPENSE_CATEGORY_TOP_COUNT) return categories;
  const top = categories.slice(0, EXPENSE_CATEGORY_TOP_COUNT);
  const rest = categories.slice(EXPENSE_CATEGORY_TOP_COUNT);
  const otherAmount = rest.reduce((sum, item) => sum + item.amount, 0);
  if (otherAmount <= 0) return top;
  return [
    ...top,
    {
      id: EXPENSE_CATEGORY_OTHER_ID,
      name: t('common.other'),
      amount: otherAmount,
      color: otherColor,
      symbol: 'ellipsis.circle',
      categoryIds: rest.map((item) => item.id),
    },
  ];
}

export function MonthlyCategoryCard({
  categories,
  total,
  palette,
  hidden,
  type,
  onOpenAnalysis,
  onOpenDetail,
  emptyText = t('report.emptyMonthExpense'),
  headerAccessory,
}: {
  categories: CatSlice[];
  total: number;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  type: 'income' | 'expense';
  onOpenAnalysis: () => void;
  onOpenDetail: (detail: CategoryDetail) => void;
  emptyText?: string;
  headerAccessory?: ReactNode;
}) {
  const { formatAmount } = useFamilyCurrency();
  const title = t(type === 'income' ? 'report.incomeStructure' : 'report.expenseMix');
  const sign = type === 'income' ? '+' : '-';
  const { locale } = useLocalePreference();
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [pressed, setPressed] = useState(false);
  const pressFeedback = { onPressIn: () => setPressed(true), onPressOut: () => setPressed(false) };
  const rows = useMemo(() => {
    void locale;
    return buildExpenseCategoryRows(categories, palette.textHint);
  }, [categories, palette.textHint, locale]);
  const sum = rows.reduce((value, row) => value + row.amount, 0);
  const points = rows.map((row, index) => {
    const preceding = rows.slice(0, index).reduce((value, item) => value + item.amount, 0);
    const angle = -Math.PI / 2 + (sum > 0 ? (preceding / sum) * Math.PI * 2 : 0);
    const sweep = sum > 0 ? (row.amount / sum) * Math.PI * 2 : 0;
    const middle = angle + sweep / 2;
    return { row, x: Math.cos(middle), y: Math.sin(middle) };
  });
  const left = points.filter((point) => point.x < 0).sort((a, b) => a.y - b.y);
  const right = points.filter((point) => point.x >= 0).sort((a, b) => a.y - b.y);
  // Slices close to twelve or six o'clock can be labeled on either side.
  // Moving only these avoids leaders crossing the ring when balancing the columns.
  const longer = left.length > right.length ? left : right;
  const shorter = longer === left ? right : left;
  while (longer.length - shorter.length > 1) {
    const candidates = longer.filter((point) => Math.abs(point.x) < 0.3);
    if (!candidates.length) break;
    const candidate = candidates.reduce((best, point) => (Math.abs(point.x) < Math.abs(best.x) ? point : best));
    longer.splice(longer.indexOf(candidate), 1);
    shorter.push(candidate);
    shorter.sort((a, b) => a.y - b.y);
  }
  const slot = 54 * fontScale;
  const height = Math.max(204, Math.max(left.length, right.length) * slot);
  const donutSize = Math.min(104, Math.max(80, width - 228));
  const cx = width / 2;
  const cy = height / 2;
  const placeLabels = (sidePoints: typeof points, side: number) => {
    if (!sidePoints.length) return [];
    const midpoint = (sidePoints.length - 1) / 2;
    const desiredCenter =
      sidePoints.reduce((sum, point, index) => sum + cy + (point.y * donutSize) / 2 - (index - midpoint) * slot, 0) /
      sidePoints.length;
    const margin = midpoint * slot + slot / 2;
    const center = Math.max(margin, Math.min(height - margin, desiredCenter));
    return sidePoints.map((point, index) => ({
      ...point,
      side,
      targetY: center + (index - midpoint) * slot,
    }));
  };
  const labels = [...placeLabels(left, -1), ...placeLabels(right, 1)];
  const fallback =
    fontScale > 1.2 ||
    width < 300 ||
    hidden ||
    rows.some((row) => row.name.length > 6 || formatAmount(row.amount, sign).length > 12);
  const openCategory = (category: DisplayCatSlice) =>
    onOpenDetail({
      id: category.id,
      name: category.name,
      categoryIds: category.categoryIds,
    });
  const percentFor = (amount: number) =>
    new Intl.NumberFormat(i18n.language, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }).format(total > 0 ? (amount / total) * 100 : 0);
  const label = (category: DisplayCatSlice) => {
    const percent = percentFor(category.amount);
    return t(type === 'income' ? 'report.incomeCatShareA11y' : 'report.catShareA11y', {
      name: category.name,
      pct: hidden ? '****' : percent,
      amount: maskAmount(formatAmount(category.amount, sign), hidden),
    });
  };
  return (
    <View style={[styles.card, { backgroundColor: palette.card, opacity: pressed ? 0.65 : 1 }]}>
      <Pressable {...pressFeedback} accessible={false} onPress={onOpenAnalysis} style={StyleSheet.absoluteFill} />
      <Pressable
        {...pressFeedback}
        accessibilityRole="button"
        accessibilityLabel={t(type === 'income' ? 'report.incomeMixA11y' : 'report.mixA11y', {
          total: maskAmount(formatAmount(total, ''), hidden),
          count: categories.length,
        })}
        accessibilityHint={t('report.viewDetails')}
        onPress={onOpenAnalysis}
        style={[styles.cardHeaderRow, headerAccessory != null ? { marginBottom: Space[4] } : undefined]}
      >
        <Text
          accessibilityRole="header"
          style={[
            styles.expenseMixTitle,
            headerAccessory != null ? { fontSize: 16 } : undefined,
            { color: palette.textPrimary },
          ]}
        >
          {title}
        </Text>
        {headerAccessory != null ? (
          <Text style={[styles.expenseMixTotal, { color: palette.textPrimary }]}>
            {t('report.expenseMixTotal', { amount: maskAmount(formatAmount(total, ''), hidden) })}
          </Text>
        ) : (
          <ThemedText style={[styles.expenseMixTotal, { color: palette.textPrimary }]}>
            {t('report.expenseMixTotal', { amount: maskAmount(formatAmount(total, ''), hidden) })}
          </ThemedText>
        )}
      </Pressable>
      {headerAccessory}
      {categories.length === 0 ? (
        <Pressable {...pressFeedback} onPress={onOpenAnalysis} style={styles.emptyBox} accessibilityRole="button">
          <SymbolView name="chart.pie" tintColor={palette.iconMuted} size={40} />
          <ThemedText style={{ color: palette.textSecondary }}>{emptyText}</ThemedText>
        </Pressable>
      ) : (
        <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.monthlyCategoryBody}>
          {fallback ? (
            <>
              <Donut
                slices={hidden ? [] : rows.map((row) => ({ value: row.amount, color: row.color }))}
                size={140}
                strokeWidth={22}
                segmentGap={type === 'income' ? 2 : 0}
                trackColor={palette.base}
                accessibilityLabel={title}
              />
              <View style={styles.monthlyCategoryList}>
                {rows.map((row) => (
                  <Pressable
                    key={row.id}
                    {...pressFeedback}
                    accessibilityRole="button"
                    accessibilityLabel={label(row)}
                    onPress={() => openCategory(row)}
                    style={styles.monthlyCategoryRow}
                  >
                    <View style={styles.monthlyCategoryLabel}>
                      <View style={[styles.categoryColorDot, { backgroundColor: row.color }]} />
                      <ThemedText style={[styles.monthlyCategoryName, { color: palette.textPrimary }]}>
                        {row.name}
                      </ThemedText>
                    </View>
                    <ThemedText style={[styles.monthlyCategoryPercent, { color: palette.textSecondary }]}>
                      {hidden ? '****' : `${percentFor(row.amount)}%`}
                    </ThemedText>
                    <ThemedText style={[styles.monthlyCategoryAmount, { color: palette.textPrimary }]}>
                      {maskAmount(formatAmount(row.amount, sign), hidden)}
                    </ThemedText>
                  </Pressable>
                ))}
              </View>
            </>
          ) : (
            <View style={{ width, height }}>
              <View style={{ position: 'absolute', left: cx - donutSize / 2, top: cy - donutSize / 2 }}>
                <Donut
                  slices={rows.map((row) => ({ value: row.amount, color: row.color }))}
                  size={donutSize}
                  strokeWidth={20}
                  segmentGap={type === 'income' ? 2 : 0}
                  trackColor={palette.base}
                  accessibilityLabel={title}
                />
              </View>
              <Svg width={width} height={height} style={StyleSheet.absoluteFill} pointerEvents="none">
                {labels.map(({ row, x, y, side, targetY }) => {
                  const startX = cx + x * (donutSize / 2 - 2);
                  const startY = cy + y * (donutSize / 2 - 2);
                  const radialX = cx + x * (donutSize / 2 + 7);
                  const radialY = cy + y * (donutSize / 2 + 7);
                  const endX = cx + side * (donutSize / 2 + 14);
                  const elbowX = endX - side * 6;
                  const crossesTopOrBottom = x * side < 0;
                  const points = crossesTopOrBottom
                    ? `${startX},${startY} ${radialX},${radialY} ${elbowX},${targetY} ${endX},${targetY}`
                    : `${startX},${startY} ${elbowX},${targetY} ${endX},${targetY}`;
                  return (
                    <Fragment key={row.id}>
                      <Polyline
                        points={points}
                        fill="none"
                        stroke={palette.textHint}
                        strokeWidth={1}
                        strokeLinejoin="round"
                      />
                      <Circle cx={startX} cy={startY} r={3} fill={row.color} stroke={palette.card} strokeWidth={2} />
                    </Fragment>
                  );
                })}
              </Svg>
              {labels.map(({ row, side, targetY }) => {
                const top = targetY - slot / 2;
                return (
                  <Pressable
                    key={row.id}
                    {...pressFeedback}
                    accessibilityRole="button"
                    accessibilityLabel={label(row)}
                    onPress={() => openCategory(row)}
                    style={{
                      position: 'absolute',
                      top,
                      left: side < 0 ? 0 : cx + donutSize / 2 + 17,
                      width: Math.max(0, cx - donutSize / 2 - 17),
                      minHeight: slot,
                      justifyContent: 'center',
                    }}
                  >
                    <View
                      style={{
                        flexDirection: side < 0 ? 'row-reverse' : 'row',
                        alignItems: 'center',
                        justifyContent: side < 0 ? 'flex-start' : 'flex-start',
                        gap: 4,
                      }}
                    >
                      <View style={[styles.categoryColorDot, { backgroundColor: row.color }]} />
                      <Text
                        style={{ color: palette.textPrimary, fontSize: 11, fontWeight: '600', flexShrink: 1 }}
                        numberOfLines={2}
                      >
                        {side < 0 ? (
                          <>
                            <Text style={{ color: palette.textSecondary }}>{percentFor(row.amount)}%</Text> {row.name}
                          </>
                        ) : (
                          <>
                            {row.name} <Text style={{ color: palette.textSecondary }}>{percentFor(row.amount)}%</Text>
                          </>
                        )}
                      </Text>
                    </View>
                    <Text
                      style={{
                        color: palette.textPrimary,
                        fontSize: 12,
                        fontWeight: '600',
                        fontVariant: ['tabular-nums'],
                        marginLeft: side < 0 ? 0 : 12,
                        marginRight: side < 0 ? 12 : 0,
                        textAlign: side < 0 ? 'right' : 'left',
                      }}
                    >
                      {formatAmount(row.amount, sign)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4] },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  expenseMixTitle: { fontSize: 17, fontWeight: '600' },
  expenseMixTotal: {
    flexShrink: 1,
    textAlign: 'right',
    fontSize: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  monthlyCategoryBody: { alignSelf: 'stretch', alignItems: 'center', gap: Space[3], paddingTop: Space[3] },
  monthlyCategoryList: { alignSelf: 'stretch', gap: 0 },
  monthlyCategoryRow: {
    minHeight: 36,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    paddingVertical: 0,
  },
  monthlyCategoryLabel: {
    flex: 4,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
  },
  categoryColorDot: { width: 8, height: 8, borderRadius: Radius.full },
  monthlyCategoryName: { flex: 1, minWidth: 0, fontSize: 14, fontWeight: '500' },
  monthlyCategoryPercent: {
    flex: 2,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  monthlyCategoryAmount: {
    flex: 3.5,
    fontSize: 13,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'right',
  },
  emptyBox: { alignItems: 'center', justifyContent: 'center', gap: Space[2], paddingVertical: Space[6] },
});
