import { dangerActionColor } from '@/constants/action-colors';
import { type FamilyMembership, type SavingsGoal, type Transaction } from '@/api';
import { ThemedText } from '@/components/themed-text';
import { UserAvatar } from '@/components/user-avatar';
import { budgetProgressColor, Radius, Space, usePalette } from '@/constants/design';
import { MAX_FAMILY_MEMBERS } from '@/constants/family';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { t, useLocalePreference } from '@/i18n';
import { budgetLevel } from '@/lib/budget';
import { Image } from 'expo-image';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';

export function HeroStat({
  icon,
  value,
  unit,
  label,
}: {
  icon: SymbolViewProps['name'];
  value: string;
  unit?: string;
  label: string;
}) {
  return (
    <View style={styles.heroStat}>
      <View style={styles.heroStatIcon}>
        <SymbolView name={icon} tintColor="rgba(255,255,255,0.9)" size={15} />
      </View>
      <View style={styles.heroStatBody}>
        <View style={styles.heroStatValueRow}>
          <ThemedText style={styles.heroStatValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
            {value}
          </ThemedText>
          {unit ? <ThemedText style={styles.heroStatUnit}>{unit}</ThemedText> : null}
        </View>
        <ThemedText style={styles.heroStatLabel} numberOfLines={1}>
          {label}
        </ThemedText>
      </View>
    </View>
  );
}

// ── 多人家庭：首页协作概览（名册与权限操作下沉至成员管理 Sheet）──

export function FamilyCollaborationCard({
  members,
  memberCount,
  membersMessage,
  activityMessage,
  todayCount,
  monthParticipantCount,
  myMonthCount,
  myStreak,
  latestTransaction,
  latestCategoryName,
  latestRecorderName,
  canInvite,
  onManage,
  onRecord,
  onInvite,
  onViewLatest,
  onRetry,
}: {
  members: FamilyMembership[];
  memberCount: number;
  membersMessage: string | null;
  activityMessage: string | null;
  todayCount: number;
  monthParticipantCount: number;
  myMonthCount: number;
  myStreak: number;
  latestTransaction: Transaction | null;
  latestCategoryName: string | null;
  latestRecorderName: string | null;
  canInvite: boolean;
  onManage: () => void;
  onRecord: () => void;
  onInvite: () => void;
  onViewLatest: () => void;
  onRetry: () => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const palette = usePalette();
  useLocalePreference();
  const hasTodayActivity = todayCount > 0 && latestTransaction != null;
  const hasMonthActivity = latestTransaction != null;
  const latestText = latestTransaction
    ? t('family.latestLine', {
        who: latestRecorderName ?? t('common.familyMember'),
        what: latestCategoryName ?? t('family.txnFallback'),
      })
    : t('family.latestFallback');

  return (
    <View style={styles.section}>
      <View style={[styles.card, styles.collaborationCard, { backgroundColor: palette.card }]}>
        {/* 标题区是唯一的成员管理入口，避免与卡内主 CTA 发生嵌套点击冲突。 */}
        <Pressable
          onPress={onManage}
          style={styles.collaborationHeader}
          accessibilityRole="button"
          accessibilityLabel={t('family.openMembers')}
          accessibilityHint={t('family.openMembersHint')}
        >
          <View style={styles.collaborationTitleRow}>
            <ThemedText style={[styles.collaborationTitle, { color: palette.textPrimary }]}>
              {t('family.collaboration')}
            </ThemedText>
            <ThemedText style={[styles.collaborationCount, { color: palette.textHint }]}>
              {memberCount}/{MAX_FAMILY_MEMBERS}
            </ThemedText>
          </View>
          <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={16} />
        </Pressable>

        {membersMessage ? (
          <Pressable accessibilityRole="button" onPress={onRetry}>
            <ThemedText style={[styles.collaborationEmptyDetail, { color: palette.textSecondary }]}>
              {membersMessage} · {t('common.retry')}
            </ThemedText>
          </Pressable>
        ) : (
          <View
            style={styles.collaborationAvatars}
            accessibilityLabel={t('family.membersA11y', { count: members.length })}
            accessible
          >
            {members.map((member) => (
              <UserAvatar key={member.id} avatarUrl={member.avatarUrl} nickname={member.nickname} size={44} />
            ))}
          </View>
        )}

        {activityMessage ? (
          <Pressable accessibilityRole="button" onPress={onRetry}>
            <ThemedText style={[styles.collaborationEmptyDetail, { color: palette.textSecondary }]}>
              {activityMessage} · {t('common.retry')}
            </ThemedText>
          </Pressable>
        ) : (
          <>
            {!hasTodayActivity ? (
              <View style={styles.collaborationEmpty}>
                <View style={styles.collaborationEmptyHeadline}>
                  <Image
                    source={require('@/assets/images/family-records-empty.svg')}
                    style={styles.collaborationEmptyIcon}
                    contentFit="contain"
                    accessible={false}
                  />
                  <ThemedText style={[styles.collaborationEmptyTitle, { color: palette.textPrimary }]}>
                    {t('family.emptyToday')}
                  </ThemedText>
                </View>
              </View>
            ) : null}

            {hasMonthActivity ? (
              <>
                <View style={[styles.collaborationStats, { backgroundColor: palette.elevated }]}>
                  <CollaborationStat
                    label={t('family.monthJoin')}
                    value={`${monthParticipantCount} ${t('common.peopleUnit')}`}
                    color={palette.state.success.foreground}
                  />
                  <View style={[styles.collaborationStatDivider, { backgroundColor: palette.separator }]} />
                  <CollaborationStat
                    label={t('family.streakShort')}
                    value={`${myStreak} ${t('common.dayUnit')}`}
                    color={palette.state.warning.foreground}
                  />
                  <View style={[styles.collaborationStatDivider, { backgroundColor: palette.separator }]} />
                  <CollaborationStat
                    label={t('family.monthCount')}
                    value={`${myMonthCount} ${t('common.countUnit')}`}
                    color={palette.accent}
                  />
                </View>
                <View style={styles.collaborationRecentRow}>
                  <View style={[styles.collaborationRecentDot, { backgroundColor: palette.accent }]} />
                  <View style={styles.collaborationRecentText}>
                    <ThemedText
                      style={[styles.collaborationRecentTitle, { color: palette.textSecondary }]}
                      numberOfLines={1}
                    >
                      {latestText}
                    </ThemedText>
                    <ThemedText
                      style={[styles.collaborationRecentAmount, { color: palette.textPrimary }]}
                      numberOfLines={1}
                    >
                      {formatAmount(latestTransaction.amount)}
                    </ThemedText>
                  </View>
                  <Pressable
                    onPress={onViewLatest}
                    style={styles.collaborationViewAction}
                    accessibilityRole="button"
                    accessibilityLabel={t('family.viewLatest')}
                    accessibilityHint={t('family.viewLatestHint')}
                  >
                    <ThemedText style={[styles.collaborationViewActionText, { color: palette.accent }]}>
                      {t('family.viewActivity')}
                    </ThemedText>
                  </Pressable>
                </View>
              </>
            ) : null}

            {!hasMonthActivity ? (
              <ThemedText style={[styles.collaborationEmptyDetail, { color: palette.textSecondary }]}>
                {t('family.emptyMonth')}
              </ThemedText>
            ) : null}
          </>
        )}

        {/* 记账是可连续完成的主任务；成功后更新内容，不撤走入口。邀请只由户主权限与人数上限决定。 */}
        <View style={styles.collaborationActions}>
          <Pressable
            onPress={onRecord}
            style={({ pressed }) => [
              styles.collaborationAction,
              { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
            ]}
            accessibilityRole="button"
            accessibilityLabel={t('home.recordCta')}
            accessibilityHint={t('home.recordA11yHint')}
          >
            <SymbolView name="square.and.pencil" tintColor={palette.primaryButton.fg} size={17} />
            <ThemedText style={[styles.collaborationActionText, { color: palette.primaryButton.fg }]}>
              {t('home.recordCta')}
            </ThemedText>
          </Pressable>
          {canInvite ? (
            <Pressable
              onPress={onInvite}
              style={[styles.collaborationInviteAction, { borderColor: palette.separator }]}
              accessibilityRole="button"
              accessibilityLabel={t('family.invite')}
              accessibilityHint={t('family.inviteHint')}
            >
              <SymbolView name="person.crop.circle.badge.plus" tintColor={palette.textPrimary} size={17} />
              <ThemedText style={[styles.collaborationInviteActionText, { color: palette.textPrimary }]}>
                {t('family.invite')}
              </ThemedText>
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

function CollaborationStat({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <View style={styles.collaborationStat}>
      <ThemedText style={[styles.collaborationStatText, { color }]}>{`${label} ${value}`}</ThemedText>
    </View>
  );
}

// ── 家庭当下：预算执行 + 精选储蓄目标，两行均可点进各自面板（当下状态 + 行动）──

export function FamilyNowCard({
  palette,
  budgetSet,
  budgetMessage,
  budgetUsed,
  budgetTotal,
  budgetPct,
  budgetRemaining,
  daysLeft,
  goal,
  savingsMessage,
  activeGoalCount,
  isOwner,
  onBudget,
  onSavingsList,
  onGoalDetail,
}: {
  palette: ReturnType<typeof usePalette>;
  budgetSet: boolean;
  budgetMessage: string | null;
  budgetUsed: number;
  budgetTotal: number;
  budgetPct: number;
  budgetRemaining: number;
  daysLeft: number;
  goal: SavingsGoal | null;
  savingsMessage: string | null;
  activeGoalCount: number;
  isOwner: boolean;
  onBudget: () => void;
  onSavingsList: () => void;
  onGoalDetail: (id: string) => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const level = budgetLevel(budgetPct);
  useLocalePreference();
  const budgetColor = budgetProgressColor(palette, level);
  const goalPct =
    goal && goal.target_amount > 0 ? Math.min(100, Math.round((goal.saved_amount / goal.target_amount) * 100)) : 0;
  const goalRemain = goal ? Math.max(0, goal.target_amount - goal.saved_amount) : 0;

  return (
    <View style={styles.section}>
      <ThemedText style={[styles.sectionTitle, { color: palette.textPrimary }]}>{t('family.now')}</ThemedText>
      <View style={[styles.card, { backgroundColor: palette.card }]}>
        {/* 预算行 */}
        <Pressable style={styles.nowBlock} onPress={onBudget}>
          <View style={styles.nowHead}>
            <View style={styles.nowHeadL}>
              <SymbolView name="chart.pie.fill" tintColor={palette.accent} size={14} />
              <ThemedText style={[styles.nowLabel, { color: palette.textPrimary }]}>
                {t('family.monthBudget')}
              </ThemedText>
            </View>
            <View style={styles.nowHeadR}>
              {budgetSet ? (
                <ThemedText style={[styles.nowMeta, { color: palette.textHint }]}>
                  {t('family.daysToEnd', { days: daysLeft })}
                </ThemedText>
              ) : null}
              <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={13} />
            </View>
          </View>
          {!budgetMessage && budgetSet ? (
            <>
              <View style={styles.nowAmountRow}>
                <View style={styles.nowAmountLeft}>
                  <ThemedText style={[styles.nowAmountBig, { color: palette.textPrimary }]}>
                    {formatAmount(budgetUsed)}
                  </ThemedText>
                  <ThemedText style={[styles.nowAmountSub, { color: palette.textSecondary }]}>
                    {' / '}
                    {formatAmount(budgetTotal)}
                  </ThemedText>
                </View>
                <ThemedText style={[styles.nowPct, { color: budgetColor }]}>{budgetPct}%</ThemedText>
              </View>
              <View style={[styles.nowTrack, { backgroundColor: palette.controlTrack }]}>
                <View
                  style={[styles.nowFill, { backgroundColor: budgetColor, width: `${Math.min(100, budgetPct)}%` }]}
                />
              </View>
              <ThemedText style={[styles.nowFoot, { color: palette.textSecondary }]}>
                {budgetRemaining >= 0
                  ? t('common.leftoverOf', { amount: formatAmount(budgetRemaining) })
                  : t('common.overBy', { amount: formatAmount(-budgetRemaining) })}
              </ThemedText>
            </>
          ) : (
            <ThemedText style={[styles.nowFoot, { color: palette.textSecondary }]}>
              {budgetMessage ?? (isOwner ? t('family.setBudget') : t('family.askOwnerBudget'))}
            </ThemedText>
          )}
        </Pressable>

        <View style={[styles.divider, { backgroundColor: palette.separator }]} />

        {/* 储蓄行：有目标 → 精选目标进度（点进详情）；无 → 引导建目标 */}
        {!savingsMessage && goal ? (
          <Pressable style={styles.nowBlock} onPress={() => onGoalDetail(goal.id)}>
            <View style={styles.nowHead}>
              <View style={styles.nowHeadL}>
                <SymbolView name="target" tintColor={palette.accent} size={14} />
                <ThemedText style={[styles.nowLabel, { color: palette.textPrimary }]} numberOfLines={1}>
                  {goal.name}
                </ThemedText>
              </View>
              <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={13} />
            </View>
            <View style={styles.nowAmountRow}>
              <View style={styles.nowAmountLeft}>
                <ThemedText style={[styles.nowAmountBig, { color: palette.textPrimary, fontSize: 18 }]}>
                  {formatAmount(goal.saved_amount)}
                </ThemedText>
                <ThemedText style={[styles.nowAmountSub, { color: palette.textSecondary }]}>
                  {' / '}
                  {formatAmount(goal.target_amount)}
                </ThemedText>
              </View>
              <ThemedText style={[styles.nowPct, { color: palette.accent }]}>{goalPct}%</ThemedText>
            </View>
            <View style={[styles.nowTrack, { backgroundColor: palette.controlTrack }]}>
              <View style={[styles.nowFill, { backgroundColor: palette.accent, width: `${goalPct}%` }]} />
            </View>
            <ThemedText style={[styles.nowFoot, { color: palette.textSecondary }]}>
              {goalRemain > 0 ? t('family.goalRemain', { amount: formatAmount(goalRemain) }) : t('family.goalDone')}
              {activeGoalCount > 1 ? t('family.moreGoals', { count: activeGoalCount - 1 }) : ''}
            </ThemedText>
          </Pressable>
        ) : (
          <Pressable style={styles.nowBlock} onPress={onSavingsList}>
            <View style={styles.nowHead}>
              <View style={styles.nowHeadL}>
                <SymbolView name="target" tintColor={palette.accent} size={14} />
                <ThemedText style={[styles.nowLabel, { color: palette.textPrimary }]}>
                  {t('family.savingsGoals')}
                </ThemedText>
              </View>
              <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={13} />
            </View>
            <ThemedText style={[styles.nowFoot, { color: palette.textSecondary }]}>
              {savingsMessage ?? t('family.startGoal')}
            </ThemedText>
          </Pressable>
        )}
      </View>
    </View>
  );
}

// ── 单人家庭：邀请引导卡（主 CTA 用墨色 ink，见 DESIGN §2.5 例外③）──

export function InviteGuideCard({
  palette,
  onGenerate,
  onScan,
}: {
  palette: ReturnType<typeof usePalette>;
  onGenerate: () => void;
  onScan: () => void;
}) {
  useLocalePreference();
  return (
    <View style={[styles.card, styles.invite, { backgroundColor: palette.bannerTint }]}>
      <View style={[styles.inviteIcon, { backgroundColor: palette.card }]}>
        <SymbolView name="person.2.fill" tintColor={palette.accent} size={26} />
      </View>
      <ThemedText style={[styles.inviteTitle, { color: palette.textPrimary }]}>{t('family.soloTitle')}</ThemedText>
      <ThemedText style={[styles.inviteBody, { color: palette.textSecondary }]}>{t('family.soloBody')}</ThemedText>
      <Pressable
        style={({ pressed }) => [
          styles.invitePrimary,
          { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
        ]}
        onPress={onGenerate}
      >
        <SymbolView name="person.crop.circle.badge.plus" tintColor={palette.primaryButton.fg} size={18} />
        <ThemedText style={[styles.invitePrimaryText, { color: palette.primaryButton.fg }]}>
          {t('family.generateCode')}
        </ThemedText>
      </Pressable>
      <Pressable onPress={onScan}>
        <ThemedText style={[styles.inviteGhost, { color: palette.link }]}>{t('family.orScan')}</ThemedText>
      </Pressable>
    </View>
  );
}

// ── 快捷功能瓦片 ──

export function QuickTile({
  icon,
  title,
  sub,
  onPress,
}: {
  icon: SymbolViewProps['name'];
  title: string;
  sub: string;
  onPress: () => void;
}) {
  const palette = usePalette();
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.quickTile, { backgroundColor: pressed ? palette.pressed : palette.card }]}
    >
      {/* 单色近黑图标：与黑按钮同语言，全页彩色只留给金额/进度/选中（DESIGN §2 黑白灰骨架）。 */}
      <SymbolView name={icon} tintColor={palette.textPrimary} size={26} />
      <ThemedText style={[styles.quickTitle, { color: palette.textPrimary }]} numberOfLines={2}>
        {title}
      </ThemedText>
      <ThemedText style={[styles.quickSub, { color: palette.textHint }]} numberOfLines={1}>
        {sub}
      </ThemedText>
    </Pressable>
  );
}

// ── 家庭管理行：图标 + 标题/副标题 + 箭头 ──

export function ManageRow({
  icon,
  title,
  sub,
  onPress,
  danger,
  disabled,
}: {
  icon: SymbolViewProps['name'];
  title: string;
  sub: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
}) {
  const palette = usePalette();
  // 非危险项图标用近黑，与快捷功能瓦片同语言；危险项（解散/退出）保持红。
  const tint = danger ? dangerActionColor : palette.textPrimary;
  const titleColor = danger ? dangerActionColor : palette.textPrimary;
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.manageRow, { opacity: disabled ? 0.4 : 1 }]}>
      <SymbolView name={icon} tintColor={tint} size={20} />
      <View style={styles.flex}>
        <ThemedText style={[styles.manageTitle, { color: titleColor }]}>{title}</ThemedText>
        <ThemedText style={[styles.manageSub, { color: palette.textSecondary }]}>{sub}</ThemedText>
      </View>
      {!danger ? <SymbolView name="chevron.right" tintColor={palette.iconMuted} size={14} /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  heroStat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Space[2], paddingHorizontal: Space[1] },
  heroStatIcon: {
    width: 28,
    height: 28,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  heroStatBody: { flex: 1, gap: 1 },
  heroStatValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  heroStatValue: { flexShrink: 1, fontSize: 15, lineHeight: 19, fontWeight: '700', color: '#FFFFFF' },
  heroStatUnit: { fontSize: 11, lineHeight: 14, color: 'rgba(255,255,255,0.78)' },
  heroStatLabel: { fontSize: 11, lineHeight: 14, color: 'rgba(255,255,255,0.78)' },

  // 通用卡片 / 区块
  card: { borderRadius: Radius.lg, overflow: 'hidden' },
  section: { gap: Space[2] },
  sectionTitle: { fontSize: 17, fontWeight: '600', paddingHorizontal: Space[1] },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: Space[4] },

  // 家庭协作：首页用「状态 + 行动」代替逐行成员名册，完整名册下沉至成员管理。
  collaborationCard: { paddingHorizontal: Space[4], paddingVertical: Space[3], gap: Space[3] },
  collaborationHeader: {
    minHeight: 38,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  collaborationTitleRow: { flexDirection: 'row', alignItems: 'baseline', gap: Space[2] },
  collaborationTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  collaborationCount: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
  collaborationAvatars: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space[3] },
  collaborationStats: {
    minHeight: 28,
    borderRadius: Radius.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingHorizontal: Space[2],
  },
  collaborationStat: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  collaborationStatText: { fontSize: 13, lineHeight: 18, fontWeight: '500' },
  collaborationStatDivider: { width: StyleSheet.hairlineWidth, height: 22 },
  collaborationRecentRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  collaborationRecentDot: { width: 8, height: 8, borderRadius: Radius.full, flexShrink: 0 },
  collaborationRecentText: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'baseline', gap: Space[2] },
  collaborationRecentTitle: { flexShrink: 1, fontSize: 14, lineHeight: 19, fontWeight: '500' },
  collaborationRecentAmount: { flexShrink: 0, fontSize: 14, lineHeight: 19, fontWeight: '600' },
  collaborationViewAction: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space[1] },
  collaborationViewActionText: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  collaborationEmpty: { alignItems: 'center', gap: Space[1], paddingTop: Space[1] },
  collaborationEmptyHeadline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space[2] },
  collaborationEmptyIcon: {
    width: 34,
    height: 34,
  },
  collaborationEmptyTitle: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  collaborationEmptyDetail: { fontSize: 13, lineHeight: 18, textAlign: 'center' },
  collaborationActions: { flexDirection: 'row', alignSelf: 'stretch', gap: Space[2], marginBottom: Space[2] },
  collaborationAction: {
    height: 44,
    borderRadius: Radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    flex: 1,
  },
  collaborationActionText: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  collaborationInviteAction: {
    height: 44,
    borderRadius: Radius.md,
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  collaborationInviteActionText: { fontSize: 15, lineHeight: 21, fontWeight: '600' },

  // 家庭当下（预算 / 储蓄）
  nowBlock: { paddingVertical: Space[3], paddingHorizontal: Space[4], gap: 7 },
  nowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  nowHeadL: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 },
  nowHeadR: { flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 0 },
  nowLabel: { fontSize: 14.5, fontWeight: '600', flexShrink: 1 },
  nowMeta: { fontSize: 12 },
  nowAmountRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  nowAmountLeft: { flexDirection: 'row', alignItems: 'baseline', flexShrink: 1 },
  nowAmountBig: { fontSize: 20, fontWeight: '700' },
  nowAmountSub: { fontSize: 13 },
  nowPct: { fontSize: 13, fontWeight: '600' },
  nowTrack: { width: '100%', height: 7, borderRadius: Radius.full, overflow: 'hidden' },
  nowFill: { height: 7, borderRadius: Radius.full },
  nowFoot: { fontSize: 12, lineHeight: 16 },

  // 单人家庭邀请引导
  invite: { alignItems: 'center', gap: Space[2], padding: Space[5] },
  inviteIcon: { width: 50, height: 50, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  inviteTitle: { fontSize: 16, fontWeight: '600', marginTop: Space[1] },
  inviteBody: { fontSize: 13, lineHeight: 19, textAlign: 'center', paddingHorizontal: Space[2] },
  invitePrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    alignSelf: 'stretch',
    height: 46,
    borderRadius: Radius.md,
    marginTop: Space[2],
  },
  invitePrimaryText: { fontSize: 16, fontWeight: '600' },
  inviteGhost: { fontSize: 13.5, fontWeight: '500', marginTop: Space[1] },
  quickTile: {
    width: '23.5%',
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[1],
    padding: Space[2],
    borderRadius: Radius.lg,
    overflow: 'visible',
  },
  quickTitle: { fontSize: 13, lineHeight: 16, fontWeight: '600', marginTop: 2, textAlign: 'center' },
  quickSub: { fontSize: 11, lineHeight: 14 },

  // 家庭管理
  manageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    paddingVertical: Space[3],
    paddingHorizontal: Space[4],
  },
  manageTitle: { fontSize: 16, fontWeight: '500' },
  manageSub: { fontSize: 12, lineHeight: 15, marginTop: 1 },
});
