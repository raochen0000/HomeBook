/**
 * 报表（Tab 2，流程 9）：支出 / 收入 / 结余三页 + 周/月/年/自定义周期 + 成员与分类筛选。
 * 各页卡片可显隐排序（见 PRD §11.5.1 / §18.3.1.1）；趋势为发生额柱图 + 均线，
 * 同期比较由概览比较行进入分析页；结余率在结余页卡片内点按查看，无独立仪表卡。
 * 月度总结入口在首页 hero「本月脉搏卡」（全屏可翻月），报表内不再设入口。
 * 口径（PRD §11）：概览收入不含目标取出，支出含存入减取出的净额，结余＝收入－支出；
 * 分类占比 / 趋势 / 分类环比 / 成员贡献 / 大额 Top N 仅算「支出 + source=normal」；
 * 收入结构仅算 source=normal 收入。
 */

import {
  DEFAULT_ACCOUNTING_PREFS,
  EMPTY_REPORT_ANALYTICS,
  useIncomePlanning,
  effectiveIncomeTarget,
  fetchReportAnalytics,
  useAccountingPrefs,
  useAllCategories,
  useBudget,
  useBudgetProgress,
  useCategoryLayout,
  useFamilyMembers,
  useMyFamily,
  useMyProfile,
  useReportAnalytics,
  useSavingsGoals,
  type ReportAnalytics,
  type ReportAnalyticsInput,
} from '@/api';
import { queryKeys } from '@/api/keys';
import { ThemedText } from '@/components/themed-text';
import { Radius, Space, TabBarInset, useCategoryColors, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { CategoryMomCard, IncomeExpenseCard, TopExpensesCard } from '@/features/report/advanced';
import type { ReportAnalysisView } from '@/features/report/analysis-pages';
import { MonthlyBudgetCard } from '@/features/report/cards/budget';
import { EXPENSE_CATEGORY_OTHER_ID, MonthlyCategoryCard } from '@/features/report/cards/category';
import { CustomRangeSheet } from '@/features/report/cards/custom-range-sheet';
import { IncomeTargetCard } from '@/features/report/cards/income-target';
import { IncomeStructureCard } from '@/features/report/cards/income-structure';
import { FinancialInsightsCard } from '@/features/report/cards/insights';
import { MonthlyMemberCard } from '@/features/report/cards/member';
import {
  MonthlyBalanceOverviewCard,
  MonthlyIncomeOverviewCard,
  MonthlyOverviewCard,
} from '@/features/report/cards/overview';
import { SavingsGoalsCard } from '@/features/report/cards/savings';
import {
  AddReportCardButton,
  ReportDataReadinessCard,
  ReportInlineStatus,
  ReportLoadErrorState,
} from '@/features/report/cards/status';
import {
  BalanceWaterfallCard,
  MonthlyExpenseTrendCard,
  MonthlyIncomeTrendCard,
  SavingsRateTrendCard,
} from '@/features/report/cards/trend';
import type { FamilyComparison } from '@/features/report/cards/types';
import { filterRequests, prepareFilterResults } from '@/features/report/filter-logic';
import { ReportFilterSheet } from '@/features/report/filter-sheet';
import { useReportInsights } from '@/features/report/insights-context';
import { MoreStatsEntryCard } from '@/features/report/more-stats-ui';
import { isOfflinePeriodUnavailable } from '@/features/report/period-availability';
import {
  compactToolbarDateLabel,
  customRange,
  fullDateLabel,
  intlLocale,
  previousEqualRange,
  rangeLabel,
} from '@/features/report/period-range';
import {
  ReportCardHeader,
  ReportDetailText,
  ReportDisclosure,
  ReportEmptyGroup,
  ReportFilterButton,
} from '@/features/report/presentation';
import { TAB_HEADER_ESTIMATED_HEIGHT, useCollapsibleHeader } from '@/features/shared/use-collapsible-header';
import { hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { displayCategoryName, t, useLocalePreference } from '@/i18n';
import { buildCategoryHierarchy, displayedCategoryColorKey } from '@/lib/category-hierarchy';
import { categoryColorKey, categorySymbol } from '@/lib/category-style';
import { calendarDateInTimeZone, currentPeriod, maskAmount } from '@/lib/format';
import { addDays, localDateKey, startOfLocalDay } from '@/lib/local-date';
import { memberDisplayName } from '@/lib/member-name';
import { isNetworkAvailable, requestNetworkRecovery, useNetworkAvailable } from '@/lib/query-network';
import {
  balanceRate,
  calendarDayDifference,
  categoryChanges,
  categoryIdsForReportType,
  comparablePeriods,
  equalPeriodIncomeExpenseSeries,
  incomeExpenseSeries,
  periodRange,
  reportAccountingTotals,
  reportBudgetForecast,
  reportDayFlows,
  reportPeriodCashFlow,
  reportTopicData,
  shiftAnchor,
  type Dimension,
} from '@/lib/report';
import { resolveScopeCardLayout, type ReportCardId, type ReportScope } from '@/lib/report-cards';
import { compactReportCards, reportComparisonRangeLabel } from '@/lib/report-presentation';
import { Host, Picker, Text as UIText } from '@expo/ui/swift-ui';
import { pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

type ReportFilters = { memberIds: string[]; categoryIds: string[] };

const REPORT_SCOPES: { key: ReportScope; labelKey: string }[] = [
  { key: 'expense', labelKey: 'record.expense' },
  { key: 'income', labelKey: 'record.income' },
  { key: 'balance', labelKey: 'report.balance' },
];

const DIMENSIONS: { key: Dimension; labelKey: string }[] = [
  { key: 'week', labelKey: 'dates.dimWeek' },
  { key: 'month', labelKey: 'dates.dimMonth' },
  { key: 'year', labelKey: 'dates.dimYear' },
  { key: 'custom', labelKey: 'dates.dimCustom' },
];

function reportPeriodName(dimension: Dimension): string {
  return t(
    dimension === 'week'
      ? 'report.periodWeek'
      : dimension === 'year'
        ? 'report.periodYear'
        : dimension === 'custom'
          ? 'report.periodCustom'
          : 'report.periodMonth',
  );
}

function periodName(dimension: Dimension): string {
  return dimension === 'week'
    ? t('dates.thisWeek')
    : dimension === 'year'
      ? t('report.wholeYear')
      : dimension === 'month'
        ? t('dates.thisMonth')
        : t('report.thisPeriod');
}

const EMPTY_FILTERS: ReportFilters = { memberIds: [], categoryIds: [] };

function activeFilterCount(filters: ReportFilters): number {
  return filters.memberIds.length + filters.categoryIds.length;
}

export default function ReportScreen() {
  const { formatAmount } = useFamilyCurrency();
  const { setInsights } = useReportInsights();
  const router = useRouter();
  const queryClient = useQueryClient();
  const familyQ = useMyFamily();
  const switchRequest = useRef(0);
  const [switchingPending, setSwitching] = useState(false);
  const [switchFamilyId, setSwitchFamilyId] = useState<string | undefined>();
  const switching = switchingPending && switchFamilyId === familyQ.data?.id;
  const [pendingDimension, setPendingDimension] = useState<Dimension | null>(null);
  const [showSwitchMask, setShowSwitchMask] = useState(false);
  useEffect(() => {
    if (!switching) return;
    const timer = setTimeout(() => setShowSwitchMask(true), 200);
    return () => clearTimeout(timer);
  }, [switching, pendingDimension]);
  const [failedDimension, setFailedDimension] = useState<Dimension | null>(null);
  const networkAvailable = useNetworkAvailable();
  const wasNetworkAvailable = useRef(networkAvailable);
  useEffect(() => {
    if (!wasNetworkAvailable.current && networkAvailable) setFailedDimension(null);
    wasNetworkAvailable.current = networkAvailable;
  }, [networkAvailable]);
  useEffect(
    () => () => {
      switchRequest.current += 1;
    },
    [],
  );
  const palette = usePalette();
  const { locale } = useLocalePreference();
  const catColors = useCategoryColors();
  const insets = useSafeAreaInsets();
  const { scrollRef, headerHeight, headerStyle, onHeaderLayout } = useCollapsibleHeader(
    insets.top + TAB_HEADER_ESTIMATED_HEIGHT,
  );
  const catsQ = useAllCategories();
  const layoutQ = useCategoryLayout();
  const hierarchy = useMemo(
    () => buildCategoryHierarchy(catsQ.data ?? [], layoutQ.data ?? []),
    [catsQ.data, layoutQ.data],
  );
  const membersQ = useFamilyMembers();
  const ledgerMembers = useMemo(() => {
    void locale;
    return (membersQ.data ?? []).map((member) => ({
      id: member.id,
      nickname: memberDisplayName(member.nickname, member.departed),
      avatarUrl: member.avatar_url,
    }));
  }, [membersQ.data, locale]);
  useEffect(
    () => () => {
      switchRequest.current += 1;
    },
    [familyQ.data?.id],
  );
  const profileQ = useMyProfile();
  const prefsQ = useAccountingPrefs();
  const savingsQ = useSavingsGoals();

  // 卡片显隐 / 排序 + 金额隐私（记账设置，个人级偏好）；行不存在回落默认。
  const prefs = prefsQ.data ?? DEFAULT_ACCOUNTING_PREFS;
  const privacy = prefsQ.data ? prefs.amount_privacy : true;

  const [dimension, setDimension] = useState<Dimension>('month');
  const [scope, setScope] = useState<ReportScope>('expense');
  const [clockMs, setClockMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setClockMs(Date.now()), 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') setClockMs(Date.now());
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  const todayKey = localDateKey(calendarDateInTimeZone(familyQ.data?.timezone, new Date(clockMs)));
  const todayInFamilyTimeZone = useMemo(() => {
    const [year, month, day] = todayKey.split('-').map(Number);
    return new Date(year, month - 1, day, 12);
  }, [todayKey]);
  const [anchorOverride, setAnchor] = useState<Date | null>(null);
  const anchor = anchorOverride ?? todayInFamilyTimeZone;
  const [filters, setFilters] = useState<ReportFilters>(EMPTY_FILTERS);
  const [filterOpenPending, setFilterOpen] = useState(false);
  const [filterFamilyId, setFilterFamilyId] = useState<string | undefined>();
  const filterOpen = filterOpenPending && filterFamilyId === familyQ.data?.id;
  const [filterDraft, setFilterDraft] = useState<ReportFilters>(EMPTY_FILTERS);
  const [filterPending, setFilterPending] = useState<'confirm' | 'reset' | null>(null);
  const [filterError, setFilterError] = useState(false);
  const filterAttempt = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      filterAttempt.current?.abort();
      filterAttempt.current = null;
    },
    [familyQ.data?.id],
  );
  const openFilter = () => {
    setFilterPending(null);
    setFilterFamilyId(familyQ.data?.id);
    setFilterDraft({ memberIds: [...filters.memberIds], categoryIds: [...filters.categoryIds] });
    setFilterError(false);
    setFilterOpen(true);
  };
  const closeFilter = () => {
    filterAttempt.current?.abort();
    filterAttempt.current = null;
    setFilterPending(null);
    setFilterError(false);
    setFilterOpen(false);
  };
  const incomePlanningQ = useIncomePlanning();
  const [customStartOverride, setCustomStart] = useState<Date | null>(null);
  const [customEndOverride, setCustomEnd] = useState<Date | null>(null);
  const defaultCustomEnd = useMemo(() => startOfLocalDay(todayInFamilyTimeZone), [todayInFamilyTimeZone]);
  const defaultCustomStart = useMemo(() => addDays(defaultCustomEnd, -29), [defaultCustomEnd]);
  const customEnd = customEndOverride ?? defaultCustomEnd;
  const customStart = customStartOverride ?? defaultCustomStart;
  const [customOpen, setCustomOpen] = useState(false);
  const [draftStart, setDraftStart] = useState(customStart);
  const [draftEnd, setDraftEnd] = useState(customEnd);
  const openCustomRange = () => {
    const normalized = customRange(customStart, customEnd);
    setDraftStart(normalized.start);
    setDraftEnd(addDays(normalized.end, -1));
    setCustomOpen(true);
  };

  const range = useMemo(() => {
    if (dimension !== 'custom') return periodRange(dimension, anchor);
    return customRange(customStart, customEnd);
  }, [dimension, anchor, customStart, customEnd]);
  const prevRange = useMemo(() => {
    if (dimension !== 'custom') return periodRange(dimension, shiftAnchor(dimension, anchor, -1));
    return previousEqualRange(range.start, range.end);
  }, [dimension, anchor, range]);
  const isCurrent = useMemo(() => {
    if (dimension !== 'custom') {
      return (
        periodRange(dimension, anchor).start.getTime() === periodRange(dimension, todayInFamilyTimeZone).start.getTime()
      );
    }
    const today = startOfLocalDay(todayInFamilyTimeZone);
    return range.start.getTime() <= today.getTime() && range.end.getTime() > today.getTime();
  }, [dimension, anchor, range, todayInFamilyTimeZone]);
  const todayStart = defaultCustomEnd;
  const futurePeriod = range.start.getTime() > todayStart.getTime();
  const availableEnd = useMemo(() => {
    const tomorrow = addDays(todayStart, 1);
    return isCurrent && range.end.getTime() > tomorrow.getTime() ? tomorrow : range.end;
  }, [isCurrent, range.end, todayStart]);
  const budgetPeriod = useMemo(() => currentPeriod(range.start), [range.start]);
  const isMonthlyView = dimension === 'month';
  const budgetQ = useBudget(budgetPeriod);
  const budgetProgressQ = useBudgetProgress(budgetPeriod, isMonthlyView && !futurePeriod);

  // 全家基准和专题分析分别查询；没有适用筛选时复用同一份全家数据。
  const familyInput = useMemo<ReportAnalyticsInput>(() => {
    const HISTORY_PERIODS = 6;
    let from: Date;
    if (dimension === 'custom') {
      const days = Math.max(1, calendarDayDifference(range.start, range.end));
      from = addDays(range.start, -(HISTORY_PERIODS - 1) * days);
    } else {
      from = periodRange(dimension, shiftAnchor(dimension, anchor, -(HISTORY_PERIODS - 1))).start;
    }
    return {
      start: localDateKey(range.start),
      end: localDateKey(availableEnd),
      previousStart: localDateKey(prevRange.start),
      historyStart: localDateKey(from),
      memberIds: [],
      categoryIds: [],
    };
  }, [dimension, anchor, range, prevRange, availableEnd]);
  const expenseCategoryIds = useMemo(
    () => categoryIdsForReportType(filters.categoryIds, catsQ.data ?? [], 'expense'),
    [filters.categoryIds, catsQ.data],
  );
  const incomeCategoryIds = useMemo(
    () => categoryIdsForReportType(filters.categoryIds, catsQ.data ?? [], 'income'),
    [filters.categoryIds, catsQ.data],
  );
  const expenseInput = useMemo(
    () => ({ ...familyInput, memberIds: filters.memberIds, categoryIds: expenseCategoryIds }),
    [familyInput, filters.memberIds, expenseCategoryIds],
  );
  const incomeInput = useMemo(
    () => ({ ...familyInput, memberIds: filters.memberIds, categoryIds: incomeCategoryIds }),
    [familyInput, filters.memberIds, incomeCategoryIds],
  );
  const hasExpenseFilters = filters.memberIds.length > 0 || expenseCategoryIds.length > 0;
  const hasIncomeFilters = filters.memberIds.length > 0 || incomeCategoryIds.length > 0;
  const prerequisitesReady = familyQ.data !== undefined && catsQ.data !== undefined;
  const reportQ = useReportAnalytics(familyInput, prerequisitesReady && !futurePeriod);
  const expenseQ = useReportAnalytics(
    expenseInput,
    prerequisitesReady && !futurePeriod && hasExpenseFilters && scope === 'expense',
  );
  const incomeQ = useReportAnalytics(
    incomeInput,
    prerequisitesReady && !futurePeriod && hasIncomeFilters && scope === 'income',
  );
  const switchDimension = async (next: Dimension) => {
    requestNetworkRecovery();
    const request = ++switchRequest.current;
    if (switching && next === dimension) {
      setSwitching(false);
      setShowSwitchMask(false);
      setPendingDimension(null);
      setFailedDimension(null);
      return;
    }
    if (next === 'custom') {
      setSwitching(false);
      setShowSwitchMask(false);
      setPendingDimension(null);
      setFailedDimension(null);
      setDimension(next);
      openCustomRange();
      return;
    }
    setFailedDimension(null);
    setPendingDimension(next);
    setSwitchFamilyId(familyQ.data?.id);
    setShowSwitchMask(false);
    const nextRange = periodRange(next, todayInFamilyTimeZone);
    const previous = periodRange(next, shiftAnchor(next, todayInFamilyTimeZone, -1));
    const history = periodRange(next, shiftAnchor(next, todayInFamilyTimeZone, -5));
    const tomorrow = addDays(todayStart, 1);
    const input: ReportAnalyticsInput = {
      start: localDateKey(nextRange.start),
      end: localDateKey(nextRange.end.getTime() > tomorrow.getTime() ? tomorrow : nextRange.end),
      previousStart: localDateKey(previous.start),
      historyStart: localDateKey(history.start),
      memberIds: [],
      categoryIds: [],
    };
    const topicInput =
      scope === 'income'
        ? { ...input, memberIds: filters.memberIds, categoryIds: incomeCategoryIds }
        : { ...input, memberIds: filters.memberIds, categoryIds: expenseCategoryIds };
    const needsTopic = scope === 'income' ? hasIncomeFilters : scope === 'expense' && hasExpenseFilters;
    if (
      isOfflinePeriodUnavailable(
        isNetworkAvailable(),
        queryClient.getQueryData(queryKeys.reportAnalytics(input)),
        needsTopic,
        needsTopic ? queryClient.getQueryData(queryKeys.reportAnalytics(topicInput)) : undefined,
      )
    ) {
      setPendingDimension(null);
      setSwitching(false);
      setFailedDimension(next);
      return;
    }
    setSwitching(true);
    const load = (params: ReportAnalyticsInput) =>
      queryClient.ensureQueryData({
        queryKey: queryKeys.reportAnalytics(params),
        queryFn: () => fetchReportAnalytics(params),
        revalidateIfStale: true,
      });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        Promise.all([load(input), ...(needsTopic ? [load(topicInput)] : [])]),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error('Report request timed out')), 15000);
        }),
      ]);
      if (request !== switchRequest.current) return;
      setAnchor(todayInFamilyTimeZone);
      setDimension(next);
    } catch {
      if (request === switchRequest.current) setFailedDimension(next);
    } finally {
      if (timeout) clearTimeout(timeout);
      if (request === switchRequest.current) {
        setSwitching(false);
        setShowSwitchMask(false);
        setPendingDimension(null);
      }
    }
  };
  const familyData = futurePeriod ? EMPTY_REPORT_ANALYTICS : reportQ.data;
  const expenseData = reportTopicData(familyData, expenseQ.data, !futurePeriod && hasExpenseFilters);
  const incomeData = reportTopicData(familyData, incomeQ.data, !futurePeriod && hasIncomeFilters);
  const reportData = scope === 'income' ? incomeData : expenseData;
  const analyticsInput = scope === 'income' ? incomeInput : expenseInput;
  const topicSelectionKey = JSON.stringify([
    analyticsInput.start,
    analyticsInput.end,
    analyticsInput.memberIds,
    analyticsInput.categoryIds,
  ]);
  const familySelectionKey = `${familyInput.start}:${familyInput.end}`;
  const topicQ = scope === 'income' ? incomeQ : expenseQ;
  const topicFiltersApplied = scope === 'income' ? hasIncomeFilters : hasExpenseFilters;
  const topicUnavailable = scope !== 'balance' && topicFiltersApplied && !reportData;
  const activeFilters = activeFilterCount(filters);
  const identityUnavailable = !isNetworkAvailable() || familyQ.isError || profileQ.isError;
  const noFamily =
    networkAvailable &&
    familyQ.isSuccess &&
    familyQ.data === null &&
    profileQ.isSuccess &&
    profileQ.data?.current_family_id === null;
  const reportLoadFailed =
    (!familyData && (reportQ.isError || (reportQ.fetchStatus === 'paused' && identityUnavailable))) ||
    (!familyQ.data && (familyQ.isError || familyQ.fetchStatus === 'paused')) ||
    (!catsQ.data && (catsQ.isError || (catsQ.fetchStatus === 'paused' && identityUnavailable))) ||
    (!layoutQ.data && (layoutQ.isError || (layoutQ.fetchStatus === 'paused' && identityUnavailable)));
  const filterUnavailable = !catsQ.data || !layoutQ.data;
  const hasRefreshError =
    (!futurePeriod && !!familyData && hasSettledRefreshFailure([reportQ])) ||
    (scope === 'expense' && hasExpenseFilters && !!expenseData && hasSettledRefreshFailure([expenseQ])) ||
    (scope === 'income' && hasIncomeFilters && !!incomeData && hasSettledRefreshFailure([incomeQ])) ||
    (dimension === 'month' && !!budgetQ.data && hasSettledRefreshFailure([budgetQ])) ||
    (dimension === 'month' && !!budgetProgressQ.data && hasSettledRefreshFailure([budgetProgressQ])) ||
    (!!savingsQ.data && hasSettledRefreshFailure([savingsQ]));

  const comparison = useMemo(
    () => comparablePeriods(range, prevRange, todayInFamilyTimeZone),
    [range, prevRange, todayInFamilyTimeZone],
  );
  const comparisonLabel = comparison
    ? t('report.comparisonRanges', {
        current: rangeLabel(comparison.current.start, addDays(comparison.current.end, -1)),
        previous: rangeLabel(comparison.previous.start, addDays(comparison.previous.end, -1)),
        currentDays: calendarDayDifference(comparison.current.start, comparison.current.end),
        previousDays: calendarDayDifference(comparison.previous.start, comparison.previous.end),
      })
    : null;
  const familyComparison: FamilyComparison | null =
    comparison && comparisonLabel && familyData
      ? {
          label: comparisonLabel,
          shortLabel: reportComparisonRangeLabel(
            comparison.current.start,
            addDays(comparison.current.end, -1),
            todayInFamilyTimeZone,
            intlLocale(),
          ),
          inProgress: comparison.inProgress,
          currentValues: reportPeriodCashFlow(
            familyData.days,
            localDateKey(comparison.current.start),
            localDateKey(comparison.current.end),
          ),
          previousValues: reportPeriodCashFlow(
            familyData.days,
            localDateKey(comparison.previous.start),
            localDateKey(comparison.previous.end),
          ),
        }
      : null;
  const comparisonVisible =
    scope === 'expense' &&
    resolveScopeCardLayout(scope, prefs.report_card_order, prefs.report_card_hidden).visible.includes('category_mom');
  const currentComparisonInput: ReportAnalyticsInput = comparison
    ? {
        ...expenseInput,
        start: localDateKey(comparison.current.start),
        end: localDateKey(comparison.current.end),
        historyStart: localDateKey(comparison.current.start),
      }
    : expenseInput;
  const previousComparisonInput: ReportAnalyticsInput = comparison
    ? {
        ...expenseInput,
        start: localDateKey(comparison.previous.start),
        end: localDateKey(comparison.previous.end),
        previousStart: localDateKey(addDays(comparison.previous.start, -1)),
        historyStart: localDateKey(comparison.previous.start),
      }
    : expenseInput;
  const fetchPartialComparison =
    prerequisitesReady && !futurePeriod && !filterOpen && comparisonVisible && !!comparison?.inProgress;
  const currentComparisonQ = useReportAnalytics(currentComparisonInput, fetchPartialComparison);
  const previousComparisonQ = useReportAnalytics(previousComparisonInput, fetchPartialComparison);

  const submitFilter = async (action: 'confirm' | 'reset') => {
    if (filterAttempt.current) return;
    const next = action === 'reset' ? EMPTY_FILTERS : filterDraft;
    if (action === 'reset') setFilterDraft(EMPTY_FILTERS);
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id));
    if (same(next.memberIds, filters.memberIds) && same(next.categoryIds, filters.categoryIds)) {
      closeFilter();
      return;
    }
    const controller = new AbortController();
    filterAttempt.current = controller;
    setFilterError(false);
    setFilterPending(action);
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const selectedCategories = categoryIdsForReportType(
        next.categoryIds,
        catsQ.data ?? [],
        scope === 'income' ? 'income' : 'expense',
      );
      const input = { ...familyInput, memberIds: next.memberIds, categoryIds: selectedCategories };
      const currentCategories = scope === 'income' ? incomeCategoryIds : expenseCategoryIds;
      const topicChanged = !same(next.memberIds, filters.memberIds) || !same(selectedCategories, currentCategories);
      const requests = filterRequests(input, {
        changed: topicChanged,
        future: futurePeriod,
        scope,
        comparisonVisible,
        comparisonInProgress: !!comparison?.inProgress,
        currentComparison: currentComparisonInput,
        previousComparison: previousComparisonInput,
      });
      const results = await prepareFilterResults(
        requests,
        async (params) => {
          const key = queryKeys.reportAnalytics(params);
          const state = queryClient.getQueryState<ReportAnalytics>(key);
          if (
            state?.data &&
            !state.isInvalidated &&
            (!isNetworkAvailable() || Date.now() - state.dataUpdatedAt < 30_000)
          ) {
            return { key, data: state.data, cached: true };
          }
          if (!isNetworkAvailable()) throw new Error('Offline');
          return { key, data: await fetchReportAnalytics(params, controller.signal), cached: false };
        },
        controller.signal,
      );
      if (filterAttempt.current !== controller) return;
      if (controller.signal.aborted) throw new Error('Timed out');
      results.forEach(({ key, data, cached }) => {
        if (!cached) queryClient.setQueryData(key, data);
      });
      setFilters(next);
      filterAttempt.current = null;
      setFilterPending(null);
      setFilterOpen(false);
    } catch {
      if (filterAttempt.current === controller) {
        controller.abort();
        filterAttempt.current = null;
        setFilterPending(null);
        setFilterError(true);
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const {
    income,
    expense,
    balance,
    byCat,
    expenseTotal,
    familyByCat,
    familyExpenseTotal,
    familyTopItems,
    budgetTopCategory,
    normalIncome,
    goalWithdrawals,
    goalDeposits,
    members,
    balRate,
    incomeExpense,
    topicIncomeExpense,
    momItems,
    topItems,
    incomeSlices,
  } = useMemo(() => {
    void locale;
    const analytics = reportData;
    const family = familyData ?? EMPTY_REPORT_ANALYTICS;
    const cats = catsQ.data ?? [];
    const mem = membersQ.data ?? [];
    const myId = profileQ.data?.id;
    const uncategorized = t('common.uncategorized');
    const otherIncome = t('categories.otherIncome');
    const memberFallback = t('common.member');
    const memberNameById = new Map(
      mem.map((member) => [member.id, memberDisplayName(member.nickname, member.departed)]),
    );
    const memberById = new Map(mem.map((member) => [member.id, member]));
    if (myId) memberNameById.set(myId, t('common.me'));

    // 分类展示信息（识别色 + 图标）按分类预先计算；流水循环只查 Map。
    const categoryDisplayById = new Map(
      cats.map((category) => [
        category.id,
        {
          name: displayCategoryName(category.name, category.is_system),
          color:
            catColors[
              displayedCategoryColorKey(category.id, hierarchy, {
                name: category.name,
                type: category.type === 'income' ? 'income' : 'expense',
              })
            ],
          symbol: categorySymbol(category.icon, category.type === 'income' ? 'income' : 'expense'),
        },
      ]),
    );
    const catDisplay = (id: string, type: 'income' | 'expense') => {
      return (
        categoryDisplayById.get(id) ?? {
          name: type === 'income' ? otherIncome : uncategorized,
          color: catColors[categoryColorKey(type === 'income' ? '其他收入' : '未分类', type)],
          symbol: categorySymbol(null, type),
        }
      );
    };

    const categorySlices = (items: ReportAnalytics['expenseCategories']) =>
      items
        .filter(({ currentAmount }) => currentAmount > 0)
        .map(({ categoryId, currentAmount }) => ({
          id: categoryId,
          ...catDisplay(categoryId, 'expense'),
          amount: currentAmount,
        }));
    const list = categorySlices(analytics?.expenseCategories ?? []);
    const wholeFamilyCategories = categorySlices(family.expenseCategories);
    const budgetCategories = [...(budgetProgressQ.data?.byCategory ?? new Map<string, number>())]
      .map(([categoryId, amount]) => ({ id: categoryId, ...catDisplay(categoryId, 'expense'), amount }))
      .sort((a, b) => b.amount - a.amount);
    const comparisonCurrent = comparison?.inProgress
      ? (currentComparisonQ.data?.expenseCategories ?? [])
      : (expenseData?.expenseCategories ?? []);
    const comparisonPrevious = comparison?.inProgress
      ? (previousComparisonQ.data?.expenseCategories ?? [])
      : (expenseData?.expenseCategories ?? []).map((item) => ({
          categoryId: item.categoryId,
          currentAmount: item.previousAmount,
        }));
    const mom = categoryChanges(comparisonCurrent, comparisonPrevious).map(
      ({ categoryId, currentAmount, previousAmount }) => ({
        id: categoryId,
        ...catDisplay(categoryId, 'expense'),
        cur: currentAmount,
        prev: previousAmount,
      }),
    );
    const dailyFlows = reportDayFlows(family.days, false);
    const topicFlows = reportDayFlows(analytics?.days ?? [], true);
    const incomeSlices = (analytics?.incomeCategories ?? []).map(({ categoryId, amount }) => ({
      id: categoryId,
      ...catDisplay(categoryId, 'income'),
      amount,
    }));
    const expenseItems = (items: ReportAnalytics['topExpenses']) =>
      items.map((item) => ({
        id: item.id,
        note: item.note ?? '',
        category: catDisplay(item.categoryId, 'expense').name,
        color: catDisplay(item.categoryId, 'expense').color,
        symbol: catDisplay(item.categoryId, 'expense').symbol,
        amount: item.amount,
        date: new Intl.DateTimeFormat(intlLocale(), {
          month: 'numeric',
          day: 'numeric',
          timeZone: familyQ.data?.timezone ?? undefined,
        }).format(new Date(item.occurredAt)),
      }));
    const topItems = expenseItems(analytics?.topExpenses ?? []);
    const memberRows = (analytics?.members ?? []).map((item) => ({
      id: item.userId,
      name: memberNameById.get(item.userId) ?? memberFallback,
      avatarName: memberById.get(item.userId)?.nickname ?? memberFallback,
      avatarUrl: memberById.get(item.userId)?.avatar_url ?? null,
      amount: item.expenseNormalAmount,
      count: item.count,
    }));
    const totals = reportAccountingTotals(family.summary, family.days, familyInput.start, familyInput.end);

    return {
      income: totals.income,
      expense: totals.expense,
      balance: totals.balance,
      byCat: list,
      expenseTotal: analytics?.summary.expenseNormalAmount ?? 0,
      familyByCat: wholeFamilyCategories,
      familyExpenseTotal: totals.normalExpense,
      familyTopItems: expenseItems(family.topExpenses),
      budgetTopCategory: budgetCategories[0] ?? null,
      normalIncome: totals.normalIncome,
      goalWithdrawals: totals.goalWithdrawals,
      goalDeposits: totals.goalDeposits,
      members: memberRows,
      balRate: balanceRate(totals.income, totals.balance),
      // 近 6 期收支（概览口径：收入不含取出，支出含存取净额）。
      incomeExpense:
        dimension === 'custom'
          ? equalPeriodIncomeExpenseSeries(range, dailyFlows)
          : incomeExpenseSeries(dimension, range.start, dailyFlows),
      topicIncomeExpense:
        dimension === 'custom'
          ? equalPeriodIncomeExpenseSeries(range, topicFlows)
          : incomeExpenseSeries(dimension, range.start, topicFlows),
      momItems: mom,
      topItems,
      incomeSlices,
    };
  }, [
    reportData,
    familyData,
    familyQ.data?.timezone,
    familyInput.start,
    familyInput.end,
    budgetProgressQ.data,
    expenseData,
    comparison,
    currentComparisonQ.data,
    previousComparisonQ.data,
    catsQ.data,
    hierarchy,
    membersQ.data,
    profileQ.data,
    range,
    dimension,
    catColors,
    locale,
  ]);

  const loading =
    reportQ.isLoading ||
    familyQ.isLoading ||
    catsQ.isLoading ||
    layoutQ.isLoading ||
    (isNetworkAvailable() && !familyData && reportQ.isPending && !reportLoadFailed);
  const memberCountMax = Math.max(1, ...members.map((m) => m.count));
  const currentMonthRange = useMemo(() => periodRange('month', todayInFamilyTimeZone), [todayInFamilyTimeZone]);
  const selectedMonthIsCurrent = dimension === 'month' && range.start.getTime() === currentMonthRange.start.getTime();
  const monthElapsedDays = selectedMonthIsCurrent
    ? Math.max(1, calendarDayDifference(range.start, todayInFamilyTimeZone) + 1)
    : null;
  const monthTotalDays = dimension === 'month' ? Math.max(1, calendarDayDifference(range.start, range.end)) : 0;
  const familyBudgetUsed = budgetProgressQ.data?.usedAmount ?? 0;
  const { scopeDiffers: budgetScopeDiffers, projected: projectedExpense } = reportBudgetForecast({
    budgetUsed: budgetProgressQ.data?.usedAmount ?? null,
    budgetTotal: budgetQ.data?.budget?.total_amount ?? null,
    observedExpense: familyExpenseTotal,
    elapsedDays: monthElapsedDays,
    totalDays: monthTotalDays,
    isCurrent: selectedMonthIsCurrent,
  });
  const incomePeriod = dimension === 'month' || dimension === 'year' ? dimension : null;
  const incomePeriodStart = incomePeriod ? localDateKey(range.start) : '';
  const targetRecord =
    incomePeriod && incomePlanningQ.data
      ? effectiveIncomeTarget(incomePlanningQ.data.targets, incomePeriod, incomePeriodStart)
      : null;
  const incomeTarget = targetRecord?.amount ?? 0;
  const periodText = isCurrent ? periodName(dimension) : range.label;
  const customToolbarEnd = dimension === 'custom' ? addDays(range.end, -1) : range.start;
  const openAnalysis = (
    view: ReportAnalysisView,
    input: ReportAnalyticsInput,
    nextScope: ReportScope = scope,
    categoryId?: string,
    type?: 'expense' | 'income',
    extraParams?: Record<string, string>,
  ) => {
    router.push({
      pathname: '/report/[view]',
      params: {
        view,
        scope: nextScope,
        dimension,
        start: input.start,
        end: input.end,
        previousStart: input.previousStart,
        historyStart: input.historyStart,
        members: input.memberIds.join(','),
        categories: input.categoryIds.join(','),
        incomeCategories: incomeCategoryIds.join(','),
        rangeEnd: localDateKey(range.end),
        period: periodText,
        current: isCurrent ? '1' : '0',
        ...(categoryId ? { categoryId } : {}),
        ...(type ? { type } : {}),
        ...extraParams,
      },
    });
  };
  const comparisonParams = comparison
    ? {
        comparisonCurrentStart: localDateKey(comparison.current.start),
        comparisonCurrentEnd: localDateKey(comparison.current.end),
        comparisonPreviousStart: localDateKey(comparison.previous.start),
        comparisonPreviousEnd: localDateKey(comparison.previous.end),
      }
    : null;
  const openComparisonAnalysis = (nextScope: ReportScope) => {
    if (!comparisonParams) return;
    openAnalysis('comparison', familyInput, nextScope, undefined, undefined, comparisonParams);
  };
  const openCategoryChangeAnalysis = () => {
    if (!comparisonParams) return;
    openAnalysis('category-change', expenseInput, 'expense', undefined, undefined, comparisonParams);
  };
  const scopeLayout = resolveScopeCardLayout(scope, prefs.report_card_order, prefs.report_card_hidden, noFamily);
  const cardOrder = scopeLayout.visible;
  const hiddenCards = scopeLayout.hidden;
  const openCardSettings = () => router.push('/settings/report-cards' as Href);
  const shiftPeriod = (delta: number) => {
    if (dimension !== 'custom') {
      setAnchor((a) => shiftAnchor(dimension, a ?? todayInFamilyTimeZone, delta));
      return;
    }
    const days = Math.max(1, calendarDayDifference(range.start, range.end));
    setCustomStart((d) => {
      const base = d ?? customStart;
      const next = new Date(base);
      next.setDate(base.getDate() + delta * days);
      return next;
    });
    setCustomEnd((d) => {
      const base = d ?? customEnd;
      const next = new Date(base);
      next.setDate(base.getDate() + delta * days);
      return next;
    });
  };

  const insightPending = (isMonthlyView && (!budgetQ.data || !budgetProgressQ.data)) || !savingsQ.data;
  const insightFailed =
    (isMonthlyView && !budgetQ.data && (budgetQ.isError || budgetQ.fetchStatus === 'paused')) ||
    (isMonthlyView && !budgetProgressQ.data && (budgetProgressQ.isError || budgetProgressQ.fetchStatus === 'paused')) ||
    (!savingsQ.data && (savingsQ.isError || savingsQ.fetchStatus === 'paused'));
  const selectedCategoryIds = scope === 'income' ? incomeCategoryIds : expenseCategoryIds;
  const scopeParts: string[] = [];
  if (filters.memberIds.length > 0) {
    const names = filters.memberIds.map(
      (id) => ledgerMembers.find((member) => member.id === id)?.nickname ?? t('common.member'),
    );
    scopeParts.push(`${t('report.filterMembers')}：${names.join('、')}`);
  }
  if (selectedCategoryIds.length > 0) {
    const names = selectedCategoryIds.map((id) => {
      const category = hierarchy.byId.get(id);
      return category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized');
    });
    scopeParts.push(
      `${t(scope === 'income' ? 'report.filterIncomeCats' : 'report.filterExpenseCats')}：${names.join('、')}`,
    );
  }
  const topicScopeText =
    scopeParts.length > 0
      ? t('report.filteredScope', { filters: scopeParts.join(' · ') })
      : t('report.unfilteredScope');
  const selectedFilterMembers = filters.memberIds.map(
    (id) => ledgerMembers.find((member) => member.id === id) ?? { id, nickname: t('common.member'), avatarUrl: null },
  );
  const filterDescriptionParts: string[] = [];
  if (selectedFilterMembers.length > 0)
    filterDescriptionParts.push(
      `${t('report.filterMembers')}：${selectedFilterMembers.map((member) => member.nickname).join('、')}`,
    );
  if (filters.categoryIds.length > 0)
    filterDescriptionParts.push(
      `${t('report.filterCategories')}：${filters.categoryIds
        .map((id) => {
          const category = hierarchy.byId.get(id);
          return category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized');
        })
        .join('、')}`,
    );
  const filterDescription =
    activeFilters > 0
      ? t('report.filterSelectionA11y', { count: activeFilters, filters: filterDescriptionParts.join('；') })
      : t('report.filterInactiveA11y');
  const topicHeader = (title: string) => <ReportCardHeader title={title} />;
  const comparisonPending = fetchPartialComparison && (!currentComparisonQ.data || !previousComparisonQ.data);
  const comparisonFailed =
    fetchPartialComparison &&
    (currentComparisonQ.isError ||
      previousComparisonQ.isError ||
      currentComparisonQ.fetchStatus === 'paused' ||
      previousComparisonQ.fetchStatus === 'paused');
  const commonInsightCard = insightPending ? (
    <ReportInlineStatus
      palette={palette}
      onRetry={
        insightFailed
          ? () => {
              if (isMonthlyView && !budgetQ.data) void budgetQ.refetch();
              if (isMonthlyView && !budgetProgressQ.data) void budgetProgressQ.refetch();
              if (!savingsQ.data) void savingsQ.refetch();
            }
          : undefined
      }
    />
  ) : (
    <FinancialInsightsCard
      income={income}
      expense={expense}
      expenseTotal={familyExpenseTotal}
      projectedExpense={projectedExpense}
      budgetScopeDiffers={budgetScopeDiffers}
      budgetTotal={budgetQ.data?.budget?.total_amount ?? null}
      topCategory={familyByCat[0] ?? null}
      topExpense={familyTopItems[0] ?? null}
      goals={savingsQ.data ?? []}
      palette={palette}
      hidden={privacy}
      onPress={(insights) => {
        setInsights(insights);
        openAnalysis('insights', familyInput);
      }}
    />
  );
  const commonStatsCard = (
    <MoreStatsEntryCard
      days={reportData?.days ?? []}
      range={range}
      today={todayInFamilyTimeZone}
      palette={palette}
      hidden={privacy}
      onPress={() => openAnalysis('rhythm', expenseInput, 'expense')}
    />
  );
  const addCardEntry =
    hiddenCards.length > 0 ? (
      <AddReportCardButton hiddenCount={hiddenCards.length} palette={palette} onPress={openCardSettings} />
    ) : null;

  const expenseCards: Partial<Record<ReportCardId, ReactNode>> = {
    overview: (
      <MonthlyOverviewCard
        income={income}
        expense={expense}
        balance={balance}
        periodText={periodText}
        todayLabel={new Intl.DateTimeFormat(intlLocale(), { month: 'numeric', day: 'numeric' }).format(
          todayInFamilyTimeZone,
        )}
        currentPeriod={isCurrent}
        futurePeriod={futurePeriod}
        comparison={familyComparison}
        palette={palette}
        hidden={privacy}
        onOpenComparison={comparisonParams ? () => openComparisonAnalysis('expense') : undefined}
      />
    ),
    ...(isMonthlyView
      ? {
          budget:
            !budgetQ.data || !budgetProgressQ.data ? (
              <ReportInlineStatus
                palette={palette}
                onRetry={
                  budgetQ.isError ||
                  budgetQ.fetchStatus === 'paused' ||
                  budgetProgressQ.isError ||
                  budgetProgressQ.fetchStatus === 'paused'
                    ? () => {
                        if (!budgetQ.data) void budgetQ.refetch();
                        if (!budgetProgressQ.data) void budgetProgressQ.refetch();
                      }
                    : undefined
                }
              />
            ) : (
              <MonthlyBudgetCard
                title={t('report.familyBudget')}
                total={budgetQ.data?.budget?.total_amount ?? null}
                used={familyBudgetUsed}
                topCategory={budgetTopCategory}
                scopeDiffers={budgetScopeDiffers}
                projected={projectedExpense}
                palette={palette}
                hidden={privacy}
                onOpen={selectedMonthIsCurrent ? () => router.push('/budget') : undefined}
              />
            ),
        }
      : {}),
    insights: commonInsightCard,
    expense_trend: (
      <MonthlyExpenseTrendCard
        key={topicSelectionKey}
        series={topicIncomeExpense}
        palette={palette}
        hidden={privacy}
        currentPeriod={isCurrent}
        onOpen={() => openAnalysis('trend', expenseInput, 'expense')}
      />
    ),
    expense_category: (
      <MonthlyCategoryCard
        key={topicSelectionKey}
        categories={byCat}
        total={expenseTotal}
        palette={palette}
        hidden={privacy}
        type="expense"
        onOpenAnalysis={() => openAnalysis('category', expenseInput, 'expense')}
        onOpenDetail={(item) =>
          item.id === EXPENSE_CATEGORY_OTHER_ID
            ? openAnalysis('category-detail', expenseInput, 'expense')
            : openAnalysis('category-detail', expenseInput, 'expense', item.id, 'expense')
        }
        emptyText={
          topicFiltersApplied
            ? t('report.emptyTopicExpense')
            : isMonthlyView
              ? t('report.emptyMonthExpense')
              : t('report.emptyPeriodExpense')
        }
      />
    ),
    category_mom: (
      <CategoryMomCard
        header={topicHeader(t('report.categoryMom'))}
        items={momItems.slice(0, 5)}
        palette={palette}
        hidden={privacy}
        comparisonLabel={comparisonLabel}
        inProgress={comparison?.inProgress ?? isCurrent}
        loading={fetchPartialComparison && (!currentComparisonQ.data || !previousComparisonQ.data)}
        failed={
          fetchPartialComparison &&
          (currentComparisonQ.isError ||
            previousComparisonQ.isError ||
            currentComparisonQ.fetchStatus === 'paused' ||
            previousComparisonQ.fetchStatus === 'paused')
        }
        onRetry={() => {
          void currentComparisonQ.refetch();
          void previousComparisonQ.refetch();
        }}
        onOpen={comparisonParams ? openCategoryChangeAnalysis : undefined}
      />
    ),
    top_expenses: (
      <TopExpensesCard
        items={topItems}
        palette={palette}
        hidden={privacy}
        onOpen={() => openAnalysis('top-expenses', expenseInput, 'expense')}
      />
    ),
    member: (
      <MonthlyMemberCard
        header={topicHeader(t('report.memberAnalysis'))}
        members={members}
        maxCount={memberCountMax}
        periodText={periodText}
        palette={palette}
        hidden={privacy}
        onOpen={() => openAnalysis('member', expenseInput, 'expense')}
      />
    ),
    more_stats: commonStatsCard,
  };

  const incomeCards: Partial<Record<ReportCardId, ReactNode>> = {
    overview: (
      <MonthlyIncomeOverviewCard
        income={income}
        expense={expense}
        balance={balance}
        rate={balRate}
        periodText={periodText}
        todayLabel={new Intl.DateTimeFormat(intlLocale(), { month: 'numeric', day: 'numeric' }).format(
          todayInFamilyTimeZone,
        )}
        currentPeriod={isCurrent}
        futurePeriod={futurePeriod}
        comparison={familyComparison}
        palette={palette}
        hidden={privacy}
        onOpenComparison={comparisonParams ? () => openComparisonAnalysis('income') : undefined}
      />
    ),
    income_target: (
      <IncomeTargetCard
        income={normalIncome}
        target={incomeTarget}
        period={incomePeriod}
        palette={palette}
        hidden={privacy}
        editable={isCurrent}
        noFamily={noFamily}
        onFamily={() => router.navigate('/(tabs)/family')}
        stale={!!incomePlanningQ.data && (!networkAvailable || incomePlanningQ.isError)}
        loading={!incomePlanningQ.data && !incomePlanningQ.isError && incomePlanningQ.fetchStatus !== 'paused'}
        error={!incomePlanningQ.data && (incomePlanningQ.isError || incomePlanningQ.fetchStatus === 'paused')}
        onRetry={() => void incomePlanningQ.refetch()}
        onOpen={() => router.push('/income-targets')}
      />
    ),
    insights: commonInsightCard,
    income_trend: (
      <MonthlyIncomeTrendCard
        key={topicSelectionKey}
        series={topicIncomeExpense}
        palette={palette}
        hidden={privacy}
        currentPeriod={isCurrent}
        onOpen={() => openAnalysis('trend', incomeInput, 'income')}
      />
    ),
    income_structure: (
      <IncomeStructureCard
        rows={incomeData?.incomeCategoryChildren ?? []}
        types={incomePlanningQ.data?.types ?? []}
        noFamily={noFamily}
        onFamily={() => router.navigate('/(tabs)/family')}
        stale={!!incomePlanningQ.data && (!networkAvailable || incomePlanningQ.isError)}
        loading={!incomePlanningQ.data && !incomePlanningQ.isError && incomePlanningQ.fetchStatus !== 'paused'}
        error={!incomePlanningQ.data && (incomePlanningQ.isError || incomePlanningQ.fetchStatus === 'paused')}
        palette={palette}
        hidden={privacy}
        onRetry={() => void incomePlanningQ.refetch()}
      >
        {(selector) => (
          <MonthlyCategoryCard
            headerAccessory={selector}
            key={topicSelectionKey}
            categories={incomeSlices}
            total={incomeSlices.reduce((sum, item) => sum + item.amount, 0)}
            palette={palette}
            hidden={privacy}
            type="income"
            onOpenAnalysis={() => openAnalysis('category', incomeInput, 'income')}
            onOpenDetail={(item) =>
              item.id === EXPENSE_CATEGORY_OTHER_ID
                ? openAnalysis('category-detail', incomeInput, 'income', undefined, 'income')
                : openAnalysis('category-detail', incomeInput, 'income', item.id, 'income')
            }
            emptyText={t('report.emptyTopicIncome')}
          />
        )}
      </IncomeStructureCard>
    ),
    more_stats: null,
  };

  const balanceCards: Partial<Record<ReportCardId, ReactNode>> = {
    overview: (
      <MonthlyBalanceOverviewCard
        income={income}
        expense={expense}
        balance={balance}
        rate={balRate}
        periodText={periodText}
        todayLabel={new Intl.DateTimeFormat(intlLocale(), { month: 'numeric', day: 'numeric' }).format(
          todayInFamilyTimeZone,
        )}
        currentPeriod={isCurrent}
        futurePeriod={futurePeriod}
        comparison={familyComparison}
        palette={palette}
        hidden={privacy}
        onOpenComparison={comparisonParams ? () => openComparisonAnalysis('balance') : undefined}
      />
    ),
    insights: commonInsightCard,
    income_expense: (
      <IncomeExpenseCard
        key={familySelectionKey}
        series={incomeExpense}
        palette={palette}
        hidden={privacy}
        currentPeriod={isCurrent}
      />
    ),
    balance_waterfall: (
      <BalanceWaterfallCard
        normalIncome={normalIncome}
        normalExpense={familyExpenseTotal}
        goalWithdrawals={goalWithdrawals}
        goalDeposits={goalDeposits}
        balance={balance}
        categories={familyByCat}
        palette={palette}
        hidden={privacy}
        onOpen={() =>
          openAnalysis('balance', familyInput, 'balance', undefined, undefined, { balanceSource: 'waterfall' })
        }
      />
    ),
    savings_rate: (
      <SavingsRateTrendCard
        key={familySelectionKey}
        series={incomeExpense}
        palette={palette}
        currentPeriod={isCurrent}
        hidden={privacy}
      />
    ),
    savings_goals: (
      <SavingsGoalsCard
        goals={savingsQ.data ?? []}
        loading={savingsQ.isLoading}
        failed={!savingsQ.data && (savingsQ.isError || savingsQ.fetchStatus === 'paused')}
        onRetry={() => void savingsQ.refetch()}
        palette={palette}
        hidden={privacy}
        onOpen={() => router.push('/savings')}
      />
    ),
    more_stats: null,
  };
  const scopeCards = scope === 'expense' ? expenseCards : scope === 'income' ? incomeCards : balanceCards;
  const topicCardIds: ReportCardId[] =
    scope === 'expense'
      ? ['expense_trend', 'expense_category', 'category_mom', 'top_expenses', 'member', 'more_stats']
      : scope === 'income'
        ? ['income_trend', 'income_structure']
        : [];
  const firstTopicCard = cardOrder.find((id) => topicCardIds.includes(id));
  const compactIds = new Set<ReportCardId>();
  if (!topicUnavailable && reportData && !futurePeriod) {
    if (scope === 'expense') {
      if (byCat.length === 0) compactIds.add('expense_category');
      if (topItems.length === 0) compactIds.add('top_expenses');
      if (members.length === 0) compactIds.add('member');
      if (byCat.length === 0) compactIds.add('more_stats');
      if (comparison && !comparisonPending && !comparisonFailed && momItems.every((item) => item.cur === 0))
        compactIds.add('category_mom');
    } else if (scope === 'income' && incomeSlices.length === 0) compactIds.add('income_structure');
  }
  const renderedCards = compactReportCards(cardOrder, compactIds).map((block) => {
    if (block.kind === 'empty') {
      const showPrevious = block.ids.includes('category_mom') && momItems.some((item) => item.prev > 0);
      return (
        <ReportEmptyGroup
          key={block.ids[0]}
          title={
            scope === 'income'
              ? t('report.emptyTopicIncome')
              : byCat.length === 0
                ? t('report.emptyTopicExpense')
                : block.ids.includes('category_mom')
                  ? t('report.emptyComparisonExpense')
                  : t('report.noMemberRecords', { period: periodText })
          }
          onAdjust={topicFiltersApplied ? openFilter : undefined}
        >
          {showPrevious ? (
            <ReportDisclosure
              label={t('report.previousCategories')}
              value={t('report.categoryCount', { count: momItems.filter((item) => item.prev > 0).length })}
              title={t('report.previousCategories')}
              onPress={comparisonParams ? openCategoryChangeAnalysis : undefined}
            >
              <ReportDetailText>{comparisonLabel}</ReportDetailText>
              {comparison?.inProgress ? <ReportDetailText>{t('report.comparisonPartialHint')}</ReportDetailText> : null}
              <ReportDetailText>{topicScopeText}</ReportDetailText>
              {momItems
                .filter((item) => item.prev > 0)
                .map((item) => (
                  <ReportDetailText key={item.id}>
                    {item.name} · {maskAmount(formatAmount(item.prev, '-'), privacy)}
                  </ReportDetailText>
                ))}
            </ReportDisclosure>
          ) : null}
          {block.ids.includes('more_stats') ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => openAnalysis('rhythm', expenseInput, 'expense')}
              style={({ pressed }) => [styles.compactStats, { opacity: pressed ? 0.65 : 1 }]}
            >
              <Text style={{ color: palette.textPrimary }}>{t('report.moreStats')}</Text>
              <SymbolView name="chevron.right" size={13} tintColor={palette.textSecondary} />
            </Pressable>
          ) : null}
        </ReportEmptyGroup>
      );
    }
    const id = block.id;
    if (futurePeriod && id !== 'overview' && id !== 'savings_goals') return null;
    const isTopic = topicCardIds.includes(id);
    if (isTopic && topicUnavailable) {
      if (id !== firstTopicCard) return null;
      return (
        <ReportInlineStatus
          key="topic-status"
          palette={palette}
          onRetry={topicQ.isError || topicQ.fetchStatus === 'paused' ? () => void topicQ.refetch() : undefined}
        />
      );
    }
    const card = scopeCards[id];
    return card ? <View key={id}>{card}</View> : null;
  });

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <View style={styles.flex}>
        {reportLoadFailed ? (
          <ReportLoadErrorState
            palette={palette}
            message={!isNetworkAvailable() ? t('common.noCachedData') : undefined}
            onRetry={async () => {
              if (!(await requestNetworkRecovery())) return;
              if (!onlineManager.isOnline() || familyQ.isError || profileQ.isError) {
                await Promise.allSettled([
                  familyQ.refetch({ cancelRefetch: false }),
                  profileQ.refetch({ cancelRefetch: false }),
                ]);
              }
              if (!onlineManager.isOnline()) return;
              await Promise.allSettled([
                reportQ.refetch({ cancelRefetch: false }),
                catsQ.refetch({ cancelRefetch: false }),
                layoutQ.refetch({ cancelRefetch: false }),
              ]);
            }}
          />
        ) : (
          <Animated.ScrollView
            ref={scrollRef}
            scrollEventThrottle={16}
            contentContainerStyle={[styles.content, { paddingTop: headerHeight + Space[2] }]}
            scrollIndicatorInsets={{ top: headerHeight, bottom: TabBarInset }}
          >
            {/* 报表主视角：先把信息架构固定为支出 / 收入 / 结余。 */}
            <View pointerEvents={switching || loading ? 'none' : 'auto'}>
              <Host key={locale} ignoreSafeArea="all" style={styles.segmentHost}>
                <Picker
                  modifiers={[pickerStyle('segmented')]}
                  selection={scope}
                  onSelectionChange={(value) => setScope(value as ReportScope)}
                >
                  {REPORT_SCOPES.map((item) => (
                    <UIText key={item.key} modifiers={[tag(item.key)]}>
                      {t(item.labelKey)}
                    </UIText>
                  ))}
                </Picker>
              </Host>
            </View>
            {/* 周期 + 维度切换：压成一行，减少报表顶部控件高度。 */}
            <View style={styles.periodControlRow}>
              <View style={styles.periodBar}>
                <Pressable hitSlop={10} disabled={switching || loading} onPress={() => shiftPeriod(-1)}>
                  <SymbolView name="chevron.left" tintColor={palette.textSecondary} size={18} />
                </Pressable>
                <Pressable
                  disabled={dimension !== 'custom' || switching || loading}
                  onPress={openCustomRange}
                  style={styles.periodLabelButton}
                >
                  {dimension === 'custom' ? (
                    <ThemedText
                      style={[styles.customPeriodText, { color: palette.textPrimary }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.85}
                      accessibilityLabel={`${fullDateLabel(range.start)} – ${fullDateLabel(customToolbarEnd)}`}
                    >
                      {`${compactToolbarDateLabel(range.start)}–${range.start.getFullYear() === customToolbarEnd.getFullYear() ? `${customToolbarEnd.getMonth() + 1}/${customToolbarEnd.getDate()}` : compactToolbarDateLabel(customToolbarEnd)}`}
                    </ThemedText>
                  ) : (
                    <ThemedText
                      style={[styles.periodLabel, { color: palette.textPrimary }]}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                    >
                      {range.label}
                    </ThemedText>
                  )}
                </Pressable>
                <Pressable hitSlop={10} onPress={() => shiftPeriod(1)} disabled={isCurrent || switching || loading}>
                  <SymbolView
                    name="chevron.right"
                    tintColor={isCurrent ? palette.iconMuted : palette.textSecondary}
                    size={18}
                  />
                </Pressable>
              </View>
              <View style={styles.dimensionSegmentFrame} pointerEvents={loading ? 'none' : 'auto'}>
                <Host key={locale} ignoreSafeArea="all" style={styles.dimensionSegmentHost}>
                  <Picker
                    modifiers={[pickerStyle('segmented')]}
                    selection={switching ? (pendingDimension ?? dimension) : dimension}
                    onSelectionChange={(value) => {
                      const next = value as Dimension;
                      void switchDimension(next);
                    }}
                  >
                    {DIMENSIONS.map((d) => (
                      <UIText key={d.key} modifiers={[tag(d.key)]}>
                        {t(d.labelKey)}
                      </UIText>
                    ))}
                  </Picker>
                </Host>
              </View>
            </View>

            {failedDimension && switchFamilyId === familyQ.data?.id ? (
              <View
                style={[styles.card, { backgroundColor: palette.card, gap: Space[2] }]}
                accessibilityLiveRegion="polite"
              >
                <ThemedText style={{ color: palette.textPrimary }}>
                  {networkAvailable
                    ? t('report.periodSwitchFailed', {
                        target: reportPeriodName(failedDimension),
                        current: reportPeriodName(dimension),
                      })
                    : `${t('common.noCachedData')} · ${t('report.showingPeriod', { period: reportPeriodName(dimension) })}`}
                </ThemedText>
                <View style={{ flexDirection: 'row', gap: Space[4] }}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void switchDimension(failedDimension)}
                    style={styles.switchAction}
                  >
                    <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setFailedDimension(null)}
                    style={styles.switchAction}
                  >
                    <Text style={{ color: palette.textSecondary }}>{t('report.keepCurrentPeriod')}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
            {loading ? (
              <View
                style={styles.reportSkeleton}
                accessibilityLabel={t('common.loading')}
                accessibilityRole="progressbar"
              >
                {[150, 110, 210].map((height, index) => (
                  <View key={index} style={{ height, borderRadius: Radius.lg, backgroundColor: palette.card }} />
                ))}
              </View>
            ) : (
              <View>
                <View
                  pointerEvents={switching ? 'none' : 'auto'}
                  accessibilityElementsHidden={switching}
                  importantForAccessibility={switching ? 'no-hide-descendants' : 'auto'}
                  style={{ gap: Space[4] }}
                >
                  {hasRefreshError ? (
                    <Pressable
                      style={[styles.card, styles.inlineStatus, { backgroundColor: palette.card }]}
                      accessibilityRole="button"
                      onPress={() => {
                        if (reportQ.isError && !futurePeriod) void reportQ.refetch();
                        if (scope === 'expense' && expenseQ.isError && hasExpenseFilters) void expenseQ.refetch();
                        if (scope === 'income' && incomeQ.isError && hasIncomeFilters) void incomeQ.refetch();
                        if (dimension === 'month' && budgetQ.isError) void budgetQ.refetch();
                        if (dimension === 'month' && budgetProgressQ.isError) void budgetProgressQ.refetch();
                        if (savingsQ.isError) void savingsQ.refetch();
                      }}
                    >
                      <ThemedText style={{ color: palette.textSecondary }}>
                        {t('report.refreshFailedCached')}
                      </ThemedText>
                      <ThemedText style={{ color: palette.link }}>{t('common.retry')}</ThemedText>
                    </Pressable>
                  ) : null}

                  {familyData && familyData.summary.transactionCount > 0 && familyData.summary.transactionCount < 3 ? (
                    <ReportDataReadinessCard count={familyData.summary.transactionCount} palette={palette} />
                  ) : null}
                  {renderedCards}
                  {addCardEntry}
                </View>
                {switching ? (
                  <View
                    style={[StyleSheet.absoluteFill, styles.switchOverlay]}
                    accessibilityRole="progressbar"
                    accessibilityLabel={t('report.periodSwitchLoading', {
                      target: reportPeriodName(pendingDimension ?? dimension),
                      current: reportPeriodName(dimension),
                    })}
                  >
                    {showSwitchMask ? (
                      <>
                        <View style={[StyleSheet.absoluteFill, { backgroundColor: palette.base, opacity: 0.55 }]} />
                        <View style={[styles.switchStatus, { backgroundColor: palette.card }]}>
                          <ActivityIndicator color={palette.accent} />
                          <View>
                            <Text style={{ color: palette.textPrimary, fontWeight: '600' }}>
                              {t('report.loadingPeriod', {
                                period: reportPeriodName(pendingDimension ?? dimension),
                              })}
                            </Text>
                            <Text style={{ color: palette.textSecondary }}>
                              {t('report.showingPeriod', {
                                period: reportPeriodName(dimension),
                              })}
                            </Text>
                          </View>
                        </View>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>
            )}
          </Animated.ScrollView>
        )}

        {/* 标题：绝对覆盖层，随滚动上移淡出 */}
        <View style={[styles.headerClip, { height: headerHeight }]} pointerEvents="box-none">
          <Animated.View
            style={[
              styles.header,
              {
                backgroundColor: palette.base,
                paddingTop: insets.top + Space[2],
              },
              headerStyle,
            ]}
            onLayout={onHeaderLayout}
          >
            <ThemedText style={[styles.title, { color: palette.textPrimary }]}>{t('tabs.report')}</ThemedText>
            <ReportFilterButton
              members={selectedFilterMembers}
              filterCount={activeFilters}
              description={filterDescription}
              disabled={filterUnavailable || switching}
              onPress={openFilter}
            />
          </Animated.View>
        </View>
      </View>

      <CustomRangeSheet
        visible={customOpen}
        start={draftStart}
        end={draftEnd}
        onChangeStart={(date) => {
          setDraftStart(date);
          if (date > draftEnd) setDraftEnd(date);
        }}
        onChangeEnd={(date) => {
          setDraftEnd(date);
          if (date < draftStart) setDraftStart(date);
        }}
        onApply={() => {
          setCustomStart(draftStart);
          setCustomEnd(draftEnd);
          setCustomOpen(false);
        }}
        onClose={() => setCustomOpen(false)}
      />
      <ReportFilterSheet
        visible={filterOpen}
        filters={filterDraft}
        members={ledgerMembers}
        categories={catsQ.data ?? []}
        hierarchy={hierarchy}
        categoryUnavailable={filterUnavailable}
        onRetryCategories={() => Promise.all([catsQ.refetch(), layoutQ.refetch()])}
        pending={filterPending}
        error={filterError}
        onChange={setFilterDraft}
        onSubmit={(action) => void submitFilter(action)}
        onClose={closeFilter}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  reportSkeleton: { gap: Space[4] },
  switchOverlay: { zIndex: 9, alignItems: 'center', paddingTop: Space[6] },
  switchStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    padding: Space[4],
    borderRadius: Radius.lg,
  },
  switchAction: { minHeight: 44, justifyContent: 'center' },
  flex: { flex: 1 },
  headerClip: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden', zIndex: 10 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: Space[4],
    paddingTop: Space[2],
    paddingBottom: Space[3],
  },
  title: { fontSize: 34, lineHeight: 44, fontWeight: '700' },
  segmentHost: { height: 44, justifyContent: 'center' },
  dimensionSegmentFrame: { flex: 1, height: 44, justifyContent: 'center', minWidth: 0 },
  dimensionSegmentHost: { height: 34, justifyContent: 'center', minWidth: 0 },
  periodControlRow: { height: 44, flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  periodBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: Space[1],
    width: 144,
    height: 44,
  },
  periodLabel: { fontSize: 16, fontWeight: '600', maxWidth: 92, textAlign: 'center' },
  periodLabelButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space[1] },
  customPeriodText: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  content: { paddingHorizontal: Space[4], paddingBottom: TabBarInset, gap: Space[4] },
  card: { borderRadius: Radius.lg, padding: Space[4] },
  compactStats: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space[2],
  },
  inlineStatus: { minHeight: 68, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space[3] },
});
