import { useFamilyCurrency } from '@/features/family/currency-context';
/**
 * 月度总结（流程 9 / PRD §11.5.2）：独立 push 页（`/summary`）、可翻月的单一视图。
 * 用户会久留、来回翻月查看数据，故为带系统返回头的独立页面，而非 Modal（DESIGN §9.9 规则 3）。
 * 左上角返回键与账号与安全等设置页相同，由根栈 `headerBackButtonDisplayMode: 'minimal'` 绘制。
 * 入口＝首页 hero「本月脉搏卡」整卡点击，默认落地「本月至今」实例（实时计算，
 * 进行中语气、不提供保存图片）；左右翻月（chevron / 横滑）看历史，上月及更早为
 * 完整月回顾；保存图片后续独立交付。
 * 口径：收入不含目标取出，支出含存入减取出的净额，结余＝收入－支出；最大单笔 / 最高分类按日常消费。
 * 使用服务端实时聚合；不依赖 monthly_summaries 快照表，也不从客户端的有限流水缓存累计。
 */
import { SymbolView } from 'expo-symbols';
import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  View,
  useColorScheme,
  useWindowDimensions,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedReaction,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { onlineManager } from '@tanstack/react-query';

import {
  useAccountingPrefs,
  useAllCategories,
  useBudget,
  useBudgetProgress,
  useMonthlySummary,
  useMonthlySummaryStory,
  useMyFamily,
  useMyProfile,
  useTransaction,
} from '@/api';
import { Space, usePalette } from '@/constants/design';
import { FixedHeaderBackdrop } from '@/components/fixed-header-backdrop';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import {
  budgetStatus,
  remainingCategoryAmount,
  initialSummaryPeriod,
  navigateSummaryPeriod,
  summaryHeaderProgress,
  summaryRestoredScrollOffset,
  selectAttentionBudget,
} from '@/features/report/monthly-summary-logic';
import { StatementProgress, SummaryLoadErrorState } from '@/features/report/monthly-summary-ui';
import { SummaryStat } from '@/features/report/summary-stat';
import { displayCategoryName, t, useLocalePreference } from '@/i18n';
import { currentPeriodInTimeZone } from '@/lib/format';
import { fixedControlHeaderOptions, usesNativeGlassHeader } from '@/lib/native-header';
import { isNetworkAvailable, requestNetworkRecovery } from '@/lib/query-network';

const PERIOD_BAR_VERTICAL_MARGIN = 10;

/** 「YYYY 年 M 月」基础标题；进行中实例在外层追加「· 截至今日」。 */
function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return t('dates.yearMonth', { year: y, month: m });
}

export function MonthlySummaryScreen({ initialPeriod }: { initialPeriod?: string }) {
  return <Screen initialPeriod={initialPeriod} />;
}

function Screen({ initialPeriod }: { initialPeriod?: string }) {
  const { formatAmount } = useFamilyCurrency();
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const [periodBarHeight, setPeriodBarHeight] = useState(64);
  const [headerPeriodActive, setHeaderPeriodActive] = useState(false);
  const headerProgress = useSharedValue(0);
  const scrollDistance = useSharedValue(0);
  const keepHeaderUntilScroll = useSharedValue(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrollLayout = useRef<{ contentHeight: number | null; viewportHeight: number | null }>({
    contentHeight: null,
    viewportHeight: null,
  });
  const palette = usePalette();
  const { locale } = useLocalePreference();
  const catsQ = useAllCategories();
  const familyQ = useMyFamily();
  const profileQ = useMyProfile();

  const cur = currentPeriodInTimeZone(familyQ.data?.timezone);
  const [periodView, setPeriodView] = useState(() => ({
    period: initialSummaryPeriod(initialPeriod, cur),
    scrollDistance: 0,
    keepHeader: false,
  }));
  const { period } = periodView;
  const summaryQ = useMonthlySummary(period);
  const storyQ = useMonthlySummaryStory(period);
  const budgetQ = useBudget(period);
  const budgetProgressQ = useBudgetProgress(period, !!budgetQ.data?.budget);
  const prefsQ = useAccountingPrefs();
  const hidden = !prefsQ.data || prefsQ.data.amount_privacy;
  const [selection, setSelection] = useState<{ id: string; period: string } | null>(null);
  const selectedId = !hidden && selection?.period === period ? selection.id : null;
  const transactionQ = useTransaction(selectedId);
  const detailTransaction = transactionQ.data && !transactionQ.data.is_deleted ? transactionQ.data : null;
  const budgetLevel =
    budgetQ.data?.budget && budgetProgressQ.data
      ? budgetStatus(budgetProgressQ.data.usedAmount, budgetQ.data.budget.total_amount)
      : null;

  const identityUnavailable = !isNetworkAvailable() || familyQ.isError || profileQ.isError;
  const loadFailed =
    (!familyQ.data && (familyQ.isError || (familyQ.fetchStatus === 'paused' && identityUnavailable))) ||
    (!profileQ.data && (profileQ.isError || (profileQ.fetchStatus === 'paused' && identityUnavailable))) ||
    (!catsQ.data && (catsQ.isError || (catsQ.fetchStatus === 'paused' && identityUnavailable))) ||
    (!summaryQ.data && (summaryQ.isError || (summaryQ.fetchStatus === 'paused' && identityUnavailable)));

  // 翻月下界：最早一笔流水所在月（无数据时为本月）。
  const minPeriod = summaryQ.data?.earliest_period ?? cur;

  const isCurrent = period === cur;
  const canPrev = period > minPeriod;
  const canNext = period < cur;

  const changePeriod = useCallback(
    (delta: -1 | 1, inHeader: boolean) => {
      if ((delta === -1 && !canPrev) || (delta === 1 && !canNext)) return;
      const headerScrollDistance = inHeader ? scrollDistance.get() : null;
      keepHeaderUntilScroll.set(inHeader);
      headerProgress.set(inHeader ? 1 : 0);
      if (!inHeader) scrollDistance.set(0);
      setSelection(null);
      setPeriodView((view) => navigateSummaryPeriod(view, delta, minPeriod, cur, headerScrollDistance));
    },
    [canPrev, canNext, cur, headerProgress, keepHeaderUntilScroll, minPeriod, scrollDistance],
  );

  const changePeriodFromControl = (delta: -1 | 1, inHeader: boolean) => {
    scrollLayout.current = { contentHeight: null, viewportHeight: null };
    changePeriod(delta, inHeader);
  };

  // 横滑翻月：仅在「横向位移占主导」时接管，纵向滚动交给内部 ScrollView。
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_e, g) => Math.abs(g.dx) > 20 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderRelease: (_e, g) => {
          if (g.dx > 50) changePeriod(-1, false);
          else if (g.dx < -50) changePeriod(1, false);
        },
      }),
    [changePeriod],
  );

  const data = summaryQ.data;
  const summary =
    data && data.transaction_count > 0
      ? {
          count: data.transaction_count,
          totalIncome: data.income_amount,
          totalExpense: data.expense_amount,
          balance: data.income_amount - data.expense_amount,
        }
      : null;
  const showLoading =
    summaryQ.isLoading ||
    (!summaryQ.data && summaryQ.isPending && isNetworkAvailable() && !familyQ.isError && !profileQ.isError);
  const hasScrollableSummary = !showLoading && !loadFailed && !!summary;

  // Preserve the header while a month selected from it is loading or has no scrollable content.
  useEffect(() => {
    if (!periodView.keepHeader) {
      keepHeaderUntilScroll.set(false);
      scrollDistance.set(0);
      headerProgress.set(0);
    }
  }, [headerProgress, keepHeaderUntilScroll, periodView, scrollDistance, hasScrollableSummary]);

  const onScroll = useAnimatedScrollHandler({
    onScroll: (event) => {
      if (keepHeaderUntilScroll.get()) return;
      scrollDistance.set(Math.max(0, event.contentOffset.y + event.contentInset.top));
      headerProgress.set(
        summaryHeaderProgress(
          event.contentOffset.y,
          event.contentInset.top,
          periodBarHeight,
          PERIOD_BAR_VERTICAL_MARGIN,
        ),
      );
    },
    onBeginDrag: (event) => {
      keepHeaderUntilScroll.set(false);
      scrollDistance.set(Math.max(0, event.contentOffset.y + event.contentInset.top));
      headerProgress.set(
        summaryHeaderProgress(
          event.contentOffset.y,
          event.contentInset.top,
          periodBarHeight,
          PERIOD_BAR_VERTICAL_MARGIN,
        ),
      );
    },
  });
  const fixedPeriodStyle = useAnimatedStyle(() => ({ opacity: 1 - headerProgress.get() }));
  const navigationTitleStyle = useAnimatedStyle(() => ({ opacity: 1 - headerProgress.get() }));
  const navigationPeriodStyle = useAnimatedStyle(() => ({ opacity: headerProgress.get() }));
  useAnimatedReaction(
    () => headerProgress.get() >= 0.5,
    (active, previous) => {
      if (active !== previous) scheduleOnRN(setHeaderPeriodActive, active);
    },
  );

  const restoreScrollPosition = () => {
    const { contentHeight, viewportHeight } = scrollLayout.current;
    if (!periodView.keepHeader || !keepHeaderUntilScroll.get() || contentHeight === null || viewportHeight === null) {
      return;
    }
    scrollRef.current?.scrollTo({
      y: summaryRestoredScrollOffset(
        periodView.scrollDistance,
        contentHeight,
        viewportHeight,
        usesNativeGlassHeader ? headerHeight : 0,
      ),
      animated: false,
    });
  };

  const dark = useColorScheme() === 'dark';
  const { width, fontScale } = useWindowDimensions();
  const compact = width < 380 || fontScale > 1.2;
  const colors = {
    paper: dark ? palette.base : '#FEFCFA',
    ink: dark ? palette.textPrimary : '#10213B',
    secondary: dark ? palette.textSecondary : '#596271',
    line: dark ? palette.separator : '#E3E4E8',
    blue: dark ? '#77B9EA' : '#68AADD',
    blueInk: dark ? '#8AC7F2' : '#2869A0',
    tint: dark ? '#172B3E' : '#E6F1FA',
    track: dark ? '#2D3743' : '#E9EBEE',
    progress: dark ? '#245B85' : '#68AADD',
  };
  const categoriesById = useMemo(
    () => new Map((catsQ.data ?? []).map((category) => [category.id, category])),
    [catsQ.data],
  );
  const categoryName = (id: string) => {
    const cat = categoriesById.get(id);
    return cat ? displayCategoryName(cat.name, cat.is_system) : t('common.uncategorized');
  };
  const categoryIcon = (id: string): 'house' | 'fork.knife' | 'bag' | 'tram' | 'heart' | 'tag' => {
    const name = categoriesById.get(id)?.name;
    switch (name) {
      case '居家':
        return 'house';
      case '餐饮':
        return 'fork.knife';
      case '购物':
        return 'bag';
      case '交通':
        return 'tram';
      case '人情':
        return 'heart';
      default:
        return 'tag';
    }
  };
  const budget = budgetQ.data?.budget;
  const budgetUsage = budgetProgressQ.data;
  const budgetRatio =
    budget && budgetUsage && budget.total_amount > 0 ? budgetUsage.usedAmount / budget.total_amount : 0;
  const attentionBudget = selectAttentionBudget(budgetQ.data?.categories ?? [], budgetUsage?.byCategory);
  const showBudgetInsight =
    !!budgetUsage && (!!attentionBudget || budgetLevel === 'warning' || budgetLevel === 'danger');
  const insightUsed = attentionBudget?.used ?? budgetUsage?.usedAmount ?? 0;
  const insightTotal = attentionBudget?.total ?? budget?.total_amount ?? 0;
  const insightOverBudget = budgetStatus(insightUsed, insightTotal) === 'danger';
  const insightPct = insightTotal > 0 ? Math.round((insightUsed / insightTotal) * 100) : 0;
  const showGrowth =
    !!storyQ.data?.growth && storyQ.data.previousCount > 0 && storyQ.data.growth.categoryId !== attentionBudget?.id;
  const dateFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale === 'en' ? 'en-US' : 'zh-CN', {
        timeZone: familyQ.data?.timezone || 'UTC',
        month: 'long',
        day: 'numeric',
      }),
    [locale, familyQ.data?.timezone],
  );
  const title = periodLabel(period);
  const displayAmount = (amount: number) => (hidden ? '••••' : formatAmount(amount, amount < 0 ? '-' : ''));
  const balanceText = summary ? (hidden ? '••••' : formatAmount(summary.balance, summary.balance < 0 ? '-' : '')) : '';
  // Keep all three amounts at the same size, allowing long amounts on narrow screens.
  const amountSize = summary
    ? Math.max(
        11,
        Math.min(
          19,
          Math.floor(
            (width - 90) /
              3 /
              (Math.max(
                displayAmount(summary.totalIncome).length,
                displayAmount(summary.totalExpense).length,
                balanceText.length,
              ) *
                0.65),
          ),
        ),
      )
    : 19;
  const comparison =
    summary && data && storyQ.data && storyQ.data.previousCount > 0
      ? data.expense_amount === data.previous_expense_amount
        ? t('summary.expenseUnchanged')
        : t(isCurrent ? 'summary.expenseComparisonCurrent' : 'summary.expenseComparisonPast', {
            amount: formatAmount(Math.abs(data.expense_amount - data.previous_expense_amount), ''),
            direction: t(data.expense_amount > data.previous_expense_amount ? 'summary.more' : 'summary.less'),
          })
      : !storyQ.data
        ? t(storyQ.isError || storyQ.fetchStatus === 'paused' ? 'common.loadFailed' : 'common.loading')
        : t('summary.noComparison');

  const renderPeriodControl = (inHeader: boolean) => (
    <View style={[styles.periodBar, inHeader ? styles.navigationPeriodBar : { backgroundColor: colors.tint }]}>
      <Pressable
        style={styles.periodButton}
        accessibilityRole="button"
        accessibilityLabel={t('summary.previousMonth')}
        onPress={() => changePeriodFromControl(-1, inHeader)}
        disabled={!canPrev}
      >
        <SymbolView name="chevron.left" tintColor={canPrev ? palette.textSecondary : palette.iconMuted} size={18} />
      </Pressable>
      <Text
        numberOfLines={inHeader ? 1 : undefined}
        adjustsFontSizeToFit={inHeader}
        minimumFontScale={inHeader ? 0.8 : undefined}
        maxFontSizeMultiplier={inHeader ? 1.2 : undefined}
        accessibilityLabel={title}
        style={[
          styles.periodLabel,
          inHeader && styles.navigationPeriodLabel,
          { color: inHeader ? palette.textPrimary : colors.ink },
        ]}
      >
        {title}
      </Text>
      <Pressable
        style={styles.periodButton}
        accessibilityRole="button"
        accessibilityLabel={t('summary.nextMonth')}
        onPress={() => changePeriodFromControl(1, inHeader)}
        disabled={!canNext}
      >
        <SymbolView name="chevron.right" tintColor={canNext ? palette.textSecondary : palette.iconMuted} size={18} />
      </Pressable>
    </View>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.paper }]}>
      <Stack.Screen
        options={{
          ...fixedControlHeaderOptions(colors.paper),
          headerTitleAlign: 'center',
          headerTitle: () => (
            <View style={styles.navigationTitle}>
              <Animated.View
                pointerEvents={headerPeriodActive ? 'auto' : 'none'}
                accessibilityElementsHidden={!headerPeriodActive}
                importantForAccessibility={headerPeriodActive ? 'auto' : 'no-hide-descendants'}
                style={navigationPeriodStyle}
              >
                {renderPeriodControl(true)}
              </Animated.View>
              <Animated.View
                pointerEvents="none"
                accessibilityElementsHidden={headerPeriodActive}
                importantForAccessibility={headerPeriodActive ? 'no-hide-descendants' : 'auto'}
                style={[StyleSheet.absoluteFill, styles.navigationTitleOverlay, navigationTitleStyle]}
              >
                <Text
                  accessibilityRole="header"
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.2}
                  style={[styles.navigationTitleText, { color: palette.textPrimary }]}
                >
                  {t('summary.title')}
                </Text>
              </Animated.View>
            </View>
          ),
        }}
      />
      <SafeAreaView
        edges={['left', 'right']}
        style={[styles.flex, !usesNativeGlassHeader && !hasScrollableSummary && { paddingTop: periodBarHeight }]}
      >
        {showLoading ? (
          <View style={styles.center}>
            <ActivityIndicator color={palette.accent} />
          </View>
        ) : loadFailed ? (
          <SummaryLoadErrorState
            palette={palette}
            offline={!isNetworkAvailable()}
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
                catsQ.refetch({ cancelRefetch: false }),
                summaryQ.refetch({ cancelRefetch: false }),
              ]);
            }}
          />
        ) : !summary ? (
          <View style={styles.center} {...pan.panHandlers}>
            <SymbolView name="doc.text" tintColor={palette.iconMuted} size={48} />
            <Text style={{ color: palette.textSecondary }}>
              {isCurrent ? t('summary.noTxnsCurrent') : t('summary.noTxnsPast', { period: periodLabel(period) })}
            </Text>
            <Text style={{ color: palette.textHint, fontSize: 13 }}>
              {isCurrent ? t('summary.emptyAfterRecord') : t('summary.emptyPast')}
            </Text>
          </View>
        ) : (
          <View style={styles.flex} {...pan.panHandlers}>
            <Animated.ScrollView
              key={period}
              ref={scrollRef}
              contentInsetAdjustmentBehavior={usesNativeGlassHeader ? 'never' : 'automatic'}
              contentInset={usesNativeGlassHeader ? { top: headerHeight } : undefined}
              contentOffset={{ x: 0, y: periodView.scrollDistance - (usesNativeGlassHeader ? headerHeight : 0) }}
              scrollIndicatorInsets={usesNativeGlassHeader ? { top: headerHeight + periodBarHeight } : undefined}
              contentContainerStyle={[styles.content, { paddingTop: periodBarHeight }]}
              onLayout={(event) => {
                scrollLayout.current.viewportHeight = event.nativeEvent.layout.height;
                restoreScrollPosition();
              }}
              onContentSizeChange={(_width, height) => {
                scrollLayout.current.contentHeight = height;
                restoreScrollPosition();
              }}
              onScroll={onScroll}
              scrollEventThrottle={16}
            >
              <View
                style={[
                  styles.coverBox,
                  { minHeight: Math.max(width / 3, compact ? 132 : 124), backgroundColor: '#FEFCFA' },
                ]}
              >
                <Image
                  source={require('@/assets/images/monthly-summary-cover-v2.png')}
                  style={StyleSheet.absoluteFill}
                  contentFit="contain"
                  contentPosition="right center"
                  accessible={false}
                />
                <View style={styles.coverText}>
                  <Text style={[styles.coverTitle, { color: '#10213B' }]}>
                    {t('summary.coverTitle', { period: Number(period.slice(5)) })}
                  </Text>
                  <Text style={[styles.coverSubtitle, { color: '#46576B' }]}>
                    {isCurrent ? t('summary.untilDate', { date: dateFormatter.format(new Date()) }) + ' · ' : ''}
                    {t('summary.recordedSoFar', { count: summary.count })}
                  </Text>
                </View>
              </View>

              <View style={[styles.hero, { borderColor: colors.line, backgroundColor: palette.card }]}>
                <View style={styles.heroRow}>
                  <SummaryStat
                    fontSize={amountSize}
                    label={t('record.income')}
                    value={displayAmount(summary.totalIncome)}
                    color={colors.ink}
                    labelColor={colors.secondary}
                  />
                  <View style={[styles.statDivider, { backgroundColor: colors.line }]} />
                  <SummaryStat
                    fontSize={amountSize}
                    label={t('record.expense')}
                    value={displayAmount(summary.totalExpense)}
                    color={colors.ink}
                    labelColor={colors.secondary}
                  />
                  <View style={[styles.statDivider, { backgroundColor: colors.line }]} />
                  <SummaryStat
                    fontSize={amountSize}
                    label={t('summary.balanceLabel')}
                    value={balanceText}
                    color={colors.ink}
                    labelColor={colors.secondary}
                    highlight={colors.tint}
                  />
                </View>
                <View style={[styles.comparison, { backgroundColor: colors.tint }]}>
                  <SymbolView name="info.circle" size={17} tintColor={colors.blueInk} />
                  <Text style={[styles.comparisonText, { color: colors.ink }]}>
                    {hidden ? t('summary.amountsHidden') : comparison}
                  </Text>
                </View>
              </View>

              {storyQ.data ? (
                <>
                  {!hidden && (showBudgetInsight || showGrowth || storyQ.data.categories.length > 0) && (
                    <View style={styles.section}>
                      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t('summary.highlights')}</Text>
                      {showBudgetInsight && (
                        <View style={[styles.insight, { backgroundColor: colors.tint }]}>
                          <View style={[styles.insightIcon, { backgroundColor: palette.card }]}>
                            <SymbolView
                              name={attentionBudget ? categoryIcon(attentionBudget.id) : 'chart.bar'}
                              size={28}
                              tintColor={colors.blueInk}
                            />
                          </View>
                          <View style={[styles.insightDivider, { backgroundColor: colors.blue }]} />
                          <View style={styles.insightBody}>
                            <Text style={[styles.insightTitle, { color: colors.ink }]}>
                              {t('summary.budgetInsight', {
                                name: attentionBudget ? categoryName(attentionBudget.id) : t('summary.familyBudget'),
                                pct: insightPct,
                              })}
                            </Text>
                            <View style={styles.insightProgress}>
                              <StatementProgress
                                value={insightPct / 100}
                                color={insightOverBudget ? palette.overBudget.fill : colors.progress}
                                track={colors.track}
                                textColor={insightOverBudget ? palette.overBudget.label : colors.ink}
                                label={t('summary.budgetUsed', {
                                  used: displayAmount(insightUsed),
                                  total: displayAmount(insightTotal),
                                })}
                              />
                            </View>
                          </View>
                        </View>
                      )}
                      {showGrowth && storyQ.data.growth && (
                        <View style={[styles.insight, { backgroundColor: colors.tint }]}>
                          <View style={[styles.insightIcon, { backgroundColor: palette.card }]}>
                            <SymbolView
                              name={categoryIcon(storyQ.data.growth.categoryId)}
                              size={28}
                              tintColor={colors.blueInk}
                            />
                          </View>
                          <View style={[styles.insightDivider, { backgroundColor: colors.blue }]} />
                          <View style={styles.insightBody}>
                            <Text style={[styles.insightTitle, { color: colors.ink }]}>
                              {t(isCurrent ? 'summary.categoryGrowthCurrent' : 'summary.categoryGrowth', {
                                category: categoryName(storyQ.data.growth.categoryId),
                                amount: displayAmount(storyQ.data.growth.amount - storyQ.data.growth.previousAmount),
                              })}
                            </Text>
                            <Text style={[styles.bodyText, { color: colors.secondary }]}>
                              {t('summary.categoryThisMonth', { amount: displayAmount(storyQ.data.growth.amount) })}
                            </Text>
                          </View>
                        </View>
                      )}
                      {!showBudgetInsight && !showGrowth && storyQ.data.categories[0] && (
                        <View style={[styles.insight, { backgroundColor: colors.tint }]}>
                          <View style={[styles.insightIcon, { backgroundColor: palette.card }]}>
                            <SymbolView
                              name={categoryIcon(storyQ.data.categories[0].categoryId)}
                              size={28}
                              tintColor={colors.blueInk}
                            />
                          </View>
                          <View style={styles.insightBody}>
                            <Text style={[styles.insightTitle, { color: colors.ink }]}>
                              {categoryName(storyQ.data.categories[0].categoryId)}
                            </Text>
                            <Text style={[styles.bodyText, { color: colors.secondary }]}>
                              {t('summary.categoryThisMonth', {
                                amount: displayAmount(storyQ.data.categories[0].amount),
                              })}
                            </Text>
                          </View>
                        </View>
                      )}
                    </View>
                  )}

                  <View style={styles.section}>
                    <View style={[styles.sectionHeading, compact && styles.stack]}>
                      <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t('summary.spendingStory')}</Text>
                      <Text style={[styles.caption, { color: colors.secondary }]}>{t('summary.dailySpending')}</Text>
                    </View>
                    {storyQ.data.categories.map((item) => {
                      const ratio =
                        data && data.consumption_expense_amount > 0 ? item.amount / data.consumption_expense_amount : 0;
                      return (
                        <View key={item.categoryId} style={[styles.categoryRow, { borderBottomColor: colors.line }]}>
                          <SymbolView name={categoryIcon(item.categoryId)} size={22} tintColor={colors.ink} />
                          <View style={styles.categoryLabel}>
                            <Text style={[styles.bodyText, { color: colors.ink }]}>
                              {categoryName(item.categoryId)}
                            </Text>
                            <Text style={[styles.caption, { color: colors.secondary }]}>
                              {displayAmount(item.amount)}
                            </Text>
                          </View>
                          {!hidden && (
                            <View style={styles.categoryProgress}>
                              <StatementProgress
                                value={ratio}
                                color={colors.progress}
                                track={colors.track}
                                textColor={colors.ink}
                                label={`${Math.round(ratio * 100)}%`}
                              />
                            </View>
                          )}
                          {hidden && <Text style={[styles.share, { color: colors.secondary }]}>••••</Text>}
                        </View>
                      );
                    })}
                    {storyQ.data.categories.length === 0 ? (
                      <Text style={[styles.bodyText, { color: colors.secondary }]}>{t('summary.noDailySpending')}</Text>
                    ) : (
                      <View style={[styles.sectionHeading, compact && styles.stack]}>
                        <Text style={[styles.caption, { color: colors.secondary }]}>
                          {hidden
                            ? '••••'
                            : t('summary.otherSpending', {
                                amount: displayAmount(
                                  remainingCategoryAmount(
                                    data?.consumption_expense_amount ?? 0,
                                    storyQ.data.categories,
                                  ),
                                ),
                              })}
                        </Text>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => router.push('/(tabs)/report')}
                          style={styles.reportLink}
                        >
                          <Text style={[styles.caption, { color: colors.blueInk }]}>{t('summary.viewReport')}</Text>
                          <SymbolView name="chevron.right" size={10} tintColor={colors.blueInk} />
                        </Pressable>
                      </View>
                    )}
                  </View>
                </>
              ) : (
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t('summary.spendingStory')}</Text>
                  {storyQ.isError || storyQ.fetchStatus === 'paused' ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => void storyQ.refetch()}
                      style={styles.reportLink}
                    >
                      <Text style={{ color: colors.blueInk }}>
                        {t('common.loadFailed')} · {t('common.retry')}
                      </Text>
                    </Pressable>
                  ) : (
                    <ActivityIndicator color={colors.blue} />
                  )}
                </View>
              )}

              <View style={styles.section}>
                <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t('summary.ourBudget')}</Text>
                <View style={[styles.budgetCard, { borderColor: colors.line, backgroundColor: palette.card }]}>
                  {budgetQ.isError ||
                  budgetProgressQ.isError ||
                  (!budgetQ.data && budgetQ.fetchStatus === 'paused') ||
                  (!!budget && !budgetUsage && budgetProgressQ.fetchStatus === 'paused') ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => {
                        void budgetQ.refetch();
                        if (budget) void budgetProgressQ.refetch();
                      }}
                    >
                      <Text style={{ color: colors.blueInk }}>
                        {t('common.loadFailed')} · {t('common.retry')}
                      </Text>
                    </Pressable>
                  ) : !budgetQ.data || (!!budget && !budgetUsage) ? (
                    <ActivityIndicator color={colors.blue} />
                  ) : !budget ? (
                    <Text style={[styles.bodyText, { color: colors.secondary }]}>{t('summary.noBudget')}</Text>
                  ) : (
                    <>
                      <View style={[styles.budgetNumbers, compact && styles.stack]}>
                        <Text style={[styles.bodyText, { color: colors.ink }]}>
                          {hidden
                            ? '••••'
                            : t('summary.budgetUsed', {
                                used: displayAmount(budgetUsage?.usedAmount ?? 0),
                                total: displayAmount(budget.total_amount),
                              })}
                        </Text>
                        <Text
                          style={[
                            styles.bodyText,
                            { color: budgetLevel === 'danger' ? palette.state.danger.foreground : colors.ink },
                          ]}
                        >
                          {hidden
                            ? '••••'
                            : t(budgetLevel === 'danger' ? 'summary.budgetOver' : 'summary.budgetRemaining', {
                                amount: displayAmount(Math.abs(budget.total_amount - (budgetUsage?.usedAmount ?? 0))),
                              })}
                        </Text>
                      </View>
                      {!hidden && budget.total_amount > 0 && (
                        <View style={styles.budgetProgress}>
                          <View style={styles.flex}>
                            <StatementProgress
                              value={budgetRatio}
                              color={budgetLevel === 'danger' ? palette.overBudget.fill : colors.progress}
                              track={colors.track}
                              textColor={budgetLevel === 'danger' ? palette.overBudget.label : colors.ink}
                              label={`${Math.round(budgetRatio * 100)}%`}
                            />
                          </View>
                        </View>
                      )}
                    </>
                  )}
                </View>
              </View>

              {storyQ.data && (
                <View style={styles.section}>
                  <Text style={[styles.sectionTitle, { color: colors.ink }]}>{t('summary.largeExpenses')}</Text>
                  <View style={[styles.expenseCard, { borderColor: colors.line, backgroundColor: palette.card }]}>
                    {storyQ.data.expenses.length === 0 ? (
                      <Text style={[styles.bodyText, { color: colors.secondary, padding: 14 }]}>
                        {t('summary.noDailySpending')}
                      </Text>
                    ) : (
                      storyQ.data.expenses.map((item, index) => (
                        <Pressable
                          key={item.id}
                          accessibilityRole="button"
                          disabled={hidden}
                          onPress={() => setSelection({ id: item.id, period })}
                          style={[
                            styles.expenseRow,
                            index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
                          ]}
                        >
                          <Text style={[styles.expenseDate, { color: colors.secondary }]}>
                            {dateFormatter.format(new Date(item.occurredAt))}
                          </Text>
                          <Text style={[styles.expenseCategory, { color: colors.ink }]}>
                            {categoryName(item.categoryId)}
                          </Text>
                          <Text style={[styles.expenseAmount, { color: colors.ink }]}>
                            {displayAmount(item.amount)}
                          </Text>
                        </Pressable>
                      ))
                    )}
                  </View>
                  <Text style={[styles.participants, { color: colors.secondary }]}>
                    {t('summary.participants', { count: storyQ.data.participantCount })}
                  </Text>
                </View>
              )}
              {selectedId && !detailTransaction && (
                <View style={styles.section}>
                  {transactionQ.isError || transactionQ.fetchStatus === 'paused' ? (
                    <Pressable accessibilityRole="button" onPress={() => void transactionQ.refetch()}>
                      <Text style={{ color: colors.blueInk }}>
                        {t('common.loadFailed')} · {t('common.retry')}
                      </Text>
                    </Pressable>
                  ) : transactionQ.isSuccess ? (
                    <Text style={{ color: colors.secondary }}>{t('summary.entryUnavailable')}</Text>
                  ) : (
                    <ActivityIndicator color={colors.blue} />
                  )}
                </View>
              )}
              <View style={styles.closing}>
                <Image
                  source={require('@/assets/images/monthly-summary-divider.svg')}
                  style={styles.closingDivider}
                  contentFit="contain"
                  accessible={false}
                />
                <Text style={[styles.closingText, { color: colors.ink }]}>
                  {t(isCurrent ? 'summary.progressFootnote' : 'summary.warmCount', { count: summary.count })}
                </Text>
              </View>
            </Animated.ScrollView>
          </View>
        )}
        {usesNativeGlassHeader && <FixedHeaderBackdrop height={headerHeight} />}
        <Animated.View
          onLayout={(event) => setPeriodBarHeight(event.nativeEvent.layout.height)}
          pointerEvents={headerPeriodActive ? 'none' : 'box-none'}
          accessibilityElementsHidden={headerPeriodActive}
          importantForAccessibility={headerPeriodActive ? 'no-hide-descendants' : 'auto'}
          style={[styles.fixedControl, { top: usesNativeGlassHeader ? headerHeight : 0 }, fixedPeriodStyle]}
        >
          {renderPeriodControl(false)}
        </Animated.View>
      </SafeAreaView>
      <TransactionDetailSheet
        visible={!hidden && !!selectedId && !!detailTransaction}
        transaction={detailTransaction}
        onClose={() => setSelection(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  fixedControl: { position: 'absolute', left: 0, right: 0, zIndex: 1 },
  navigationTitle: { alignItems: 'center', justifyContent: 'center', maxWidth: '100%', flexShrink: 1 },
  navigationTitleOverlay: { alignItems: 'center', justifyContent: 'center' },
  navigationTitleText: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  navigationPeriodBar: { marginVertical: 0, maxWidth: '100%' },
  navigationPeriodLabel: { fontWeight: '600' },
  periodBar: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: 24,
    marginVertical: PERIOD_BAR_VERTICAL_MARGIN,
    maxWidth: '90%',
  },
  periodLabel: { fontSize: 17, fontWeight: '500', textAlign: 'center', flexShrink: 1, paddingHorizontal: 6 },
  periodButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[2] },
  content: { paddingHorizontal: 16, paddingBottom: 40, gap: 24 },
  coverBox: {
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: '#FCF6EC',
  },
  coverText: { width: '66%', gap: 10, paddingVertical: 16 },
  coverTitle: { fontSize: 23, lineHeight: 30, fontWeight: '400' },
  coverSubtitle: { fontSize: 13, lineHeight: 20 },
  hero: { padding: 10, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, gap: 14 },
  heroRow: { flexDirection: 'row', alignItems: 'center' },
  statDivider: { width: StyleSheet.hairlineWidth, height: 42, marginHorizontal: 4 },
  comparison: {
    borderRadius: 9,
    paddingVertical: 10,
    paddingHorizontal: 10,
    gap: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  comparisonText: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
  section: { gap: 12 },
  sectionTitle: { fontSize: 21, lineHeight: 28, fontWeight: '400', flexShrink: 1 },
  sectionHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 6 },
  stack: { flexDirection: 'column', alignItems: 'flex-start', gap: 6 },
  caption: { fontSize: 12, lineHeight: 18 },
  bodyText: { fontSize: 14, lineHeight: 21, flexShrink: 1 },
  insight: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 14, padding: 14 },
  insightIcon: { width: 44, height: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  insightDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch' },
  insightBody: { flex: 1, gap: 6 },
  insightTitle: { fontSize: 16, lineHeight: 23, fontWeight: '400' },
  insightProgress: { alignSelf: 'stretch' },
  categoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 10,
  },
  categoryLabel: { width: '25%', gap: 2 },
  categoryProgress: { flex: 1 },
  share: { minWidth: 36, textAlign: 'right', fontSize: 14 },
  reportLink: { flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44 },
  budgetCard: { padding: 14, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 12 },
  budgetNumbers: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  budgetProgress: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  expenseCard: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 12 },
  expenseRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 14, minHeight: 48 },
  expenseDate: { width: '24%', fontSize: 13, flexShrink: 1 },
  expenseCategory: { flex: 1, fontSize: 14 },
  expenseAmount: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'], flexShrink: 1 },
  participants: { fontSize: 12, lineHeight: 18, textAlign: 'center' },
  closing: { alignItems: 'center', gap: 16, paddingVertical: 6 },
  closingDivider: { width: '80%', height: 24 },
  closingText: { fontSize: 16, lineHeight: 25, textAlign: 'center' },
});
