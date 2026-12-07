import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useAccountingPrefs,
  useAllCategories,
  useCategoryLayout,
  useFamilyMembers,
  useMyFamily,
  useReportExpenseRanking,
  useReportExpenseRankingSummary,
  useTransaction,
  type Category,
  type ReportAnalytics,
} from '@/api';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { displayCategoryName, i18n, t, useLocalePreference } from '@/i18n';
import { categorySwatchColor, categorySymbol } from '@/lib/category-style';
import { buildCategoryHierarchy, displayedCategoryColorKey } from '@/lib/category-hierarchy';
import { maskAmount } from '@/lib/format';
import { RouteParams, firstParam, routeInput } from './route';
import { PageState, SectionCard, useReportCurrency } from './shared';
import { ReportTransactionRow, TransactionLoadState } from './transactions';

export function TopExpensesAnalysis() {
  const currency = useReportCurrency();
  useLocalePreference();
  const params = useLocalSearchParams<'/report/[view]', RouteParams>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = usePalette();
  const familyQ = useMyFamily();
  const categoriesQ = useAllCategories();
  const layoutQ = useCategoryLayout();
  const membersQ = useFamilyMembers();
  const prefsQ = useAccountingPrefs();
  const hidden = prefsQ.data?.amount_privacy ?? true;
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const transactionQ = useTransaction(selectedId);
  const transaction = transactionQ.data && !transactionQ.data.is_deleted ? transactionQ.data : null;
  const input = routeInput(params);
  const family = familyQ.data;
  const fullRanking = firstParam(params, 'ranking') === 'all';
  const groupId = firstParam(params, 'rankingCategory');
  const overview = !fullRanking && !groupId;
  const rankingScope =
    input && input.start < input.end && family
      ? {
          start: input.start,
          end: input.end,
          memberIds: input.memberIds,
          categoryIds: input.categoryIds,
          familyId: family.id,
        }
      : null;
  const summaryQ = useReportExpenseRankingSummary(fullRanking ? null : rankingScope);
  const summary = summaryQ.data;
  const group = summary?.groups.find((entry) => entry.categoryId === groupId);
  const boundary = summary?.top.at(-1);
  const rankingQ = useReportExpenseRanking(
    rankingScope && family && (fullRanking || (group && boundary))
      ? {
          ...rankingScope,
          timeZone: family.timezone,
          ...(group && boundary
            ? {
                categoryIds: [group.categoryId],
                startAfter: { id: boundary.id, occurredAt: boundary.occurredAt, amount: boundary.amount },
              }
            : {}),
        }
      : null,
  );
  const rankedRows = useMemo(() => {
    const ranked = new Map(
      (rankingQ.data?.pages ?? []).flatMap((page) => page.rows.map((item) => [item.id, item] as const)),
    );
    return [...ranked.values()];
  }, [rankingQ.data]);
  const categoriesById = useMemo(
    () => new Map(categoriesQ.data?.map((category) => [category.id, category])),
    [categoriesQ.data],
  );
  const hierarchy = useMemo(
    () => buildCategoryHierarchy(categoriesQ.data ?? [], layoutQ.data ?? []),
    [categoriesQ.data, layoutQ.data],
  );
  const shortDate = new Intl.DateTimeFormat(i18n.language, {
    month: 'numeric',
    day: 'numeric',
    timeZone: family?.timezone,
  });
  const listing = fullRanking || !!group;
  const rows = overview ? (summary?.top ?? []) : rankedRows;
  const restCount = summary ? summary.totalCount - summary.top.length : 0;
  const available =
    !!categoriesQ.data && (!groupId || (!!membersQ.data && !!layoutQ.data)) && (listing ? !!rankingQ.data : !!summary);

  const openRanking = (next: { ranking: 'all' } | { rankingCategory: string }) =>
    router.push({ pathname: '/report/[view]', params: { ...params, ...next } });
  const openAllRanking = () => openRanking({ ranking: 'all' });
  const retry = () => {
    if (!family) void familyQ.refetch();
    if (!categoriesQ.data) void categoriesQ.refetch();
    if (groupId && !membersQ.data) void membersQ.refetch();
    if (groupId && !layoutQ.data) void layoutQ.refetch();
    if (rankingScope && !fullRanking && (!summary || summaryQ.isError)) void summaryQ.refetch();
    if (rankingScope && listing && (!rankingQ.data || rankingQ.isError)) void rankingQ.refetch();
  };
  const loadNextPage = () => {
    if (rankingQ.hasNextPage && rankingQ.fetchStatus === 'idle') {
      void rankingQ.fetchNextPage({ cancelRefetch: false });
    }
  };

  if (!available) {
    const error =
      !input ||
      input.start >= input.end ||
      (!family && (familyQ.isError || familyQ.fetchStatus === 'paused' || familyQ.isSuccess)) ||
      (!categoriesQ.data && (categoriesQ.isError || categoriesQ.fetchStatus === 'paused')) ||
      (!!groupId && !membersQ.data && (membersQ.isError || membersQ.fetchStatus === 'paused')) ||
      (!!groupId && !layoutQ.data && (layoutQ.isError || layoutQ.fetchStatus === 'paused')) ||
      (!fullRanking && !summary && (summaryQ.isError || summaryQ.fetchStatus === 'paused')) ||
      (listing && !rankingQ.data && (rankingQ.isError || rankingQ.fetchStatus === 'paused'));
    return (
      <View style={[styles.flex, { backgroundColor: palette.base }]}>
        <PageState loading={!error} error={error} onRetry={retry} />
        {overview && rankingScope && error ? (
          <Pressable accessibilityRole="button" onPress={openAllRanking} style={styles.loadMore}>
            <Text style={{ color: palette.link }}>{t('report.viewFullExpenseRanking')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <>
      <FlatList
        data={rows}
        keyExtractor={(item) => item.id}
        style={{ backgroundColor: palette.base }}
        contentContainerStyle={[
          styles.expenseList,
          { paddingBottom: (Platform.OS === 'ios' ? 0 : insets.bottom) + Space[3] },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        bounces={false}
        onEndReached={listing && !rankingQ.isFetchNextPageError ? loadNextPage : undefined}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <>
            {summaryQ.isRefetchError || rankingQ.isRefetchError ? (
              <Pressable
                accessibilityRole="button"
                onPress={retry}
                style={[styles.inlineNotice, { backgroundColor: palette.card, marginBottom: Space[3] }]}
              >
                <Text style={{ color: palette.textSecondary }}>{t('report.refreshFailedCached')}</Text>
                <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
              </Pressable>
            ) : null}
            {overview && summary && rows.length > 0 ? (
              <ExpenseRankingSummary summary={summary} hidden={hidden} />
            ) : null}
            {rows.length > 0 && !group ? (
              <View style={[styles.expenseListHeader, { backgroundColor: palette.card }]}>
                <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
                  {overview ? t('report.expenseRankingHighlights') : t('report.topExpensesRanking')}
                </Text>
                {overview && restCount > 0 ? (
                  <Pressable accessibilityRole="button" onPress={openAllRanking} style={styles.textAction}>
                    <Text style={{ color: palette.link, flexShrink: 1 }}>{t('report.viewFullExpenseRanking')}</Text>
                    <SymbolView name="chevron.right" tintColor={palette.accent} size={12} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </>
        }
        ListEmptyComponent={
          <SectionCard>
            <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
          </SectionCard>
        }
        renderItem={({ item, index }) => {
          const category = categoriesById.get(item.categoryId);
          const categoryName = expenseCategoryName(category);
          const date = shortDate.format(new Date(item.occurredAt));
          const amount = currency(item.amount, '-', hidden);
          const title = item.note?.trim() || categoryName;
          const detail = title === categoryName ? date : `${categoryName} · ${date}`;
          if (group) {
            const recorderId = 'recorderId' in item ? item.recorderId : null;
            const member = membersQ.data?.find((person) => person.id === recorderId);
            const rowCategoryName =
              (hierarchy.childrenByParent.get(item.categoryId)?.length ?? 0) > 0
                ? t('category.unspecified')
                : categoryName;
            return (
              <View
                style={{
                  backgroundColor: palette.card,
                  ...(index === 0
                    ? { marginTop: Space[3], borderTopLeftRadius: Radius.lg, borderTopRightRadius: Radius.lg }
                    : {}),
                }}
              >
                <ReportTransactionRow
                  item={item}
                  category={category}
                  hierarchy={hierarchy}
                  categoryName={rowCategoryName}
                  member={member}
                  type="expense"
                  timeZone={family?.timezone}
                  hidden={hidden}
                  style={styles.topExpenseDetailRow}
                />
              </View>
            );
          }
          return (
            <View style={{ backgroundColor: palette.card }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={[group ? null : index + 1, title, detail, amount].filter(Boolean).join(' · ')}
                onPress={() => setSelectedId(item.id)}
                style={({ pressed }) => [
                  styles.topExpenseRow,
                  { backgroundColor: palette.card, borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
                ]}
              >
                {group ? null : <Text style={[styles.topRank, { color: palette.textSecondary }]}>{index + 1}</Text>}
                <ExpenseRankingCategoryIcon category={category} hierarchy={hierarchy} />
                <View style={styles.expenseRankingRowHeader}>
                  <View style={styles.expenseRankingName}>
                    <Text style={[styles.expenseRankingTitle, { color: palette.textPrimary }]}>{title}</Text>
                    <Text style={[styles.caption, { color: palette.textSecondary }]}>{detail}</Text>
                  </View>
                  <Text style={[styles.amount, { color: palette.textPrimary }]}>{amount}</Text>
                </View>
                <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={13} />
              </Pressable>
              {selectedId === item.id && !transaction ? <TransactionLoadState query={transactionQ} /> : null}
            </View>
          );
        }}
        ListFooterComponent={
          rows.length > 0 ? (
            <View style={[styles.expenseListFooter, { backgroundColor: palette.card }]}>
              {overview && summary && restCount > 0 ? (
                <>
                  <View style={[styles.expenseRestHeader, { backgroundColor: palette.base }]}>
                    <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
                      {t('report.expenseRankingRemainingCount', { count: restCount })}
                    </Text>
                  </View>
                  {summary.groups.map((entry) => {
                    const category = categoriesById.get(entry.categoryId);
                    return (
                      <Pressable
                        key={entry.categoryId}
                        accessibilityRole="button"
                        onPress={() => openRanking({ rankingCategory: entry.categoryId })}
                        style={({ pressed }) => [
                          styles.topExpenseRow,
                          { borderBottomColor: palette.separator, opacity: pressed ? 0.68 : 1 },
                        ]}
                      >
                        <ExpenseRankingCategoryIcon category={category} hierarchy={hierarchy} />
                        <View style={styles.expenseRankingRowHeader}>
                          <View style={styles.expenseRankingName}>
                            <Text style={[styles.expenseRankingTitle, { color: palette.textPrimary }]}>
                              {expenseCategoryName(category)}
                            </Text>
                            <Text style={[styles.caption, { color: palette.textSecondary }]}>
                              {t('report.countWithUnit', { count: entry.count })}
                            </Text>
                          </View>
                          <Text style={[styles.amount, { color: palette.textPrimary }]}>
                            {currency(entry.amount, '-', hidden)}
                          </Text>
                        </View>
                        <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={13} />
                      </Pressable>
                    );
                  })}
                </>
              ) : null}
              {listing && rankingQ.hasNextPage ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={rankingQ.fetchStatus !== 'idle'}
                  onPress={loadNextPage}
                  style={styles.loadMore}
                >
                  <Text style={{ color: rankingQ.fetchStatus === 'idle' ? palette.accent : palette.textSecondary }}>
                    {rankingQ.fetchStatus === 'paused'
                      ? t('common.connectForMore')
                      : rankingQ.isFetchingNextPage
                        ? t('common.loadingMore')
                        : rankingQ.isFetchNextPageError
                          ? t('common.retry')
                          : t('common.loadMore')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : undefined
        }
      />
      <TransactionDetailSheet
        visible={!!selectedId && !!transaction}
        transaction={transaction}
        hidden={hidden}
        onClose={() => setSelectedId(null)}
      />
    </>
  );
}

function ExpenseRankingSummary({
  summary: { top, totalCount, totalAmount },
  hidden,
}: {
  summary: { top: ReportAnalytics['topExpenses']; totalCount: number; totalAmount: number };
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const topTotal = top.reduce((sum, item) => sum + item.amount, 0);
  const remainingCount = totalCount - top.length;
  const share = totalAmount > 0 ? Math.min(1, topTotal / totalAmount) : 0;
  const formatter = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });
  const shareLabel = share > 0 && share < 0.001 ? `<${formatter.format(0.001)}` : formatter.format(share);
  return (
    <View style={[styles.expenseRankingSummary, { backgroundColor: palette.card }]}>
      <Text accessibilityRole="header" style={[styles.cardTitle, { color: palette.textPrimary }]}>
        {t('report.expenseRankingDistribution')}
      </Text>
      <Text style={[styles.heroAmount, { color: hidden ? palette.textSecondary : palette.accent }]}>
        {maskAmount(shareLabel, hidden)}
      </Text>
      <Text style={[styles.caption, { color: palette.textSecondary }]}>
        {t('report.expenseRankingShare', { count: top.length })}
      </Text>
      <View style={[styles.expenseRankingShareTrack, { backgroundColor: palette.base }]}>
        {hidden ? null : (
          <View style={[styles.barFill, { width: `${share * 100}%`, backgroundColor: palette.accent }]} />
        )}
      </View>
      <View style={styles.expenseRankingShareLabels}>
        <View style={styles.expenseRankingShareLabel}>
          <View style={[styles.colorDot, { backgroundColor: palette.accent }]} />
          <Text style={[styles.caption, { color: palette.textPrimary, flexShrink: 1 }]}>
            {t('report.expenseRankingTopCount', { count: top.length })} · {currency(topTotal, '', hidden)}
          </Text>
        </View>
        {remainingCount > 0 ? (
          <View style={styles.expenseRankingShareLabel}>
            <View style={[styles.colorDot, { backgroundColor: palette.textHint }]} />
            <Text style={[styles.caption, { color: palette.textPrimary, flexShrink: 1 }]}>
              {t('report.expenseRankingRestCount', { count: remainingCount })} ·{' '}
              {currency(totalAmount - topTotal, '', hidden)}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function ExpenseRankingCategoryIcon({
  category,
  hierarchy,
}: {
  category: Category | undefined;
  hierarchy: ReturnType<typeof buildCategoryHierarchy>;
}) {
  const colors = useCategoryColors();
  const color = categorySwatchColor(
    colors,
    displayedCategoryColorKey(category?.id, hierarchy, { name: category?.name ?? '', type: 'expense' }),
  );
  return (
    <View style={[styles.expenseRankingIcon, { backgroundColor: `${color}20` }]}>
      <Image
        source={`sf:${categorySymbol(category?.icon ?? null, 'expense')}`}
        tintColor={color}
        style={{ width: 18, height: 18 }}
      />
    </View>
  );
}

function expenseCategoryName(category: Category | undefined): string {
  return category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized');
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amount: { fontSize: 15, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  textAction: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 2 },
  colorDot: { width: 9, height: 9, borderRadius: Radius.full },
  expenseList: { padding: Space[4] },
  expenseRankingSummary: { padding: Space[4], gap: Space[2], borderRadius: Radius.lg },
  expenseRankingShareTrack: { height: 14, borderRadius: Radius.full, overflow: 'hidden', marginTop: Space[2] },
  expenseRankingShareLabels: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: Space[2] },
  expenseRankingShareLabel: { flexDirection: 'row', alignItems: 'center', flexShrink: 1, gap: Space[1] },
  expenseListHeader: {
    marginTop: Space[3],
    minHeight: 54,
    paddingHorizontal: Space[4],
    paddingVertical: Space[1],
    borderTopLeftRadius: Radius.lg,
    borderTopRightRadius: Radius.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: Space[2],
  },
  expenseListFooter: {
    paddingBottom: Space[2],
    borderBottomLeftRadius: Radius.lg,
    borderBottomRightRadius: Radius.lg,
  },
  expenseRestHeader: {
    marginHorizontal: Space[3],
    marginVertical: Space[2],
    padding: Space[2],
    borderRadius: Radius.sm,
  },
  expenseRankingRowHeader: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Space[2] },
  expenseRankingName: { minWidth: 84, flexBasis: 84, flexGrow: 1 },
  expenseRankingTitle: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  expenseRankingIcon: {
    width: 30,
    height: 30,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topExpenseRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
    paddingHorizontal: Space[4],
    paddingVertical: Space[2],
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  topRank: { minWidth: 20, textAlign: 'center', fontSize: 16, fontWeight: '600', fontVariant: ['tabular-nums'] },
  barFill: { height: '100%', borderRadius: Radius.full },
  topExpenseDetailRow: { marginHorizontal: Space[4] },
  loadMore: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  inlineNotice: {
    minHeight: 44,
    borderRadius: Radius.md,
    paddingHorizontal: Space[3],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
