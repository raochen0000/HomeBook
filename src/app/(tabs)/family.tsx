import { useSession } from '@/lib/auth';
/**
 * 家庭（Tab 3）：有家庭·户主 → 身份仪表盘（hero + 成员 + 快捷功能带实时角标 + 家庭管理）；
 * 无家庭 → 创建/加入兜底；非户主成员 → 仪表盘 + 退出家庭。
 * 定位：家庭身份 / 成员概览 / 能力入口 + 当下状态（预算剩余·储蓄目标数·通知未读红点）；
 * 聚合·对比类（收支环比、成员贡献排名）归报表 Tab，本页不再重复（IA §110）。
 * 全程 RN 渲染（交互态多，沿用 mine.tsx 卡片风格）；二维码/扫码/各面板在独立 Sheet 内。
 */

import {
  useAllCategories,
  useBudget,
  useBudgetProgress,
  useCreateFamily,
  useDissolveFamily,
  useFamilyActivity,
  useFamilyMembers,
  useLeaveFamily,
  useMemberships,
  useMyFamily,
  useMyProfile,
  useSavingsGoals,
  useTransaction,
  useUnreadNotifications,
  type FamilyLedgerImport,
  type SavingsGoal,
  type Transaction,
} from '@/api';
import { HeaderGlassButton } from '@/components/header-glass-button';
import { ThemedText } from '@/components/themed-text';
import { toast } from '@/components/toast';
import { FixedColors, Radius, Space, TabBarInset, usePalette } from '@/constants/design';
import { MAX_FAMILY_MEMBERS } from '@/constants/family';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { DangerConfirmSheet } from '@/features/family/danger-confirm-sheet';
import { FamilyGoalCard } from '@/features/income-goals/family-goal-card';
import {
  FamilyCollaborationCard,
  FamilyNowCard,
  HeroStat,
  InviteGuideCard,
  ManageRow,
  QuickTile,
} from '@/features/family/dashboard-cards';
import { InviteSheet } from '@/features/family/invite-sheet';
import { ScanSheet } from '@/features/family/scan-sheet';
import { TransactionDetailSheet } from '@/features/home/transaction-detail-sheet';
import { NotificationCenterSheet } from '@/features/notifications/center-sheet';
import { usePersonalLedger } from '@/features/personal-ledger/provider';
import { RecordSheet } from '@/features/record/record-sheet';
import { TAB_HEADER_ESTIMATED_HEIGHT, useCollapsibleHeader } from '@/features/shared/use-collapsible-header';
import { alertOk, displayCategoryName, t, useLocalePreference } from '@/i18n';
import { daysToMonthEnd } from '@/lib/budget';
import { currentPeriodInTimeZone } from '@/lib/format';
import { memberDisplayName } from '@/lib/member-name';
import { isNetworkAvailable } from '@/lib/query-network';
import { BlurView } from 'expo-blur';
import { randomUUID } from 'expo-crypto';
import { Image } from 'expo-image';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** Compact household amount used in the budget tile. */
function formatCompactAmount(cents: number, symbol: string): string {
  return symbol ? `${symbol}${Math.round(cents / 100).toLocaleString('en-US')}` : '—';
}

export default function FamilyScreen() {
  const { session } = useSession();
  return session ? <SignedInFamily /> : <FamilyIntro />;
}

function FamilyIntro() {
  const palette = usePalette();
  const router = useRouter();
  useLocalePreference();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <View style={[styles.header, { paddingTop: insets.top + Space[2] }]}>
        <ThemedText accessibilityRole="header" style={[styles.title, { color: palette.textPrimary }]}>
          {t('family.title')}
        </ThemedText>
      </View>
      <View style={styles.center}>
        <SymbolView name="person.2" tintColor={palette.iconMuted} size={48} />
        <ThemedText style={{ color: palette.textSecondary, textAlign: 'center' }}>
          {t('personal.familyIntro')}
        </ThemedText>
        <View style={styles.emptyActions}>
          <FamilyPrimaryAction label={t('personal.goToMine')} onPress={() => router.navigate('/mine')} />
        </View>
      </View>
    </View>
  );
}

function FamilyPrimaryAction({
  label,
  onPress,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  const palette = usePalette();
  const colors = disabled ? palette.disabledButton : palette.primaryButton;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primary,
        { backgroundColor: pressed ? palette.primaryButton.pressed : colors.bg },
      ]}
    >
      <ThemedText style={[styles.primaryText, { color: colors.fg }]}>{label}</ThemedText>
    </Pressable>
  );
}

function SignedInFamily() {
  const ledger = usePersonalLedger();
  const { session } = useSession();
  const { symbol } = useFamilyCurrency();
  const palette = usePalette();
  const router = useRouter();
  useLocalePreference();
  const insets = useSafeAreaInsets();
  const { scrollRef, headerHeight, headerStyle, onHeaderLayout } = useCollapsibleHeader(
    insets.top + TAB_HEADER_ESTIMATED_HEIGHT,
  );
  const profileQ = useMyProfile();
  const familyQ = useMyFamily();
  const period = currentPeriodInTimeZone(familyQ.data?.timezone);
  const membershipsQ = useMemberships();
  const ledgerMembersQ = useFamilyMembers();
  const activityQ = useFamilyActivity();
  const categoriesQ = useAllCategories();
  const budgetQ = useBudget(period);
  const budgetProgressQ = useBudgetProgress(period);
  const savingsQ = useSavingsGoals();
  const unreadQ = useUnreadNotifications();
  const latestTransactionQ = useTransaction(activityQ.data?.latest_transaction_id);
  const createFamilyM = useCreateFamily();
  const leaveM = useLeaveFamily();
  const dissolveM = useDissolveFamily();

  const [inviteOpen, setInviteOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  // 「家庭当下」点某目标 → 深链到该目标详情（F9）；从瓦片进则为 null（落列表）。
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [detailTransaction, setDetailTransaction] = useState<Transaction | null>(null);
  const [dissolveOpen, setDissolveOpen] = useState(false);
  // 成员管理页请求打开邀请页的待办标记（先关成员管理，其 dismiss 后再开邀请页）。

  const myId = profileQ.data?.id;
  const family = familyQ.data;
  const members = useMemo(() => membershipsQ.data ?? [], [membershipsQ.data]);
  const isOwner = !!family && family.owner_user_id === myId;

  // 家庭头像（avatar_url）与封面（cover_url）的更换入口在「家庭设置」，本页只读展示。

  // 家庭活跃度由服务端对完整历史流水聚合，日期边界以家庭时区为准。
  const activity = activityQ.data;
  const missingMessage = (failed: boolean) =>
    t(
      !isNetworkAvailable()
        ? 'common.noCachedData'
        : failed || familyQ.isError || profileQ.isError
          ? 'common.loadFailed'
          : 'common.loading',
    );
  const activityMessage =
    activity === undefined || (activity?.latest_transaction_id && latestTransactionQ.data === undefined)
      ? missingMessage(activityQ.isError || latestTransactionQ.isError)
      : null;
  const membersMessage = membershipsQ.data === undefined ? missingMessage(membershipsQ.isError) : null;
  const stats = {
    monthCount: activity?.month_count ?? 0,
    streak: activity?.family_streak ?? 0,
    myMonthCount: activity?.my_month_count ?? 0,
    myStreak: activity?.my_streak ?? 0,
    monthParticipantCount: activity?.month_member_count ?? 0,
    todayCount: activity?.today_count ?? 0,
    latestMonthTransaction: latestTransactionQ.data ?? null,
  };

  // ── 预算执行（口径同预算页：仅日常支出，排除储蓄流水）──
  const budgetTotal = budgetQ.data?.budget?.total_amount ?? null;
  const budgetUsed = budgetProgressQ.data?.usedAmount ?? 0;
  const budgetMessage =
    budgetQ.data === undefined || (budgetTotal !== null && budgetProgressQ.data === undefined)
      ? missingMessage(budgetQ.isError || budgetProgressQ.isError)
      : null;
  const budgetRemaining = budgetTotal == null ? 0 : budgetTotal - budgetUsed;
  const budgetPct = budgetTotal && budgetTotal > 0 ? Math.round((budgetUsed / budgetTotal) * 100) : 0;
  const budgetSub = budgetMessage
    ? '—'
    : budgetTotal == null
      ? t('settings.notSet')
      : budgetRemaining >= 0
        ? t('common.leftover', { amount: formatCompactAmount(budgetRemaining, symbol) })
        : t('common.overBudget');

  // ── 储蓄目标：数量角标 + 「家庭当下」精选目标（截止日最近的进行中目标）──
  const goals = useMemo(() => savingsQ.data ?? [], [savingsQ.data]);
  const goalCount = goals.length;
  const savingsMessage = savingsQ.data === undefined ? missingMessage(savingsQ.isError) : null;
  const savingsSub = savingsMessage
    ? '—'
    : goalCount > 0
      ? t('common.goalCount', { count: goalCount })
      : t('family.poolMoney');
  const featuredGoal = useMemo<SavingsGoal | null>(() => {
    // 只在未达成目标里选：优先有截止日且最近的；其余按原顺序（最新创建在前）兜底。已达成的不展示。
    const active = goals.filter((g) => g.saved_amount < g.target_amount);
    if (active.length === 0) return null;
    const withDeadline = active.filter((g) => g.deadline).sort((a, b) => a.deadline!.localeCompare(b.deadline!));
    return withDeadline[0] ?? active[0];
  }, [goals]);
  const activeGoalCount = useMemo(() => goals.filter((g) => g.saved_amount < g.target_amount).length, [goals]);

  const unreadCount = unreadQ.data?.length ?? 0;
  const latestTxn = stats.latestMonthTransaction;
  const latestCat = latestTxn
    ? (categoriesQ.data ?? []).find((category) => category.id === latestTxn.category_id)
    : undefined;
  const latestMonthCategory = latestTxn
    ? latestCat
      ? displayCategoryName(latestCat.name, latestCat.is_system)
      : t('common.uncategorized')
    : null;
  const latestMonthRecorder = latestTxn
    ? (() => {
        const recorder = (ledgerMembersQ.data ?? []).find((member) => member.id === latestTxn.recorder_user_id);
        if (!recorder?.nickname) return t('common.familyMember');
        return memberDisplayName(recorder.nickname, recorder.departed);
      })()
    : null;
  // 单人家庭：隐藏成员列表与「家庭当下」，聚焦邀请转化（PRD F1 关键态）。
  const singlePerson = (family?.member_count ?? members.length) <= 1;

  async function submitCreate(name: string, ledgerImport?: FamilyLedgerImport) {
    try {
      await createFamilyM.mutateAsync({ name, ledgerImport });
    } catch (error) {
      if (!ledgerImport) {
        Alert.alert(t('family.createFailed'), error instanceof Error ? error.message : undefined, alertOk());
        return;
      }
      const message =
        error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
          ? error.message
          : '';
      if (
        message.includes('PERSONAL_IMPORT_SOURCE_CHANGED') ||
        message.includes('PERSONAL_IMPORT_ROWS_CHANGED_OR_INVALID')
      ) {
        void ledger.refresh();
        Alert.alert(t('family.createFailed'), t('family.createImportSourceChanged'), alertOk());
        return;
      }
      Alert.alert(t('family.createImportUnconfirmed'), t('family.createImportRetry'), [
        { text: t('common.cancel'), style: 'cancel', onPress: () => void familyQ.refetch() },
        { text: t('common.retry'), onPress: () => void submitCreate(name, ledgerImport) },
      ]);
    }
  }

  function confirmCreate(name: string) {
    const userId = session?.user.id;
    const book = ledger.book;
    if (!userId) return;
    const sourceUnavailable =
      ledger.loading || ledger.syncing || !book || (!ledger.cloudEnabled && !!ledger.deviceBook?.pending);
    if (sourceUnavailable) {
      Alert.alert(t('family.create'), t('family.createImportUnavailable'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('family.createWithoutImport'), onPress: () => void submitCreate(name) },
      ]);
      return;
    }
    if (!book.entries.length) {
      void submitCreate(name);
      return;
    }

    Alert.alert(
      t('family.createImportTitle'),
      t('family.createImportBody', {
        count: book.entries.length,
        currency: book.currency_code,
        timezone: book.timezone,
      }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('family.createWithoutImport'), onPress: () => void submitCreate(name) },
        {
          text: t('family.createWithImport'),
          onPress: () =>
            void submitCreate(name, { userId, requestId: randomUUID(), fromCloud: ledger.cloudEnabled, book }),
        },
      ],
    );
  }

  const onCreate = () => {
    Alert.prompt(
      t('family.create'),
      t('family.createPrompt'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.create'),
          onPress: (name?: string) => confirmCreate(name?.trim() || t('home.myHome')),
        },
      ],
      'plain-text',
      t('home.myHome'),
    );
  };

  const onLeave = () => {
    Alert.alert(t('family.leave'), t('family.leaveConfirm'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('family.leave'),
        style: 'destructive',
        onPress: async () => {
          try {
            await leaveM.mutateAsync();
          } catch (e) {
            Alert.alert(t('family.leaveFailed'), (e as Error).message ?? String(e), alertOk());
          }
        },
      },
    ]);
  };

  // 解散走「输入家庭名 + 滑动确认」对话框（流程 5），见底部 DangerConfirmSheet。
  // 成员移除 / 户主转让已收口到「成员管理」页。
  const onDissolve = () => setDissolveOpen(true);

  const onInvite = () => {
    if (!isOwner) {
      toast.warning(t('family.ownerOnlyInvite'));
      return;
    }
    setInviteOpen(true);
  };

  const openSavingsList = () => router.push('/savings');
  const openGoalDetail = (id: string) => router.push({ pathname: '/savings', params: { goalId: id } });

  const loading = profileQ.isLoading || familyQ.isLoading;
  const busy = createFamilyM.isPending || leaveM.isPending || dissolveM.isPending;

  const createdLabel = family?.created_at
    ? (() => {
        const d = new Date(family.created_at);
        return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
      })()
    : '—';

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <View style={styles.flex}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator />
          </View>
        ) : !family &&
          (familyQ.isError ||
            profileQ.isError ||
            familyQ.fetchStatus === 'paused' ||
            profileQ.fetchStatus === 'paused') ? (
          <View style={styles.center}>
            <ThemedText style={{ color: palette.textSecondary }}>
              {t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')}
            </ThemedText>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void familyQ.refetch();
                void profileQ.refetch();
              }}
            >
              <ThemedText style={{ color: palette.link }}>{t('common.retry')}</ThemedText>
            </Pressable>
          </View>
        ) : !family ? (
          // ── 无家庭：创建 / 加入 ──
          <View style={styles.center}>
            <SymbolView name="person.2" tintColor={palette.iconMuted} size={48} />
            <ThemedText style={{ color: palette.textSecondary }}>{t('family.notJoined')}</ThemedText>
            <View style={styles.emptyActions}>
              <FamilyPrimaryAction label={t('family.create')} onPress={onCreate} disabled={busy} />
              <Pressable
                onPress={() => setScanOpen(true)}
                style={({ pressed }) => [
                  styles.secondary,
                  { backgroundColor: pressed ? palette.secondaryButton.pressed : palette.secondaryButton.bg },
                ]}
              >
                <ThemedText style={{ color: palette.secondaryButton.fg, fontSize: 16 }}>
                  {t('family.scanJoin')}
                </ThemedText>
              </Pressable>
            </View>
          </View>
        ) : (
          // ── 有家庭：富仪表盘 ──
          <Animated.ScrollView
            ref={scrollRef}
            scrollEventThrottle={16}
            contentContainerStyle={[styles.content, { paddingTop: headerHeight + Space[2] }]}
            scrollIndicatorInsets={{ top: headerHeight, bottom: TabBarInset }}
          >
            {/* Hero：家庭名片（封面图 / 品牌蓝渐变 + 家庭头像）+ 三项统计（毛玻璃）。身份区，全 App 唯一放胆用色处。 */}
            <View style={styles.hero}>
              {/* 背景层：有封面（cover_url）显封面大图，无则品牌蓝渐变 */}
              {family.cover_url ? (
                <Image source={family.cover_url} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} />
              ) : (
                <View style={[StyleSheet.absoluteFill, styles.heroGradient]} />
              )}
              {/* 暗色蒙版：保证白字在任意背景（亮蓝 / 浅色封面）下可读 */}
              <View style={[StyleSheet.absoluteFill, styles.heroScrim]} pointerEvents="none" />
              {!family.cover_url ? (
                <SymbolView
                  name="house.fill"
                  tintColor="rgba(255,255,255,0.14)"
                  size={96}
                  style={styles.heroHouse}
                  pointerEvents="none"
                />
              ) : null}

              <View style={styles.heroHead}>
                <View style={styles.heroTop}>
                  {/* 家庭头像（avatar_url）：只读展示；更换入口在「家庭设置」 */}
                  {family.avatar_url ? (
                    <Image
                      source={family.avatar_url}
                      style={styles.heroBadgeGlass}
                      contentFit="cover"
                      transition={150}
                    />
                  ) : (
                    <View style={styles.heroBadgeGlass}>
                      <ThemedText style={styles.heroBadgeText}>{t('family.badge')}</ThemedText>
                    </View>
                  )}
                  <View style={styles.flex}>
                    <ThemedText style={styles.heroName}>{family.name}</ThemedText>
                    <View style={styles.heroMetaRow}>
                      <SymbolView name="person.2.fill" tintColor="rgba(255,255,255,0.85)" size={13} />
                      <ThemedText style={styles.heroMeta}>
                        {t('family.memberCount', { count: family.member_count })}
                      </ThemedText>
                      {isOwner ? (
                        <View style={styles.heroRoleBadge}>
                          <ThemedText style={styles.heroRoleBadgeText}>{t('common.owner')}</ThemedText>
                        </View>
                      ) : null}
                    </View>
                  </View>
                </View>
                <ThemedText style={styles.heroTagline}>{family.slogan}</ThemedText>
              </View>

              <BlurView intensity={24} tint="dark" style={styles.heroStats}>
                <HeroStat
                  icon="book.closed.fill"
                  value={activity === undefined ? '—' : `${stats.monthCount}`}
                  unit={activity === undefined ? undefined : t('common.countUnit')}
                  label={t('family.monthRecorded')}
                />
                <View style={styles.heroStatDivider} />
                <HeroStat
                  icon="flame.fill"
                  value={activity === undefined ? '—' : `${stats.streak}`}
                  unit={activity === undefined ? undefined : t('common.dayUnit')}
                  label={t('family.streak')}
                />
                <View style={styles.heroStatDivider} />
                <HeroStat icon="calendar" value={createdLabel} label={t('family.createdAt')} />
              </BlurView>
            </View>

            {singlePerson ? (
              <InviteGuideCard palette={palette} onGenerate={onInvite} />
            ) : (
              <>
                <FamilyNowCard
                  palette={palette}
                  budgetSet={budgetTotal != null}
                  budgetMessage={budgetMessage}
                  budgetUsed={budgetUsed}
                  budgetTotal={budgetTotal ?? 0}
                  budgetPct={budgetPct}
                  budgetRemaining={budgetRemaining}
                  daysLeft={daysToMonthEnd()}
                  goal={featuredGoal}
                  savingsMessage={savingsMessage}
                  activeGoalCount={activeGoalCount}
                  isOwner={isOwner}
                  onBudget={() => router.push('/budget')}
                  onSavingsList={openSavingsList}
                  onGoalDetail={openGoalDetail}
                />

                <FamilyCollaborationCard
                  members={members}
                  memberCount={family.member_count}
                  membersMessage={membersMessage}
                  activityMessage={activityMessage}
                  todayCount={stats.todayCount}
                  monthParticipantCount={stats.monthParticipantCount}
                  myMonthCount={stats.myMonthCount}
                  myStreak={stats.myStreak}
                  latestTransaction={stats.latestMonthTransaction}
                  latestCategoryName={latestMonthCategory}
                  latestRecorderName={latestMonthRecorder}
                  canInvite={isOwner && family.member_count < MAX_FAMILY_MEMBERS}
                  onManage={() => router.push('/family-members')}
                  onRecord={() => setRecordOpen(true)}
                  onInvite={onInvite}
                  onViewLatest={() => setDetailTransaction(stats.latestMonthTransaction)}
                  onRetry={() => {
                    void familyQ.refetch();
                    void profileQ.refetch();
                    void membershipsQ.refetch();
                    void activityQ.refetch();
                    if (activity?.latest_transaction_id) void latestTransactionQ.refetch();
                  }}
                />
              </>
            )}

            <FamilyGoalCard
              key={family.id}
              familyId={family.id}
              timeZone={family.timezone}
              onPress={() => router.push('/income-targets')}
            />

            {/* 快捷功能 */}
            <View style={styles.section}>
              <ThemedText style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                {t('family.shortcuts')}
              </ThemedText>
              <View style={styles.quickRow}>
                <QuickTile
                  icon="square.grid.2x2.fill"
                  title={t('family.categories')}
                  sub={t('family.categoriesSub')}
                  onPress={() => router.push('/categories')}
                />
                <QuickTile
                  icon="chart.pie.fill"
                  title={t('family.budget')}
                  sub={budgetSub}
                  onPress={() => router.push('/budget')}
                />
                <QuickTile
                  icon="target"
                  title={t('family.savingsGoalsShort')}
                  sub={savingsSub}
                  onPress={openSavingsList}
                />
                <QuickTile
                  icon="clock.arrow.circlepath"
                  title={t('settings.recurring')}
                  sub={t('family.recurringSub')}
                  onPress={() => router.push('/settings/recurring')}
                />
              </View>
            </View>

            {/* 家庭管理 */}
            <View style={styles.section}>
              <ThemedText style={[styles.sectionTitle, { color: palette.textPrimary }]}>
                {t('family.management')}
              </ThemedText>
              <View style={[styles.card, { backgroundColor: palette.card }]}>
                {isOwner ? (
                  <>
                    <ManageRow
                      icon="gearshape"
                      title={t('family.settings')}
                      sub={t('family.settingsSub')}
                      onPress={() => router.push('/family-settings')}
                    />
                    <View style={[styles.divider, { backgroundColor: palette.separator }]} />
                    <ManageRow
                      icon="trash"
                      title={t('family.dissolve')}
                      sub={t('family.dissolveSub')}
                      onPress={onDissolve}
                      danger
                    />
                  </>
                ) : (
                  <>
                    <ManageRow
                      icon="gearshape"
                      title={t('family.settings')}
                      sub={t('currency.memberSettings')}
                      onPress={() => router.push('/family-settings')}
                    />
                    <View style={[styles.divider, { backgroundColor: palette.separator }]} />
                    <ManageRow
                      icon="rectangle.portrait.and.arrow.right"
                      title={t('family.leave')}
                      sub={t('family.leaveSub')}
                      onPress={onLeave}
                      danger
                    />
                  </>
                )}
              </View>
            </View>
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
            <ThemedText style={[styles.title, { color: palette.textPrimary }]}>{t('family.title')}</ThemedText>
            {family ? (
              <HeaderGlassButton
                icon="bell.fill"
                tintColor={palette.textPrimary}
                onPress={() => setNotifyOpen(true)}
                label={t('family.notifications')}
                hint={unreadCount > 0 ? t('common.unreadCount', { count: unreadCount }) : undefined}
              >
                {unreadCount > 0 ? (
                  <View
                    style={[
                      styles.notificationDot,
                      { backgroundColor: palette.unreadBadge, borderColor: palette.base },
                    ]}
                  />
                ) : null}
              </HeaderGlassButton>
            ) : null}
          </Animated.View>
        </View>
      </View>
      <InviteSheet visible={inviteOpen} onClose={() => setInviteOpen(false)} />
      <ScanSheet visible={scanOpen} onClose={() => setScanOpen(false)} />
      <DangerConfirmSheet
        visible={dissolveOpen}
        title={t('family.dissolve')}
        message={t('family.dissolveMessage')}
        matchLabel={family ? t('family.dissolveMatch', { name: family.name }) : t('family.dissolveMatchEmpty')}
        matchValue={family?.name ?? ''}
        slideLabel={t('family.dissolveSlide')}
        onConfirm={async () => {
          await dissolveM.mutateAsync();
        }}
        onClose={() => setDissolveOpen(false)}
      />
      <RecordSheet
        visible={recordOpen}
        editing={null}
        familyId={family?.id ?? ''}
        recorderId={myId ?? ''}
        onClose={() => setRecordOpen(false)}
      />
      <TransactionDetailSheet
        visible={detailTransaction != null}
        transaction={detailTransaction}
        onClose={() => setDetailTransaction(null)}
      />
      <NotificationCenterSheet visible={notifyOpen} onClose={() => setNotifyOpen(false)} />
    </View>
  );
}

// ── Hero 单项统计：图标 + 数值 + 标签（常驻彩色/封面之上，用白字）──

const styles = StyleSheet.create({
  root: { flex: 1 },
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
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[3], paddingHorizontal: Space[6] },
  emptyActions: { width: '100%', gap: Space[3], marginTop: Space[4] },
  primary: { height: 50, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontSize: 17, fontWeight: '600' },
  secondary: {
    height: 50,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: { paddingHorizontal: Space[4], paddingBottom: TabBarInset, gap: Space[5] },

  // Hero（品牌蓝渐变 / 封面图之上，白字 + 毛玻璃统计条）
  hero: { borderRadius: Radius.lg, padding: Space[4], gap: Space[4], overflow: 'hidden' },
  heroGradient: { experimental_backgroundImage: FixedColors.coverGradient },
  // 顶部略暗（白字标题可读）→ 中段透 → 底部加深（毛玻璃统计条上白字可读）
  heroScrim: {
    experimental_backgroundImage: FixedColors.coverScrim,
  },
  heroHead: { gap: Space[2] },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: Space[3] },
  heroBadgeGlass: {
    width: 50,
    height: 50,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: FixedColors.photoBadge,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: FixedColors.photoBadgeBorder,
  },
  heroBadgeText: { fontSize: 24, lineHeight: 30, fontWeight: '700', color: FixedColors.onPhoto },
  heroName: { fontSize: 22, lineHeight: 28, fontWeight: '700', color: FixedColors.onPhoto },
  heroMetaRow: { flexDirection: 'row', alignItems: 'center', gap: Space[1], marginTop: 2 },
  heroMeta: { fontSize: 13, lineHeight: 18, color: FixedColors.onPhotoSecondary },
  heroTagline: { fontSize: 13, lineHeight: 18, color: 'rgba(255,255,255,0.78)' },
  heroHouse: { position: 'absolute', top: -8, right: -10 },
  heroRoleBadge: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: Radius.sm,
    backgroundColor: FixedColors.photoBadge,
  },
  heroRoleBadgeText: { fontSize: 12, lineHeight: 16, fontWeight: '600', color: FixedColors.onPhoto },

  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.md,
    paddingVertical: Space[3],
    paddingHorizontal: Space[1],
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  heroStatDivider: { width: StyleSheet.hairlineWidth, height: 28, backgroundColor: FixedColors.photoBadge },

  // 通用卡片 / 区块
  card: { borderRadius: Radius.lg, overflow: 'hidden' },
  section: { gap: Space[2] },
  sectionTitle: { fontSize: 17, fontWeight: '600', paddingHorizontal: Space[1] },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: Space[4] },

  // 快捷功能（正方形瓦片，4 列网格；超过 4 个自动换行，末行左对齐）
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: Space[2] },
  notificationDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 10,
    height: 10,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
});
