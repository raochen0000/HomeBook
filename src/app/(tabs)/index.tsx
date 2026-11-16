/**
 * 首页（Tab 1）：本月概览卡 + 月度总结条 + 按日分组流水列表。
 * 内容主体用 @expo/ui/swift-ui 原生渲染；外层脚手架（标题栏 / FAB / 状态页）用 RN。
 */
import { Button, Host, List, Section, Spacer, VStack } from '@expo/ui/swift-ui';
import {
  accessibilityHint,
  accessibilityLabel,
  background,
  buttonStyle,
  clipShape,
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
  shadow,
  shapes,
} from '@expo/ui/swift-ui/modifiers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AppState, Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import {
  DEFAULT_ACCOUNTING_PREFS,
  useAccountingPrefs,
  useAllCategories,
  useCreateFamily,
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
import { Radius, Space, TabBarInset, useCategoryColors, usePalette } from '@/constants/design';
import { BudgetSheet } from '@/features/budget/budget-sheet';
import {
  DayGroup,
  EndOfListHint,
  InsightBanner,
  PulseCard,
  PulseCardSkeleton,
  type AvatarInfo,
  type RowData,
} from '@/features/home/components';
import { resolveHomeOverview } from '@/features/home/home-dashboard';
import { flattenHomeTransactionPages } from '@/features/home/home-data';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { useAvatarFiles } from '@/features/home/use-avatar-files';
import { FirstRecordCelebration } from '@/features/record/first-record-celebration';
import { RecordSheet } from '@/features/record/record-sheet';
import { HeaderSearchButton } from '@/features/search/search-provider';
import { HOME_HEADER_ESTIMATED_HEIGHT, useManualCollapsibleHeader } from '@/features/shared/use-collapsible-header';
import { alertOk, displayCategoryName, t, useLocalePreference } from '@/i18n';
import { useSession } from '@/lib/auth';
import { daysToMonthEnd } from '@/lib/budget';
import { isNetworkAvailable } from '@/lib/query-network';
import { categoryColorKey, categorySymbol } from '@/lib/category-style';
import {
  clockTime,
  currentPeriod,
  dayKey,
  greetingForHour,
  humanDay,
  msUntilNextGreeting,
  previousPeriod,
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
 * iOS 走 SwiftUI 原生 Button：系统负责按压态、触控与 VoiceOver 语义；Android / Web 保留 RN 回退。
 * 浮层定位仍留在 RN 壳上，避免 SwiftUI Host 与页面滚动容器争夺布局所有权。
 */
function RecordFloatingActionButton({
  onPress,
  surfaceColor,
  iconColor,
}: {
  onPress: () => void;
  surfaceColor: string;
  iconColor: string;
}) {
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

  let button;
  if (Platform.OS === 'ios') {
    const supportsLiquidGlass = Number.parseInt(String(Platform.Version), 10) >= 26;
    const surfaceModifiers = supportsLiquidGlass
      ? [
          // iOS 26+：交给 SwiftUI 绘制系统 Liquid Glass；tint 保留浅白 / 深 pageSheet 的主题意图。
          glassEffect({
            glass: { variant: 'regular', interactive: true, tint: surfaceColor },
            shape: 'circle',
          }),
        ]
      : [
          // 旧系统没有 Liquid Glass，回退为无描边的中性实底，仍保持 56pt 触控面。
          background(surfaceColor, shapes.circle()),
          clipShape('circle'),
          shadow({ color: '#29000000', radius: 10, x: 0, y: 3 }),
        ];

    button = (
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
            ...surfaceModifiers,
            accessibilityLabel(t('home.recordCta')),
            accessibilityHint(t('home.recordA11yHint')),
          ]}
        />
      </Host>
    );
  } else {
    button = (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('home.recordCta')}
        accessibilityHint={t('home.recordA11yHint')}
        onPress={onPress}
        style={({ pressed }) => [
          styles.fabFallback,
          { backgroundColor: surfaceColor, shadowColor: '#000' },
          pressed ? styles.fabPressed : null,
        ]}
      >
        <SymbolView name="plus" tintColor={iconColor} size={RECORD_FAB_ICON_SIZE} weight="medium" />
      </Pressable>
    );
  }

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
          {button}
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
  useEffect(() => {
    const refresh = () => setNow(new Date());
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
  const period = currentPeriod();
  const prevPeriodStr = previousPeriod(period);
  const familyId = familyQ.data?.id ?? profileQ.data?.current_family_id ?? null;
  const dashboardQ = useHomeDashboard(period, !!session);
  const previousDashboardQ = useHomeDashboard(prevPeriodStr, !!session && new Date().getDate() <= 7);
  const transactionsQ = useHomeTransactionFeed(familyId);
  const createFamilyM = useCreateFamily();

  // 记账设置偏好（accounting_preferences，个人级）：金额隐私 + 首页月度总结横幅开关等。
  const accountingPrefsQ = useAccountingPrefs();
  const accountingPrefs = accountingPrefsQ.data ?? DEFAULT_ACCOUNTING_PREFS;
  const saveAccountingPrefs = useSaveAccountingPrefs();

  // 脉搏卡只消费完整账期的服务端概览；不再依赖首页流水首屏页。
  // 无家庭时 RPC 成功但无行，data 为 null；这是空态，不能继续显示「加载中」。
  const identityUnavailable = !isNetworkAvailable() || familyQ.isError || profileQ.isError;
  const overview = resolveHomeOverview({
    isPending: dashboardQ.isPending,
    isError: dashboardQ.isError || (dashboardQ.fetchStatus === 'paused' && identityUnavailable),
    data: dashboardQ.data,
  });

  // 月初「上月总结来啦」轻提醒（前 7 天，且上月有记账）。
  const prevMonthHasData = (previousDashboardQ.data?.transaction_count ?? 0) > 0;
  const [lastMonthReminderDismissed, setLastMonthReminderDismissed] = useState(false);
  // 月度总结横幅入口可在「记账设置」关闭（show_monthly_summary_entry，默认开）。
  const showLastMonthReminder =
    accountingPrefs.show_monthly_summary_entry &&
    new Date().getDate() <= 7 &&
    prevMonthHasData &&
    !lastMonthReminderDismissed;

  // 月度总结为独立 push 页（/summary）；card 点击落本月至今、月初提醒落上月，靠 period 参数区分。
  const router = useRouter();
  const openSummary = (period: string) => router.push({ pathname: '/summary', params: { period } });
  // 预算设置（降级态户主 CTA）。
  const [budgetOpen, setBudgetOpen] = useState(false);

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
    AsyncStorage.getItem(COUNT_BANNER_DISMISSED_KEY).then((v) => {
      if (v === currentPeriod()) setCountBannerDismissed(true);
    });
  }, []);
  const dismissCountBanner = useCallback(() => {
    AsyncStorage.setItem(COUNT_BANNER_DISMISSED_KEY, currentPeriod());
    setCountBannerDismissed(true);
  }, []);
  useEffect(() => {
    AsyncStorage.getItem(LAST_MONTH_REMINDER_DISMISSED_KEY).then((v) => {
      setLastMonthReminderDismissed(v === prevPeriodStr);
    });
  }, [prevPeriodStr]);
  const dismissLastMonthReminder = useCallback(() => {
    AsyncStorage.setItem(LAST_MONTH_REMINDER_DISMISSED_KEY, prevPeriodStr);
    setLastMonthReminderDismissed(true);
  }, [prevPeriodStr]);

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
        iconColor: catColors[categoryColorKey(cat?.name ?? '', ttype, cat?.color_key)],
        amountCents: txn.amount,
        sign: signForType(ttype),
        amountColor: ttype === 'income' ? palette.income : palette.expense,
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
    membersQ.data,
    profileQ.data,
    avatarFiles,
    catColors,
    palette,
    categoryNameById,
    locale,
  ]);

  // 记一笔：若当前用户还没有家庭，先自动建「单人家庭」（M1：登录 + 单人家庭自动创建）。
  const openCreate = async () => {
    // 记账人必须是有效用户 id；profile 拉取失败时不进面板，避免把空 id 发给后端。
    if (!profileQ.data?.id) {
      Alert.alert(t('home.cannotRecordTitle'), t('home.cannotRecordBody'), alertOk());
      return;
    }
    let fid = familyQ.data?.id ?? profileQ.data?.current_family_id ?? null;
    if (!fid) {
      if (!onlineManager.isOnline() || !familyQ.isSuccess || familyQ.isFetching || profileQ.isError) {
        Alert.alert(t('home.cannotRecordTitle'), t('record.networkRetry'), alertOk());
        return;
      }
      try {
        const fam = (await createFamilyM.mutateAsync({ name: t('home.myHome') })) as { id: string };
        fid = fam.id;
      } catch (e) {
        Alert.alert(t('home.createFamilyFailed'), (e as Error).message ?? String(e), alertOk());
        return;
      }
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

  const month = new Date().getMonth() + 1;
  // 月末（25 日~月底）才展示「家里记下 N 笔」计数条，且本月未被关闭；月初提醒优先。
  const showCountBanner =
    !showLastMonthReminder &&
    new Date().getDate() >= 25 &&
    (dashboardQ.data?.transaction_count ?? 0) > 0 &&
    !countBannerDismissed;
  const showEmptyLedger = !!session && transactionsQ.isSuccess && groups.length === 0;
  const feedUnavailable =
    !transactionsQ.data &&
    (transactionsQ.isError ||
      (transactionsQ.fetchStatus === 'paused' && identityUnavailable) ||
      (!familyId && (familyQ.isError || profileQ.isError || familyQ.fetchStatus === 'paused')));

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
                ...(showEmptyLedger ? [scrollDisabled(true)] : []),
              ]}
            >
              {/* 顶部 Hero/横幅走 insetGrouped 原生单行 Section，由系统 row 背景负责圆角。 */}
              <Section
                header={
                  <VStack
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
                    daysLeft={daysToMonthEnd()}
                    hidden={amountsHidden}
                    onToggleHidden={toggleAmounts}
                    onPress={() => openSummary(period)}
                    onSetBudget={() => setBudgetOpen(true)}
                    showBudgetPrompt={overview.status === 'ready'}
                    contentInsets={HOME_CONTENT_INSETS.hero}
                    pageHorizontalInset={HOME_CONTENT_INSETS.dayHeaderHorizontal}
                  />
                ) : (
                  <VStack>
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
                          void dashboardQ.refetch();
                        }}
                      />
                    ) : null}
                  </VStack>
                )}
              </Section>
              {showLastMonthReminder ? (
                <Section modifiers={[listRowBackground(palette.bannerTint), listRowSeparator('hidden')]}>
                  <InsightBanner
                    title={t('home.lastMonthBanner')}
                    subtitle={t('home.lastMonthBannerSub')}
                    onPress={() => openSummary(prevPeriodStr)}
                    onDismiss={dismissLastMonthReminder}
                    contentInsets={HOME_CONTENT_INSETS.hero}
                  />
                </Section>
              ) : showCountBanner ? (
                <Section modifiers={[listRowBackground(palette.bannerTint), listRowSeparator('hidden')]}>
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
                        void dashboardQ.refetch();
                        if (familyId) void transactionsQ.refetch();
                      }}
                    />
                  </VStack>
                </Section>
              ) : (!transactionsQ.data && transactionsQ.isPending) || (!familyId && familyQ.isLoading) ? (
                <Section modifiers={[listRowBackground(palette.base), listRowSeparator('hidden')]}>
                  <VStack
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

        {showEmptyLedger ? (
          <View
            pointerEvents="none"
            accessible
            accessibilityLabel={`${t('home.emptyTitle')}，${t('home.emptyHint')}`}
            style={[styles.emptyLedger, { top: headerHeight + EMPTY_HERO_RESERVE, bottom: TabBarInset }]}
          >
            <SymbolView name="tray" tintColor={palette.textTertiary} size={56} />
            <View style={styles.emptyCopy}>
              <ThemedText style={[styles.emptyTitle, { color: palette.textPrimary }]}>
                {t('home.emptyTitle')}
              </ThemedText>
              <ThemedText style={[styles.emptyHint, { color: palette.textSecondary }]}>
                {t('home.emptyHint')}
              </ThemedText>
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
                {profileQ.data?.nickname
                  ? t('home.greetingWithName', { greeting: greetingForHour(now), name: profileQ.data.nickname })
                  : t('home.greetingSolo', { greeting: greetingForHour(now) })}
              </ThemedText>
            </View>
            <HeaderSearchButton />
          </Animated.View>
        </View>
      </View>

      {/* 记一笔 悬浮钮（IA §2：Tab Bar 右上方常驻） */}
      <RecordFloatingActionButton
        onPress={openCreate}
        surfaceColor={palette.floatingActionSurface}
        iconColor={palette.onFloatingActionSurface}
      />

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
      <BudgetSheet visible={budgetOpen} onClose={() => setBudgetOpen(false)} />

      {/* 流水详情弹窗（点击列表项 → 只读详情；点遮罩/X 关闭） */}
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
  fabFallback: {
    width: 56,
    height: 56,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    shadowOpacity: 0.16,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 5,
  },
  fabPressed: { opacity: 0.82, transform: [{ scale: 0.96 }] },
});
