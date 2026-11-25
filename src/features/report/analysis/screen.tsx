import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  useAccountingPrefs,
  useAllCategories,
  useCategoryLayout,
  useFamilyMembers,
  useMyFamily,
  useReportAnalytics,
  type ReportAnalyticsInput,
} from '@/api';
import { Radius, Space, usePalette } from '@/constants/design';
import { t, useLocalePreference } from '@/i18n';
import { calendarDateInTimeZone } from '@/lib/format';
import { addDays, localDateKey as dateKey } from '@/lib/local-date';
import {
  AnalyticsRange,
  EMPTY_INPUT,
  ReportAnalysisView,
  RouteParams,
  comparisonRanges,
  dimensionFromParam,
  firstParam,
  idParams,
  parseDateKey,
  routeInput,
  scopeFromParam,
} from './route';
import { PageState } from './shared';
import { TrendAnalysis } from './trend';
import { CategoryAnalysis } from './category';
import { ComparisonAnalysis } from './comparison';
import { CategoryChangeAnalysis } from './category-change';
import { TopExpensesAnalysis } from './top-expenses';
import { BalanceAnalysis } from './balance';
import { MemberAnalysis } from './member';
import { RhythmAnalysis } from './rhythm';
import { InsightsAnalysis } from './insights';
import { CategoryDetail } from './category-detail';

export function ReportAnalysisScreen({ view }: { view: ReportAnalysisView }) {
  return view === 'top-expenses' ? <TopExpensesAnalysis /> : <ReportTopicAnalysisScreen view={view} />;
}

function ReportTopicAnalysisScreen({ view }: { view: Exclude<ReportAnalysisView, 'top-expenses'> }) {
  useLocalePreference();
  const insets = useSafeAreaInsets();
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollY = useRef(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);
  const rawParams = useLocalSearchParams<'/report/[view]', RouteParams>();
  const palette = usePalette();
  const router = useRouter();
  const familyQ = useMyFamily();
  const categoriesQ = useAllCategories();
  const layoutQ = useCategoryLayout();
  const membersQ = useFamilyMembers();
  const prefsQ = useAccountingPrefs();
  const input = useMemo(() => routeInput(rawParams), [rawParams]);
  const comparison = useMemo(() => comparisonRanges(rawParams), [rawParams]);
  const scope = scopeFromParam(firstParam(rawParams, 'scope'));
  const dimension = dimensionFromParam(firstParam(rawParams, 'dimension'));
  const selectedType = firstParam(rawParams, 'type') === 'income' ? 'income' : 'expense';
  const range = useMemo<AnalyticsRange | null>(() => {
    const start = parseDateKey(input?.start);
    const routeEnd = parseDateKey(firstParam(rawParams, 'rangeEnd'));
    const queriedEnd = parseDateKey(input?.end);
    if (!start || !queriedEnd) return null;
    const end = routeEnd && routeEnd > start ? routeEnd : queriedEnd;
    return end > start ? { start, end } : { start, end: addDays(start, 1) };
  }, [input?.start, input?.end, rawParams]);
  const analyticsQ = useReportAnalytics(input ?? EMPTY_INPUT, !!input);
  const incomeInput = useMemo<ReportAnalyticsInput>(() => {
    const categories = idParams(rawParams, 'incomeCategories');
    return input ? { ...input, categoryIds: categories } : EMPTY_INPUT;
  }, [input, rawParams]);
  const incomeQ = useReportAnalytics(incomeInput, view === 'member' && !!input);
  const categoryChangeCurrentInput: ReportAnalyticsInput | null =
    input && comparison
      ? {
          ...input,
          start: dateKey(comparison.current.start),
          end: dateKey(comparison.current.end),
          previousStart: dateKey(comparison.previous.start),
          historyStart: dateKey(comparison.current.start),
        }
      : null;
  const categoryChangePreviousInput: ReportAnalyticsInput | null =
    input && comparison
      ? {
          ...input,
          start: dateKey(comparison.previous.start),
          end: dateKey(comparison.previous.end),
          previousStart: dateKey(addDays(comparison.previous.start, -1)),
          historyStart: dateKey(comparison.previous.start),
        }
      : null;
  const categoryChangeCurrentQ = useReportAnalytics(
    categoryChangeCurrentInput ?? EMPTY_INPUT,
    view === 'category-change' && !!categoryChangeCurrentInput,
  );
  const categoryChangePreviousQ = useReportAnalytics(
    categoryChangePreviousInput ?? EMPTY_INPUT,
    view === 'category-change' && !!categoryChangePreviousInput,
  );
  const today = useMemo(() => {
    const date = calendarDateInTimeZone(familyQ.data?.timezone, new Date());
    return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  }, [familyQ.data?.timezone]);
  const categories = categoriesQ.data ?? [];
  const layout = layoutQ.data ?? [];
  const hidden = prefsQ.data?.amount_privacy ?? true;
  const currentPeriod = firstParam(rawParams, 'current') === '1';
  const period = firstParam(rawParams, 'period') ?? '';
  const needsCategories =
    view === 'category' ||
    view === 'balance' ||
    view === 'member' ||
    view === 'insights' ||
    view === 'category-detail' ||
    view === 'category-change';
  const needsMembers = view === 'member' || view === 'category-detail';
  const needsCategoryChangeData = view === 'category-change';
  const dependencyFailed =
    (needsCategories && (categoriesQ.isError || categoriesQ.fetchStatus === 'paused')) ||
    (needsMembers && (membersQ.isError || membersQ.fetchStatus === 'paused')) ||
    (view === 'category-detail' &&
      (layoutQ.isError || layoutQ.fetchStatus === 'paused' || familyQ.isError || familyQ.fetchStatus === 'paused'));
  const ready =
    !!input &&
    !!range &&
    !!analyticsQ.data &&
    (!needsCategories || !!categoriesQ.data) &&
    (!needsMembers || !!membersQ.data) &&
    (view !== 'category-detail' || (!!layoutQ.data && !!familyQ.data)) &&
    (!needsCategoryChangeData || (!!categoryChangeCurrentQ.data && !!categoryChangePreviousQ.data)) &&
    (view !== 'comparison' || !!comparison);
  const error =
    !input ||
    !range ||
    (analyticsQ.isError && !analyticsQ.data) ||
    (analyticsQ.fetchStatus === 'paused' && !analyticsQ.data) ||
    dependencyFailed ||
    ((view === 'comparison' || view === 'category-change') && !comparison) ||
    (needsCategoryChangeData &&
      ((categoryChangeCurrentQ.isError && !categoryChangeCurrentQ.data) ||
        (categoryChangePreviousQ.isError && !categoryChangePreviousQ.data) ||
        (categoryChangeCurrentQ.fetchStatus === 'paused' && !categoryChangeCurrentQ.data) ||
        (categoryChangePreviousQ.fetchStatus === 'paused' && !categoryChangePreviousQ.data)));
  const categoryId = firstParam(rawParams, 'categoryId');
  const chartPage = view === 'comparison' || view === 'trend';

  const openCategoryDetail = (id?: string) => {
    router.push({
      pathname: '/report/[view]',
      params: {
        ...rawParams,
        view: 'category-detail',
        type: scope === 'income' ? 'income' : 'expense',
        ...(id ? { categoryId: id } : {}),
      },
    });
  };

  return (
    <ScrollView
      ref={scrollRef}
      onScroll={(event) => {
        scrollY.current = event.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={16}
      contentInsetAdjustmentBehavior="never"
      onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}
      onContentSizeChange={(_width, height) => setContentHeight(height)}
      scrollEnabled={contentHeight > viewportHeight + 1}
      showsVerticalScrollIndicator={false}
      bounces={false}
      style={{ flex: 1, backgroundColor: chartPage ? palette.card : palette.base }}
      contentContainerStyle={[
        styles.content,
        chartPage && styles.chartContent,
        { backgroundColor: chartPage ? palette.card : palette.base, paddingBottom: insets.bottom + Space[3] },
      ]}
    >
      {!ready ? (
        <PageState
          loading={
            analyticsQ.isLoading ||
            categoriesQ.isLoading ||
            (needsMembers && membersQ.isLoading) ||
            (view === 'category-detail' && (layoutQ.isLoading || familyQ.isLoading)) ||
            (needsCategoryChangeData && (categoryChangeCurrentQ.isLoading || categoryChangePreviousQ.isLoading))
          }
          error={error}
          onRetry={() => {
            void analyticsQ.refetch();
            if (needsCategories && !categoriesQ.data) void categoriesQ.refetch();
            if (needsMembers && !membersQ.data) void membersQ.refetch();
            if (view === 'category-detail') {
              if (!layoutQ.data) void layoutQ.refetch();
              if (!familyQ.data) void familyQ.refetch();
            }
            if (needsCategoryChangeData) {
              void categoryChangeCurrentQ.refetch();
              void categoryChangePreviousQ.refetch();
            }
          }}
        />
      ) : null}
      {ready && analyticsQ.data && range ? (
        <>
          {analyticsQ.isError ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void analyticsQ.refetch()}
              style={[styles.inlineNotice, { backgroundColor: palette.card }]}
            >
              <Text style={{ color: palette.textSecondary }}>{t('report.refreshFailedCached')}</Text>
              <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
            </Pressable>
          ) : null}
          {view === 'trend' ? (
            <TrendAnalysis
              analytics={analyticsQ.data}
              range={range}
              dimension={dimension}
              scope={scope}
              currentPeriod={currentPeriod}
              hidden={hidden}
            />
          ) : null}
          {view === 'comparison' && comparison ? (
            <ComparisonAnalysis
              analytics={analyticsQ.data}
              ranges={comparison}
              scope={scope}
              period={period}
              hidden={hidden}
            />
          ) : null}
          {view === 'category' ? (
            <CategoryAnalysis
              analytics={analyticsQ.data}
              categories={categories}
              scope={scope === 'income' ? 'income' : 'expense'}
              hidden={hidden}
              onOpenDetail={openCategoryDetail}
            />
          ) : null}
          {view === 'category-change' && comparison && categoryChangeCurrentQ.data && categoryChangePreviousQ.data ? (
            <CategoryChangeAnalysis
              current={categoryChangeCurrentQ.data}
              previous={categoryChangePreviousQ.data}
              ranges={comparison}
              today={today}
              categories={categories}
              hidden={hidden}
              onOpenDetail={openCategoryDetail}
            />
          ) : null}
          {view === 'balance' ? (
            <BalanceAnalysis
              analytics={analyticsQ.data}
              categories={categories}
              range={range}
              hidden={hidden}
              period={period}
              scrollRef={scrollRef}
              scrollY={scrollY}
            />
          ) : null}
          {view === 'member' && incomeQ.data ? (
            <MemberAnalysis
              expenseAnalytics={analyticsQ.data}
              incomeAnalytics={incomeQ.data}
              members={(membersQ.data ?? []).map((member) => ({
                id: member.id,
                nickname: member.nickname,
                departed: member.departed,
                avatarUrl: member.avatar_url,
              }))}
              categories={categories}
              hidden={hidden}
            />
          ) : null}
          {view === 'member' && !incomeQ.data ? (
            <PageState loading={incomeQ.isLoading} error={incomeQ.isError} onRetry={() => void incomeQ.refetch()} />
          ) : null}
          {view === 'rhythm' ? (
            <RhythmAnalysis
              analytics={analyticsQ.data}
              range={range}
              today={today}
              dimension={dimension}
              hidden={hidden}
            />
          ) : null}
          {view === 'insights' ? <InsightsAnalysis /> : null}
          {view === 'category-detail' && input && familyQ.data && membersQ.data ? (
            <CategoryDetail
              analytics={analyticsQ.data}
              input={input}
              range={range}
              dimension={dimension}
              categories={categories}
              layout={layout}
              categoryId={categoryId}
              type={selectedType}
              hidden={hidden}
              familyId={familyQ.data.id}
              timeZone={familyQ.data.timezone}
              members={membersQ.data}
            />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  chartContent: { paddingHorizontal: Space[5], paddingTop: Space[4] },
  content: { padding: Space[4], paddingBottom: Space[8], gap: Space[3] },
  inlineNotice: {
    minHeight: 44,
    borderRadius: Radius.md,
    paddingHorizontal: Space[3],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
