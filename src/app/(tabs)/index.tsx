/**
 * 首页（Tab 1）：本月概览卡 + 月度总结条 + 按日分组流水列表。
 * 内容主体用 @expo/ui/swift-ui 原生渲染；外层脚手架（标题栏 / FAB / 状态页）用 RN。
 */
import { Button, Host, List, Section, Spacer, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityHint,
  accessibilityLabel,
  buttonStyle,
  contentShape,
  font,
  foregroundStyle,
  frame,
  glassEffect,
  labelStyle,
  listRowBackground,
  listRowInsets,
  listRowSeparator,
  listSectionSpacing,
  listStyle,
  onAppear,
  scrollDisabled,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import {
  DEFAULT_ACCOUNTING_PREFS,
  useAccountingPrefs,
  useBudget,
  useBudgetProgress,
  useHiddenCategoryIds,
  useReportAnalytics,
  useAllCategories,
  useCategoryLayout,
  useFamilyMembers,
  useHomeDashboard,
  useHomeTransactionFeed,
  useMyFamily,
  useMyProfile,
  useSaveAccountingPrefs,
  useSoftDeleteTransaction,
  type Transaction,
} from '@/api';
import { ThemedText } from '@/components/themed-text';
import { toast } from '@/components/toast';
import { Space, TabBarInset, useCategoryColors, usePalette } from '@/constants/design';
import {
  DayGroup,
  EndOfListHint,
  InsightBanner,
  PulseCard,
  PulseCardSkeleton,
  type AvatarInfo,
  type RowData,
} from '@/features/home/components';
import {
  getHomeCalendar,
  nearestBudgetCategory,
  resolveHomeOverview,
  retryHomeMetric,
} from '@/features/home/home-dashboard';
import { HomeMetricCards } from '@/features/home/metric-cards';
import { flattenHomeTransactionPages } from '@/features/home/home-data';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { useAvatarFiles } from '@/features/home/use-avatar-files';
import { FirstRecordCelebration } from '@/features/record/first-record-celebration';
import { RecordSheet } from '@/features/record/record-sheet';
import { HeaderSearchButton } from '@/features/search/search-provider';
import { HOME_HEADER_ESTIMATED_HEIGHT, useManualCollapsibleHeader } from '@/features/shared/use-collapsible-header';
import { alertOk, displayCategoryName, t, useLocalePreference } from '@/i18n';
import { useSession } from '@/lib/auth';
import { isNetworkAvailable, requestNetworkRecovery } from '@/lib/query-network';
import { buildCategoryHierarchy, displayedCategoryColorKey } from '@/lib/category-hierarchy';
import { categorySwatchColor, categorySymbol } from '@/lib/category-style';
import {
  clockTime,
  currentPeriod,
  dayKey,
  greetingPeriodForHour,
  humanDay,
  msUntilNextGreeting,
  previousPeriod,
  randomGreetingVariant,
  signForType,
} from '@/lib/format';

type Group = { key: string; label: string; totalCents: number; rows: RowData[] };

/** 常驻 FAB 的 SF Symbol 尺寸；调大 / 调小此值不会改变 56pt 触控面。 */
const RECORD_FAB_ICON_SIZE = 28;
const RECORD_FAB_SIDE_KEY = 'homebook:record-fab-side';
type RecordFabSide = 'left' | 'right';

/**
 * 首页内容间距：在这里统一微调 Hero、日期汇总行与流水 Item，避免三处各自维护数值。
 * - hero：卡片内容相对卡片边缘的水平内边距，与流水 Item 的设计内边距 Space[4] 一致；会同时影响进度条宽度。
 * - dayHeaderHorizontal：如「今天  +¥…」的页面左右边距。
 * - transactionRow：流水 Item 内容相对分组卡片边缘的内边距。
 */
const HOME_CONTENT_INSETS = {
  hero: { horizontal: Space[4] },
  dayHeaderHorizontal: Space[6],
  transactionRow: { horizontal: Space[4], vertical: Space[1] },
} as const;

/** 零值脉搏卡约占高度，含分组列表行的上下留白。空状态高度按它从剩余视口里扣掉。 */
const EMPTY_HERO_RESERVE = 196;

/**
 * SwiftUI Button 提供原生按压态和触控。
 * 浮层定位仍留在 RN 壳上，避免 SwiftUI Host 与页面滚动容器争夺布局所有权。
 */
function RecordFloatingActionButton({ onPress, iconColor }: { onPress: () => void; iconColor: string }) {
  const { width } = useWindowDimensions();
  const travel = Math.max(0, width - 56 - Space[4] * 2);
  const [side, setSide] = useState<RecordFabSide>('right');
  const [ready, setReady] = useState(false);
  const position = useSharedValue(0);
  const start = useSharedValue(0);
  const dragging = useSharedValue(false);

  useEffect(() => {
    let mounted = true;
    void AsyncStorage.getItem(RECORD_FAB_SIDE_KEY)
      .then((value) => {
        if (mounted && value === 'left') {
          setSide('left');
        }
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setReady(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (ready) position.set(withSpring(side === 'left' ? -travel : 0, { duration: 300, dampingRatio: 1 }));
  }, [position, ready, side, travel]);

  const saveSide = useCallback((next: RecordFabSide) => {
    setSide(next);
    void AsyncStorage.setItem(RECORD_FAB_SIDE_KEY, next).catch(() => {});
  }, []);

  const pan = Gesture.Pan()
    .activateAfterLongPress(350)
    .onStart(() => {
      cancelAnimation(position);
      start.set(position.get());
      dragging.set(true);
    })
    .onUpdate((event) => position.set(Math.max(-travel, Math.min(0, start.get() + event.translationX))))
    .onEnd(() => {
      const next = position.get() < -travel / 2 ? 'left' : 'right';
      position.set(withSpring(next === 'left' ? -travel : 0, { duration: 300, dampingRatio: 1 }));
      scheduleOnRN(saveSide, next);
    })
    .onFinalize((_event, success) => {
      if (!success && dragging.get()) position.set(withSpring(start.get(), { duration: 300, dampingRatio: 1 }));
      dragging.set(false);
    });
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ translateX: position.get() }] }));

  if (!ready) return null;
  return (
    <GestureHandlerRootView style={styles.fabLayer} pointerEvents="box-none">
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[styles.fabHost, animatedStyle]}
          accessible
          accessibilityRole="button"
          accessibilityLabel={t('home.recordCta')}
          accessibilityHint={t('home.recordDragA11yHint')}
          accessibilityActions={[
            { name: 'move', label: t(side === 'left' ? 'home.moveRecordRight' : 'home.moveRecordLeft') },
          ]}
          onAccessibilityAction={(event) => {
            if (event.nativeEvent.actionName === 'move') {
              const next = side === 'left' ? 'right' : 'left';
              position.set(withSpring(next === 'left' ? -travel : 0, { duration: 300, dampingRatio: 1 }));
              saveSide(next);
            }
          }}
          onAccessibilityTap={onPress}
        >
          <Host matchContents>
            <Button
              label={t('home.recordCta')}
              systemImage="plus"
              onPress={onPress}
              modifiers={[
                buttonStyle('plain'),
                labelStyle('iconOnly'),
                font({ size: RECORD_FAB_ICON_SIZE, weight: 'medium' }),
                foregroundStyle(iconColor),
                frame({ width: 56, height: 56 }),
                contentShape(shapes.circle()),
                glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
                accessibilityLabel(t('home.recordCta')),
                accessibilityHint(t('home.recordA11yHint')),
              ]}
            />
          </Host>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

/** 月末「家里一起记下了 N 笔」提示条的关闭记忆（存被关闭的周期 YYYY-MM，本月内不再出现）。 */
const COUNT_BANNER_DISMISSED_KEY = 'home.countBannerDismissedPeriod';
/** 月初「上月总结来啦」提示条的关闭记忆（存上月周期 YYYY-MM，本周期不再出现）。 */
const LAST_MONTH_REMINDER_DISMISSED_KEY = 'home.lastMonthReminderDismissedPeriod';

export default function HomeScreen() {
  const palette = usePalette();
  const { locale } = useLocalePreference();
  const catColors = useCategoryColors();
  const insets = useSafeAreaInsets();
  // 问候语按当前时刻计算。从后台回到前台，或跨过清晨 / 中午 / 下午 / 晚上的切换点时刷新。
  const [now, setNow] = useState(() => new Date());
  const [greetingVariant, setGreetingVariant] = useState(() => randomGreetingVariant());
  useEffect(() => {
    const refresh = () => {
      setNow(new Date());
      setGreetingVariant(randomGreetingVariant());
    };
    const appSub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    const timer = setTimeout(refresh, msUntilNextGreeting(now));
    return () => {
      appSub.remove();
      clearTimeout(timer);
    };
  }, [now]);
  const { scrollGeometry, headerHeight, headerStyle, onHeaderLayout } = useManualCollapsibleHeader(
    insets.top + HOME_HEADER_ESTIMATED_HEIGHT,
    insets.top,
  );
  const { session } = useSession();
  const profileQ = useMyProfile();
  const familyQ = useMyFamily();
  const membersQ = useFamilyMembers();
  const categoriesQ = useAllCategories();
  const hiddenCategoriesQ = useHiddenCategoryIds();
  const layoutQ = useCategoryLayout();
  const categoryHierarchy = useMemo(
    () => buildCategoryHierarchy(categoriesQ.data ?? [], layoutQ.data ?? []),
    [categoriesQ.data, layoutQ.data],
  );
  const { width: screenWidth, fontScale } = useWindowDimensions();
  const [calendarNow, setCalendarNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setCalendarNow(new Date()), 60_000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setCalendarNow(new Date());
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, []);
  const calendar = getHomeCalendar(familyQ.data, calendarNow);
  // A fallback key is never queried until the household time zone is available.
  const period = calendar?.period ?? currentPeriod(calendarNow);
  const prevPeriodStr = previousPeriod(period);
  const familyId = familyQ.data?.id ?? profileQ.data?.current_family_id ?? null;
  const dashboardQ = useHomeDashboard(period, !!session && !!calendar);
  const previousDashboardQ = useHomeDashboard(prevPeriodStr, !!session && !!calendar && calendar.today.getDate() <= 7);
  const transactionsQ = useHomeTransactionFeed(familyId);
  const hasCurrentBudget =
    !!calendar &&
    !!familyQ.data &&
    dashboardQ.data?.family_id === familyQ.data.id &&
    (dashboardQ.data?.budget_total_amount ?? 0) > 0;
  const budgetQ = useBudget(period, hasCurrentBudget);
  const budgetProgressQ = useBudgetProgress(period, hasCurrentBudget);
  const todayQ = useReportAnalytics(
    {
      start: calendar?.todayKey ?? '',
      end: calendar?.tomorrowKey ?? '',
      previousStart: calendar?.yesterdayKey ?? '',
      historyStart: calendar?.yesterdayKey ?? '',
      memberIds: [],
      categoryIds: [],
    },
    hasCurrentBudget,
  );
  const nearest =
    budgetQ.data && budgetProgressQ.data && categoriesQ.data && hiddenCategoriesQ.data
      ? nearestBudgetCategory(
          budgetQ.data.categories,
          budgetProgressQ.data.byCategory,
          categoriesQ.data,
          hiddenCategoriesQ.data,
        )
      : null;
  const nearestCategory = nearest
    ? (categoriesQ.data ?? []).find((category) => category.id === nearest.category_id)
    : null;
  const metricCategory =
    nearest && nearestCategory
      ? {
          name: displayCategoryName(nearestCategory.name, nearestCategory.is_system),
          symbol: categorySymbol(nearestCategory.icon, 'expense'),
          used: nearest.used,
          amount: nearest.amount,
        }
      : null;
  const [retryingMetric, setRetryingMetric] = useState<'today' | 'category' | null>(null);
  const metricRetryInFlight = useRef(false);
  const metricMounted = useRef(true);
  useEffect(() => {
    metricMounted.current = true;
    return () => {
      metricMounted.current = false;
    };
  }, []);
  const retryMetric = async (metric: 'today' | 'category') => {
    if (metricRetryInFlight.current) return;
    metricRetryInFlight.current = true;
    setRetryingMetric(metric);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let active = true;
    try {
      await Promise.race([
        retryHomeMetric({
          recover: async () => (await requestNetworkRecovery()) && active && metricMounted.current,
          isReady: () => active && metricMounted.current && onlineManager.isOnline(),
          identityFailed: familyQ.isError || profileQ.isError,
          refreshIdentity: () =>
            Promise.allSettled([familyQ.refetch({ cancelRefetch: false }), profileQ.refetch({ cancelRefetch: false })]),
          refreshMetric: () =>
            metric === 'today'
              ? todayQ.refetch({ cancelRefetch: false })
              : Promise.allSettled([
                  budgetQ.refetch({ cancelRefetch: false }),
                  budgetProgressQ.refetch({ cancelRefetch: false }),
                  categoriesQ.refetch({ cancelRefetch: false }),
                  hiddenCategoriesQ.refetch({ cancelRefetch: false }),
                ]),
        }),
        new Promise<void>((resolve) => {
          timeout = setTimeout(resolve, 8_000);
        }),
      ]);
    } catch {
      // A failed retry keeps the card's recoverable error state.
    } finally {
      active = false;
      if (timeout) clearTimeout(timeout);
      metricRetryInFlight.current = false;
      if (metricMounted.current) setRetryingMetric(null);
    }
  };

  // 记账设置偏好（accounting_preferences，个人级）：金额隐私 + 首页月度总结横幅开关等。
  const accountingPrefsQ = useAccountingPrefs();
  const accountingPrefs = accountingPrefsQ.data ?? DEFAULT_ACCOUNTING_PREFS;
  const saveAccountingPrefs = useSaveAccountingPrefs();

  // 脉搏卡只消费完整账期的服务端概览；不再依赖首页流水首屏页。
  // 无家庭时 RPC 成功但无行，data 为 null；这是空态，不能继续显示「加载中」。
  const identityUnavailable = !isNetworkAvailable() || familyQ.isError || profileQ.isError;
  const dashboardMatchesFamily = !dashboardQ.data || dashboardQ.data.family_id === familyQ.data?.id;
  const overview = resolveHomeOverview({
    isPending: familyQ.data === null ? false : !calendar || dashboardQ.isPending || !dashboardMatchesFamily,
    isError:
      (!calendar && familyQ.data !== null && (identityUnavailable || !!familyQ.data)) ||
      dashboardQ.isError ||
      (dashboardQ.fetchStatus === 'paused' && identityUnavailable),
    data: familyQ.data === null ? null : calendar && dashboardMatchesFamily ? dashboardQ.data : undefined,
  });

  // 月初「上月总结来啦」轻提醒（前 7 天，且上月有记账）。
  const prevMonthHasData = (previousDashboardQ.data?.transaction_count ?? 0) > 0;
  const [lastMonthReminderDismissed, setLastMonthReminderDismissed] = useState(false);
  // 月度总结横幅入口可在「记账设置」关闭（show_monthly_summary_entry，默认开）。
  const showLastMonthReminder =
    accountingPrefs.show_monthly_summary_entry &&
    !!calendar &&
    calendar.today.getDate() <= 7 &&
    prevMonthHasData &&
    !lastMonthReminderDismissed;

  // 月度总结为独立 push 页（/summary）；card 点击落本月至今、月初提醒落上月，靠 period 参数区分。
  const router = useRouter();
  const openSummary = (period: string) => router.push({ pathname: '/summary', params: { period } });
  // 预算设置（降级态户主 CTA）。

  // 记账面板状态：editing=null 为新建，否则编辑该流水。
  const [sheet, setSheet] = useState<{ open: boolean; editing: Transaction | null; familyId: string }>({
    open: false,
    editing: null,
    familyId: '',
  });
  // 保存成功的顶部轻提示。
  // 首次记账庆祝：保存时标记 pending，待记账面板关闭动画结束（onDismiss）后再弹，避免叠在面板上。
  const [celebrate, setCelebrate] = useState(false);
  const pendingCelebrateRef = useRef(false);

  // 流水详情弹窗（点击列表项 → 只读详情；编辑/删除走左滑）。
  const [detail, setDetail] = useState<{ open: boolean; txn: Transaction | null }>({ open: false, txn: null });
  const softDeleteM = useSoftDeleteTransaction();

  // 金额显隐（眼睛）：统一到「记账设置 → 金额隐私模式」的服务端偏好（accountingPrefs 见上），
  // 跨设备一致；点眼睛即 toggle 该偏好（乐观更新）。
  const amountsHidden = accountingPrefsQ.data ? accountingPrefs.amount_privacy : true;
  const toggleAmounts = useCallback(() => {
    if (!accountingPrefsQ.data) return;
    saveAccountingPrefs.mutate({ ...accountingPrefs, amount_privacy: !accountingPrefs.amount_privacy });
  }, [saveAccountingPrefs, accountingPrefs, accountingPrefsQ.data]);

  // 月末计数提示条的「已关闭」记忆：关掉后本月内不再出现。
  const [countBannerDismissed, setCountBannerDismissed] = useState(false);
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(COUNT_BANNER_DISMISSED_KEY).then((v) => {
      if (active) setCountBannerDismissed(v === period);
    });
    return () => {
      active = false;
    };
  }, [period]);
  const dismissCountBanner = () => {
    AsyncStorage.setItem(COUNT_BANNER_DISMISSED_KEY, period);
    setCountBannerDismissed(true);
  };
  useEffect(() => {
    AsyncStorage.getItem(LAST_MONTH_REMINDER_DISMISSED_KEY).then((v) => {
      setLastMonthReminderDismissed(v === prevPeriodStr);
    });
  }, [prevPeriodStr]);
  const dismissLastMonthReminder = () => {
    AsyncStorage.setItem(LAST_MONTH_REMINDER_DISMISSED_KEY, prevPeriodStr);
    setLastMonthReminderDismissed(true);
  };

  const transactions = useMemo(
    () => flattenHomeTransactionPages(transactionsQ.data?.pages ?? []),
    [transactionsQ.data?.pages],
  );
  const avatarMemberIds = useMemo(
    () =>
      new Set(
        transactions.flatMap((transaction) =>
          transaction.last_editor_user_id && transaction.last_editor_user_id !== transaction.recorder_user_id
            ? [transaction.recorder_user_id, transaction.last_editor_user_id]
            : [transaction.recorder_user_id],
        ),
      ),
    [transactions],
  );
  // 成员头像 → 本地缓存路径（仅预取已加载流水中涉及的成员）。
  const avatarFiles = useAvatarFiles(membersQ.data ?? [], avatarMemberIds);
  const categoryNameById = useMemo(() => {
    void locale;
    return new Map(
      (categoriesQ.data ?? []).map((category) => [category.id, displayCategoryName(category.name, category.is_system)]),
    );
  }, [categoriesQ.data, locale]);

  const { groups } = useMemo(() => {
    const txns = transactions;
    const cats = categoriesQ.data ?? [];
    const members = membersQ.data ?? [];
    const catById = new Map(cats.map((c) => [c.id, c]));
    const memberById = new Map(members.map((m) => [m.id, m]));
    const myId = profileQ.data?.id;
    const myNick = profileQ.data?.nickname;
    const memberFallback = t('common.member');
    const uncategorized = t('common.uncategorized');

    // 用户 → 头像信息（真实照片本地路径，缺图回退为共用的昵称渐变头像）。
    const avatarOf = (userId: string): AvatarInfo => {
      const nick = (userId === myId ? myNick : memberById.get(userId)?.nickname) ?? memberFallback;
      return { uri: avatarFiles.get(userId) ?? null, nickname: nick };
    };

    const map = new Map<string, Group>();
    void locale;
    for (const txn of txns) {
      const cat = catById.get(txn.category_id);
      const ttype = (txn.type === 'income' ? 'income' : 'expense') as 'income' | 'expense';
      const key = dayKey(txn.occurred_at);
      const group =
        map.get(key) ??
        (() => {
          const g: Group = { key, label: humanDay(txn.occurred_at), totalCents: 0, rows: [] };
          map.set(key, g);
          return g;
        })();
      group.totalCents += txn.type === 'income' ? txn.amount : -txn.amount;

      // 被「他人」修改过：显示修改者头像，时间切到最新修改时间；否则用记账时间。
      const editedByOther = !!txn.last_editor_user_id && txn.last_editor_user_id !== txn.recorder_user_id;
      group.rows.push({
        id: txn.id,
        title: categoryNameById.get(txn.category_id) ?? uncategorized,
        symbol: categorySymbol(cat?.icon ?? null, ttype),
        iconColor: categorySwatchColor(
          catColors,
          displayedCategoryColorKey(txn.category_id, categoryHierarchy, { name: cat?.name ?? '', type: ttype }),
        ),
        amountCents: txn.amount,
        sign: signForType(ttype),
        amountColor: ttype === 'income' ? palette.amountIncome : palette.amountExpense,
        note: txn.note,
        timeLabel: clockTime(editedByOther ? txn.updated_at : txn.occurred_at),
        recorder: avatarOf(txn.recorder_user_id),
        editor: editedByOther ? avatarOf(txn.last_editor_user_id as string) : null,
      });
    }

    return {
      groups: Array.from(map.values()),
    };
  }, [
    transactions,
    categoriesQ.data,
    categoryHierarchy,
    membersQ.data,
    profileQ.data,
    avatarFiles,
    catColors,
    palette,
    categoryNameById,
    locale,
  ]);

  // 记账前需要用户主动创建或加入家庭。
  const openCreate = async () => {
    // 记账人必须是有效用户 id；profile 拉取失败时不进面板，避免把空 id 发给后端。
    if (!profileQ.data?.id) {
      Alert.alert(t('home.cannotRecordTitle'), t('home.cannotRecordBody'), alertOk());
      return;
    }
    const fid = familyQ.data?.id ?? profileQ.data?.current_family_id ?? null;
    if (!fid) {
      if (!onlineManager.isOnline() || !familyQ.isSuccess || familyQ.isFetching || profileQ.isError) {
        Alert.alert(t('home.cannotRecordTitle'), t('record.networkRetry'), alertOk());
        return;
      }
      Alert.alert(t('family.notJoined'), t('category.noFamily'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('tabs.family'), onPress: () => router.navigate('/(tabs)/family') },
      ]);
      return;
    }
    setSheet({ open: true, editing: null, familyId: fid });
  };

  const openEdit = (id: string) => {
    const txn = transactions.find((t) => t.id === id);
    if (txn) setSheet({ open: true, editing: txn, familyId: txn.family_id });
  };

  // 点击列表项 → 只读详情弹窗。
  const openDetail = (id: string) => {
    const txn = transactions.find((t) => t.id === id);
    if (txn) setDetail({ open: true, txn });
  };

  // 左滑「删除」→ 二次确认（危险按钮红色），确认后软删除。
  const confirmDelete = (id: string) => {
    Alert.alert(t('home.deleteTxnTitle'), t('home.deleteTxnBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('common.delete'), style: 'destructive', onPress: () => softDeleteM.mutate(id) },
    ]);
  };

  const month = (calendar?.today ?? calendarNow).getMonth() + 1;
  // 月末（25 日~月底）才展示「家里记下 N 笔」计数条，且本月未被关闭；月初提醒优先。
  const showCountBanner =
    !showLastMonthReminder &&
    !!calendar &&
    calendar.today.getDate() >= 25 &&
    (dashboardQ.data?.transaction_count ?? 0) > 0 &&
    !countBannerDismissed;
  const noFamily =
    isNetworkAvailable() &&
    familyQ.isSuccess &&
    familyQ.data === null &&
    profileQ.isSuccess &&
    profileQ.data?.current_family_id === null;
  const showEmptyLedger = !!session && (noFamily || (transactionsQ.isSuccess && groups.length === 0));
  const feedUnavailable =
    !transactionsQ.data &&
    (transactionsQ.isError ||
      (transactionsQ.fetchStatus === 'paused' && identityUnavailable) ||
      (!familyId &&
        (!isNetworkAvailable() || familyQ.isError || profileQ.isError || familyQ.fetchStatus === 'paused')));

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <View style={styles.flex}>
        {session ? (
          <Host key={locale} style={styles.flex}>
            {/* insetGrouped List：按日分组 = 白卡 Section，行内左滑「编辑/删除」（原生 swipeActions 仅在 List 内生效）。 */}
            <List
              modifiers={[
                listStyle('insetGrouped'),
                listSectionSpacing(Space[3]),
                ...(scrollGeometry ? [scrollGeometry] : []),
                ...(showEmptyLedger ? [scrollDisabled(!hasCurrentBudget)] : []),
              ]}
            >
              {/* 顶部 Hero/横幅走 insetGrouped 原生单行 Section，由系统 row 背景负责圆角。 */}
              <Section
                header={
                  <VStack
                    spacing={0}
                    modifiers={[
                      // 顶部留白让脉搏卡落在悬浮头之下；放在 header，避免白卡背景向上延伸。
                      frame({ height: Math.max(0, headerHeight - insets.top - Space[5]) }),
                    ]}
                  >
                    <Spacer />
                  </VStack>
                }
                modifiers={[listRowBackground(palette.card), listRowSeparator('hidden')]}
              >
                {overview.status === 'ready' || overview.status === 'empty' ? (
                  <PulseCard
                    {...overview.pulse}
                    daysLeft={calendar ? calendar.daysInMonth - calendar.today.getDate() : 0}
                    hidden={amountsHidden}
                    onToggleHidden={toggleAmounts}
                    onPress={() => openSummary(period)}
                    onSetBudget={() => router.push('/budget')}
                    showBudgetPrompt={overview.status === 'ready'}
                    contentInsets={HOME_CONTENT_INSETS.hero}
                    pageHorizontalInset={HOME_CONTENT_INSETS.dayHeaderHorizontal}
                  />
                ) : (
                  <VStack spacing={0}>
                    <PulseCardSkeleton
                      contentInsets={HOME_CONTENT_INSETS.hero}
                      message={
                        overview.status === 'error'
                          ? t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')
                          : t('common.loading')
                      }
                    />
                    {overview.status === 'error' ? (
                      <Button
                        label={t('common.retry')}
                        onPress={() => {
                          void familyQ.refetch();
                          void profileQ.refetch();
                          if (calendar) void dashboardQ.refetch();
                        }}
                      />
                    ) : null}
                  </VStack>
                )}
              </Section>
              {hasCurrentBudget && dashboardQ.data ? (
                <Section modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
                  <VStack modifiers={[listRowInsets({ top: 0, bottom: 0, leading: 0, trailing: 0 })]}>
                    <HomeMetricCards
                      width={screenWidth - 40}
                      stacked={fontScale >= 1.4}
                      fontScale={fontScale}
                      totalCents={dashboardQ.data.budget_total_amount ?? 0}
                      daysInMonth={calendar?.daysInMonth ?? 1}
                      today={
                        todayQ.data
                          ? { status: 'ready', value: todayQ.data.summary.expenseNormalAmount }
                          : {
                              status:
                                retryingMetric === 'today'
                                  ? 'loading'
                                  : todayQ.isError || todayQ.fetchStatus === 'paused'
                                    ? 'error'
                                    : 'loading',
                            }
                      }
                      category={
                        budgetQ.data && budgetProgressQ.data && categoriesQ.data && hiddenCategoriesQ.data
                          ? { status: 'ready', value: metricCategory }
                          : {
                              status:
                                retryingMetric === 'category'
                                  ? 'loading'
                                  : budgetQ.isError ||
                                      budgetProgressQ.isError ||
                                      categoriesQ.isError ||
                                      hiddenCategoriesQ.isError ||
                                      budgetQ.fetchStatus === 'paused' ||
                                      budgetProgressQ.fetchStatus === 'paused' ||
                                      categoriesQ.fetchStatus === 'paused' ||
                                      hiddenCategoriesQ.fetchStatus === 'paused'
                                    ? 'error'
                                    : 'loading',
                            }
                      }
                      incomeCents={dashboardQ.data.income_amount}
                      expenseCents={dashboardQ.data.expense_amount}
                      balanceCents={dashboardQ.data.balance_amount}
                      hidden={amountsHidden}
                      retryToday={() => void retryMetric('today')}
                      retryCategory={() => void retryMetric('category')}
                    />
                  </VStack>
                </Section>
              ) : null}
              {showEmptyLedger && hasCurrentBudget ? (
                <Section modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
                  <EndOfListHint text={`${t('home.emptyTitle')} · ${t('home.emptyHint')}`} />
                </Section>
              ) : null}
              {showLastMonthReminder ? (
                <Section modifiers={[listRowBackground(palette.state.info.surface), listRowSeparator('hidden')]}>
                  <InsightBanner
                    title={t('home.lastMonthBanner')}
                    subtitle={t('home.lastMonthBannerSub')}
                    onPress={() => openSummary(prevPeriodStr)}
                    onDismiss={dismissLastMonthReminder}
                    contentInsets={HOME_CONTENT_INSETS.hero}
                  />
                </Section>
              ) : showCountBanner ? (
                <Section modifiers={[listRowBackground(palette.state.info.surface), listRowSeparator('hidden')]}>
                  <InsightBanner
                    title={t('home.recordedTogether', {
                      month,
                      count: dashboardQ.data?.transaction_count ?? 0,
                    })}
                    subtitle={t('auth.tagline')}
                    onDismiss={dismissCountBanner}
                    contentInsets={{ horizontal: 0, vertical: 0 }}
                  />
                </Section>
              ) : null}
              {feedUnavailable ? (
                <Section modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
                  <VStack
                    spacing={0}
                    modifiers={[
                      listRowInsets({ top: Space[2], bottom: Space[2], leading: Space[4], trailing: Space[4] }),
                    ]}
                  >
                    <EndOfListHint text={t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')} />
                    <Button
                      label={t('common.retry')}
                      onPress={() => {
                        void familyQ.refetch();
                        void profileQ.refetch();
                        if (calendar) void dashboardQ.refetch();
                        if (familyId) void transactionsQ.refetch();
                      }}
                    />
                  </VStack>
                </Section>
              ) : noFamily ? null : (!transactionsQ.data && transactionsQ.isPending) ||
                (!familyId && familyQ.isLoading) ? (
                <Section modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
                  <VStack
                    spacing={0}
                    modifiers={[
                      listRowInsets({ top: Space[2], bottom: Space[2], leading: Space[4], trailing: Space[4] }),
                    ]}
                  >
                    <EndOfListHint text={t('home.loadingTxns')} />
                  </VStack>
                </Section>
              ) : groups.length === 0 ? null : (
                groups.map((g) => (
                  <DayGroup
                    key={g.key}
                    label={g.label}
                    totalCents={g.totalCents}
                    hidden={amountsHidden}
                    rows={g.rows}
                    onRowPress={openDetail}
                    onEdit={openEdit}
                    onDelete={confirmDelete}
                    headerHorizontalInset={HOME_CONTENT_INSETS.dayHeaderHorizontal}
                    rowInsets={HOME_CONTENT_INSETS.transactionRow}
                  />
                ))
              )}
              {/* 还有下一页时才占一行：触发继续加载，并显示「正在加载 / 加载更多」。到底后不再展示「暂无更多数据」。 */}
              {groups.length > 0 && (transactionsQ.hasNextPage || transactionsQ.isFetchingNextPage) ? (
                <Section modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
                  <VStack
                    spacing={0}
                    modifiers={[
                      listRowInsets({ top: Space[2], bottom: Space[6], leading: Space[4], trailing: Space[4] }),
                      ...(transactionsQ.hasNextPage
                        ? [
                            onAppear(() => {
                              if (onlineManager.isOnline() && !transactionsQ.isFetchingNextPage)
                                transactionsQ.fetchNextPage();
                            }),
                          ]
                        : []),
                    ]}
                  >
                    {!isNetworkAvailable() ? (
                      <EndOfListHint text={t('common.connectForMore')} />
                    ) : transactionsQ.isFetchingNextPage ? (
                      <EndOfListHint text={t('common.loadingMore')} />
                    ) : (
                      <Button
                        label={t('common.loadMore')}
                        onPress={() => {
                          if (onlineManager.isOnline()) void transactionsQ.fetchNextPage();
                        }}
                      />
                    )}
                  </VStack>
                </Section>
              ) : null}
            </List>
          </Host>
        ) : null}

        {showEmptyLedger && !hasCurrentBudget ? (
          <View
            pointerEvents="none"
            accessible
            accessibilityLabel={
              noFamily ? t('home.emptyTransactions') : `${t('home.emptyTitle')}，${t('home.emptyHint')}`
            }
            style={[styles.emptyLedger, { top: headerHeight + EMPTY_HERO_RESERVE, bottom: TabBarInset }]}
          >
            <SymbolView name="tray" tintColor={palette.iconMuted} size={56} />
            <View style={styles.emptyCopy}>
              <ThemedText style={[styles.emptyTitle, { color: palette.textPrimary }]}>
                {t(noFamily ? 'home.emptyTransactions' : 'home.emptyTitle')}
              </ThemedText>
              {!noFamily && (
                <ThemedText style={[styles.emptyHint, { color: palette.textSecondary }]}>
                  {t('home.emptyHint')}
                </ThemedText>
              )}
            </View>
          </View>
        ) : null}

        {/* 顶栏：绝对覆盖层，随滚动上移淡出，越接近顶部越显现（IA §2） */}
        <View style={[styles.headerClip, { height: headerHeight }]} pointerEvents="box-none">
          <Animated.View
            style={[styles.header, { backgroundColor: palette.base, paddingTop: insets.top + Space[2] }, headerStyle]}
            onLayout={onHeaderLayout}
          >
            <View style={styles.headerText}>
              <ThemedText style={[styles.title, { color: palette.textPrimary }]}>{t('tabs.home')}</ThemedText>
              <ThemedText style={[styles.subtitle, { color: palette.textSecondary }]} numberOfLines={1}>
                {t(`home.greetingVariants.${greetingPeriodForHour(now)}.withName.${greetingVariant}`, {
                  name: profileQ.data?.nickname ?? t('common.user'),
                })}
              </ThemedText>
            </View>
            <HeaderSearchButton />
          </Animated.View>
        </View>
      </View>

      {/* 记一笔 悬浮钮（IA §2：Tab Bar 右上方常驻） */}
      <RecordFloatingActionButton onPress={openCreate} iconColor={palette.accent} />

      {/* 记账面板（流程 2 + 编辑/删除 流程 10） */}
      <RecordSheet
        visible={sheet.open}
        editing={sheet.editing}
        familyId={sheet.familyId}
        recorderId={profileQ.data?.id ?? ''}
        onSaved={({ firstRecord, updated }) => {
          // 编辑成功的「更新成功」由记账面板在关闭后发出。第一笔等面板关闭再庆祝；其余新建提示「已记一笔」。
          if (updated) return;
          if (firstRecord) pendingCelebrateRef.current = true;
          else toast.success(t('home.savedToast'));
        }}
        onDismiss={() => {
          if (pendingCelebrateRef.current) {
            pendingCelebrateRef.current = false;
            setCelebrate(true);
          }
        }}
        onClose={() => setSheet({ open: false, editing: null, familyId: '' })}
      />

      {/* 首次记账庆祝（PRD §4.3 S1）：面板关闭后弹出 */}
      <FirstRecordCelebration visible={celebrate} onClose={() => setCelebrate(false)} />

      {/* 月度总结为独立 push 页（/summary），入口在脉搏卡与月初提醒，见 openSummary。 */}

      {/* 预算设置（降级态户主 CTA → 流程 8） */}

      {/* 流水详情弹窗（点击列表项 → 只读详情；系统下拉关闭） */}
      <TransactionDetailSheet
        visible={detail.open}
        transaction={detail.txn}
        onClose={() => setDetail((d) => ({ ...d, open: false }))}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[3] },
  headerClip: { position: 'absolute', top: 0, left: 0, right: 0, overflow: 'hidden', zIndex: 10 },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: Space[4],
    paddingTop: Space[2],
    paddingBottom: Space[3],
  },
  headerText: { flex: 1, gap: Space[2] },
  title: { fontSize: 34, lineHeight: 44, fontWeight: '700' },
  subtitle: { fontSize: 14, lineHeight: 18 },
  emptyLedger: {
    position: 'absolute',
    left: Space[6],
    right: Space[6],
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[3],
    // 在卡片与 Tab Bar 的正中位置上再上移一截，避免贴着底部加号。
    transform: [{ translateY: -Space[12] }],
  },
  emptyCopy: { alignItems: 'center', gap: Space[1] },
  emptyTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600', textAlign: 'center' },
  emptyHint: { fontSize: 15, lineHeight: 20, textAlign: 'center' },
  fabLayer: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  fabHost: { position: 'absolute', right: Space[4], bottom: 96, width: 56, height: 56 },
});
