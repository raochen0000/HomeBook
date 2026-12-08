import {
  useCategoryDetail,
  useTransaction,
  type Category,
  type CategoryDetailSort,
  type CategoryLayout,
  type FamilyMember,
  type ReportAnalytics,
  type ReportAnalyticsInput,
} from '@/api';
import { Space, usePalette } from '@/constants/design';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { TrendChart } from '@/features/report/analysis-charts';
import { displayCategoryName, t } from '@/i18n';
import { buildCategoryHierarchy, categoryDescendantIds } from '@/lib/category-hierarchy';
import {
  calendarDayDifference,
  equalPeriodIncomeExpenseSeries,
  incomeExpenseSeries,
  periodRange,
  reportCalendarDayTimestamp,
  reportTrendAverage,
  shiftAnchor,
  type Dimension,
} from '@/lib/report';
import { Button, Host, HStack, Image, Text as SwiftText } from '@expo/ui/swift-ui';
import {
  accessibilityHint,
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  font,
  foregroundColor,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { AnalyticsRange, firstParam, RouteParams } from './route';
import { PageState, SectionCard, useReportCurrency } from './shared';
import { ReportTransactionRow, TransactionLoadState } from './transactions';

export function CategoryDetail({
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
  const [selectedPeriod, setSelectedPeriod] = useState(5);
  const [transactionSort, setTransactionSort] = useState<CategoryDetailSort>('time');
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
  const offset = selectedPeriod - 5;
  const selectedRange =
    dimension === 'custom'
      ? (() => {
          const days = calendarDayDifference(range.start, range.end);
          const start = new Date(range.start);
          start.setDate(start.getDate() + offset * days);
          const end = new Date(start);
          end.setDate(end.getDate() + days);
          return { start, end };
        })()
      : periodRange(dimension, shiftAnchor(dimension, periodRange(dimension, range.start).start, offset));
  const dateKey = (date: Date) =>
    `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  const rowsQ = useCategoryDetail(
    categoryId && allowedIds.length
      ? {
          start: offset === 0 ? input.start : dateKey(selectedRange.start),
          end: offset === 0 ? input.end : dateKey(selectedRange.end),
          historyStart: input.historyStart,
          categoryIds: allowedIds,
          memberIds: input.memberIds,
          type,
          familyId,
          sort: transactionSort,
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
  const firstPage = detailQ.data?.pages[0];
  const rows = rowsQ.data?.pages.flatMap((page) => page.rows) ?? [];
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
  const transactionQ = useTransaction(selectedTransaction?.id);
  const transaction = transactionQ.data && !transactionQ.data.is_deleted ? transactionQ.data : null;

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
                <Text
                  style={[styles.amount, { color: type === 'income' ? palette.amountIncome : palette.amountExpense }]}
                >
                  {currency(row.amount, type === 'income' ? '+' : '-', hidden)}
                </Text>
                <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={14} />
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
  const sortLabel = t(transactionSort === 'time' ? 'report.sortByTime' : 'report.sortByAmount');
  const sortHint = t(transactionSort === 'time' ? 'report.sortSwitchToAmount' : 'report.sortSwitchToTime');
  const sortLabelFont = font({ textStyle: 'footnote' });
  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{name}</Text>
        <Text style={[styles.heroAmount, { color: type === 'income' ? palette.amountIncome : palette.amountExpense }]}>
          {currency(firstPage?.amount ?? 0, type === 'income' ? '+' : '-', hidden)}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>
          {t('report.allCount', { count: firstPage?.count ?? 0 })}
        </Text>
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.catTrend', { name })}</Text>
        <TrendChart
          series={trend}
          metric={type}
          hidden={hidden}
          currentPeriod={false}
          onSelect={setSelectedPeriod}
          average={reportTrendAverage(trend.map((item) => item[type])).average}
        />
      </SectionCard>
      <SectionCard>
        <View style={styles.sectionHeader}>
          <Text style={[styles.cardTitle, styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
            {t('report.detailTxns')}
          </Text>
          <Host matchContents>
            <Button
              onPress={() => setTransactionSort((current) => (current === 'time' ? 'amount' : 'time'))}
              modifiers={[
                buttonStyle('glass'),
                buttonBorderShape('capsule'),
                tint(palette.accent),
                accessibilityLabel(sortLabel),
                accessibilityHint(sortHint),
              ]}
            >
              <HStack alignment="center" spacing={Space[2]}>
                <Image systemName="arrow.up.arrow.down" color={palette.accent} modifiers={[sortLabelFont]} />
                <SwiftText modifiers={[sortLabelFont, foregroundColor(palette.accent)]}>{sortLabel}</SwiftText>
              </HStack>
            </Button>
          </Host>
        </View>
        {!rowsQ.data && (rowsQ.isLoading || rowsQ.isError || rowsQ.fetchStatus === 'paused') ? (
          <PageState loading={rowsQ.isLoading} error={!rowsQ.isLoading} onRetry={() => void rowsQ.refetch()} />
        ) : rows.length === 0 ? (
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
            return (
              <View key={row.id}>
                <ReportTransactionRow
                  item={row}
                  category={rowCategory}
                  hierarchy={hierarchy}
                  categoryName={categoryName}
                  member={member}
                  type={type}
                  timeZone={timeZone}
                  hidden={hidden}
                  onPress={() => setSelectedTransaction(row)}
                />
                {selectedTransaction?.id === row.id && !transaction ? (
                  <TransactionLoadState query={transactionQ} />
                ) : null}
              </View>
            );
          })
        )}
        {rowsQ.hasNextPage ? (
          <Pressable
            accessibilityRole="button"
            disabled={rowsQ.isFetchingNextPage}
            onPress={() => void rowsQ.fetchNextPage()}
            style={styles.loadMore}
          >
            <Text style={{ color: palette.accent }}>
              {t(
                rowsQ.isFetchingNextPage
                  ? 'common.loadingMore'
                  : rowsQ.isFetchNextPageError
                    ? 'common.retry'
                    : 'common.loadMore',
              )}
            </Text>
          </Pressable>
        ) : null}
      </SectionCard>
      <TransactionDetailSheet
        visible={!!selectedTransaction && !!transaction}
        transaction={transaction}
        hidden={hidden}
        onClose={() => setSelectedTransaction(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  eyebrow: { fontSize: 13, lineHeight: 18 },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  categoryRow: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  categoryName: { flex: 1, fontSize: 16, lineHeight: 22 },
  loadMore: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
