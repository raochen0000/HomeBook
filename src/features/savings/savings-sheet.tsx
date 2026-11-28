import { dangerActionColor } from '@/constants/action-colors';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { useCurrencyDraft } from '@/features/family/use-currency-draft';
/**
 * 储蓄目标（流程 7）：列表 / 详情 / 新建·编辑 / 存入·取出，单 Modal 内 view 状态切换。
 * - 所有成员可创建、存入、取出；仅户主可删除（删除回吐余额为收入流水，走 RPC）。
 * - 每家最多 5 个进行中目标。存满 100% 首次达成弹中性达成提示（DESIGN §12，去礼花/庆祝）。
 * - 存入生成「储蓄·目标存入」支出流水、取出生成「储蓄·目标取出」收入流水（资金可对账）。
 */
import { SymbolView } from 'expo-symbols';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  useCreateGoal,
  useDeleteGoal,
  useMyFamily,
  useMyProfile,
  useSavingsDeposit,
  useSavingsEntries,
  useSavingsGoals,
  useSavingsWithdraw,
  useUpdateGoal,
  type SavingsGoal,
} from '@/api';
import { AmountField } from '@/components/amount-field';
import { SwiftUITextField } from '@/components/swift-ui-text-field';
import { PageSheet } from '@/components/page-sheet';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import { toast } from '@/components/toast';
import { Radius, Space, usePalette, useSheetPalette } from '@/constants/design';
import { CacheInlineNotice, hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { alertOk, t, useLocalePreference } from '@/i18n';
import { INTL_LOCALE } from '@/i18n/locale';

import { isNetworkAvailable } from '@/lib/query-network';

const MAX_ACTIVE = 5;

type ViewState =
  | { mode: 'list' }
  | { mode: 'detail'; goalId: string }
  | { mode: 'form'; goal: SavingsGoal | null }
  | { mode: 'txn'; goalId: string; dir: 'deposit' | 'withdraw' };

/** 元字符串 → 分。 */
const toCents = (raw: string) => Math.round(Number(raw || '0') * 100);

function progressPct(saved: number, target: number): number {
  if (target <= 0) return 0;
  return Math.min(100, Math.round((saved / target) * 100));
}

function daysLeft(deadline: string | null): number | null {
  if (!deadline) return null;
  const d = new Date(deadline);
  const now = new Date();
  return Math.ceil((d.getTime() - now.getTime()) / 86400000);
}

export function SavingsScreen({ initialGoalId }: { initialGoalId?: string | null }) {
  const palette = useSheetPalette();
  useLocalePreference();
  const goalsQ = useSavingsGoals();
  const familyQ = useMyFamily();
  const profileQ = useMyProfile();
  const [view, setView] = useState<ViewState>(
    initialGoalId ? { mode: 'detail', goalId: initialGoalId } : { mode: 'list' },
  );
  const [open, setOpen] = useState(!!initialGoalId);
  const goals = goalsQ.data ?? [];
  const show = (next: ViewState) => {
    setView(next);
    setOpen(next.mode !== 'list');
  };
  const close = () => setOpen(false);
  const goal = view.mode === 'detail' || view.mode === 'txn' ? goals.find((item) => item.id === view.goalId) : null;
  const failed =
    !goalsQ.data &&
    (goalsQ.isError ||
      familyQ.isError ||
      profileQ.isError ||
      (goalsQ.fetchStatus === 'paused' && !isNetworkAvailable()));

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      {failed ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void familyQ.refetch();
            void profileQ.refetch();
            void goalsQ.refetch();
          }}
          style={styles.root}
        >
          <Text style={{ color: palette.textSecondary }}>
            {t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')} · {t('common.retry')}
          </Text>
        </Pressable>
      ) : (
        <GoalList
          notice={
            goalsQ.data ? (
              <CacheInlineNotice
                failed={hasSettledRefreshFailure([goalsQ, familyQ, profileQ])}
                updatedAt={goalsQ.dataUpdatedAt}
              />
            ) : null
          }
          palette={palette}
          goals={goals}
          loading={goalsQ.isLoading || (!goalsQ.data && goalsQ.isPending)}
          setView={show}
        />
      )}
      <PageSheet visible={open} onClose={close} onDismiss={() => setView({ mode: 'list' })} allowSwipeDismissal>
        {view.mode === 'detail' && goal ? <GoalDetail goal={goal} onBack={close} setView={setView} /> : null}
        {view.mode === 'form' ? (
          <GoalForm
            goal={view.goal}
            onBack={() => (view.goal ? setView({ mode: 'detail', goalId: view.goal.id }) : close())}
          />
        ) : null}
        {view.mode === 'txn' && goal ? (
          <TxnForm
            goal={goal}
            dir={view.dir}
            onBack={() => setView({ mode: 'detail', goalId: goal.id })}
            onAchieved={(name) => toast.success(t('savings.achieved', { name }))}
          />
        ) : null}
      </PageSheet>
    </View>
  );
}

// ── 目标列表 ─────────────────────────────────────────────────────────────────
function GoalList({
  notice,
  palette,
  goals,
  loading,
  setView,
}: {
  notice: ReactNode;
  palette: ReturnType<typeof usePalette>;
  goals: SavingsGoal[];
  loading: boolean;
  setView: (v: ViewState) => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  useLocalePreference();
  const onNew = () => {
    if (goals.length >= MAX_ACTIVE) {
      Alert.alert(t('savings.fullTitle'), t('savings.fullBody', { max: MAX_ACTIVE }), alertOk());
      return;
    }
    setView({ mode: 'form', goal: null });
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.flex}>
      {/* 悬浮磨砂标题区（自动保存型：纯标题，DESIGN §9.9）；关闭靠下滑手势 */}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      ) : goals.length === 0 ? (
        <View style={styles.center}>
          {notice}
          <SymbolView name="target" tintColor={palette.iconMuted} size={48} />
          <Text style={{ color: palette.textSecondary }}>{t('savings.empty')}</Text>
          <Text style={{ color: palette.textHint, fontSize: 13 }}>{t('savings.emptyHint')}</Text>
          <Pressable
            onPress={onNew}
            style={({ pressed }) => [
              styles.primary,
              { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
            ]}
          >
            <Text style={[styles.primaryText, { color: palette.primaryButton.fg }]}>{t('savings.create')}</Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
          {notice}
          {goals.map((g) => {
            const pct = progressPct(g.saved_amount, g.target_amount);
            const dl = daysLeft(g.deadline);
            const done = g.saved_amount >= g.target_amount;
            return (
              <Pressable
                key={g.id}
                onPress={() => setView({ mode: 'detail', goalId: g.id })}
                style={[styles.goalCard, { backgroundColor: palette.card }]}
              >
                <View style={styles.goalHead}>
                  <Text style={[styles.goalName, { color: palette.textPrimary }]}>{g.name}</Text>
                  {done ? (
                    <SymbolView name="checkmark.seal.fill" tintColor={palette.state.success.foreground} size={18} />
                  ) : null}
                </View>
                <ProgressBar pct={pct} palette={palette} />
                <View style={styles.goalMeta}>
                  <Text style={[styles.goalSaved, { color: palette.textPrimary }]}>
                    {formatAmount(g.saved_amount, '')}
                    <Text style={{ color: palette.textHint }}> / {formatAmount(g.target_amount, '')}</Text>
                  </Text>
                  <Text style={{ color: palette.textSecondary, fontSize: 13 }}>
                    {pct}%{dl != null ? (dl >= 0 ? t('savings.daysLeft', { count: dl }) : t('savings.expired')) : ''}
                  </Text>
                </View>
              </Pressable>
            );
          })}
          <Pressable
            onPress={onNew}
            style={({ pressed }) => [
              styles.addGoal,
              {
                borderColor: palette.separator,
                backgroundColor: pressed ? palette.outlineButtonPressed : 'transparent',
              },
            ]}
          >
            <SymbolView name="plus" tintColor={palette.accent} size={18} />
            <Text style={{ color: palette.link, fontSize: 16 }}>{t('savings.create')}</Text>
          </Pressable>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

// ── 目标详情 ─────────────────────────────────────────────────────────────────
function GoalDetail({
  goal,
  onBack,
  setView,
}: {
  goal: SavingsGoal;
  onBack: () => void;
  setView: (v: ViewState) => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const currencyDraft = useCurrencyDraft(goal.family_id);
  const palette = useSheetPalette();
  const withdrawDisabled = goal.saved_amount <= 0;
  const withdrawColors = withdrawDisabled ? palette.disabledButton : palette.secondaryButton;
  const { locale } = useLocalePreference();
  const profileQ = useMyProfile();
  const familyQ = useMyFamily();
  const entriesQ = useSavingsEntries(goal.id);
  const deleteM = useDeleteGoal();

  const isOwner = familyQ.data?.owner_user_id === profileQ.data?.id;
  const pct = progressPct(goal.saved_amount, goal.target_amount);
  const remaining = Math.max(0, goal.target_amount - goal.saved_amount);
  const dl = daysLeft(goal.deadline);

  const onDelete = () => {
    if (!isOwner) {
      Alert.alert(t('savings.ownerOnlyDelete'), t('savings.ownerOnlyDeleteBody'), alertOk());
      return;
    }
    Alert.alert(
      t('savings.deleteTitle'),
      t('savings.deleteBody', { name: goal.name, amount: formatAmount(goal.saved_amount, '') }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            try {
              const expectedCurrency = await currencyDraft.verify();
              if (!expectedCurrency) return;
              await deleteM.mutateAsync({ goalId: goal.id, expectedCurrency });
              onBack();
            } catch (e) {
              if (await currencyDraft.handleConflict(e)) return;
              Alert.alert(t('home.deleteFailed'), (e as Error).message ?? String(e), alertOk());
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.flex}>
      {/* 子视图：仅返回（DESIGN §9.9）；「编辑」入口移入内容区 */}
      <SheetHeader title={goal.name} onClose={onBack} />

      <ScrollView contentContainerStyle={[styles.content, { paddingTop: SHEET_CONTENT_TOP_PADDING }]}>
        <View style={[styles.detailCard, { backgroundColor: palette.card }]}>
          <Text style={[styles.detailSaved, { color: palette.textPrimary }]}>
            {formatAmount(goal.saved_amount, '')}
          </Text>
          <Text style={{ color: palette.textSecondary }}>
            {t('savings.targetOf', { amount: formatAmount(goal.target_amount, '') })}
          </Text>
          <ProgressBar pct={pct} palette={palette} big />
          <View style={styles.detailMetaRow}>
            <Detail label={t('savings.progress')} value={`${pct}%`} palette={palette} />
            <Detail label={t('savings.remain')} value={formatAmount(remaining, '')} palette={palette} />
            <Detail
              label={t('savings.deadline')}
              value={
                dl != null
                  ? dl >= 0
                    ? t('savings.daysValue', { count: dl })
                    : t('savings.expiredShort')
                  : t('common.none')
              }
              palette={palette}
            />
          </View>
        </View>

        {/* 存入 / 取出 */}
        <View style={styles.txnBtns}>
          <Pressable
            onPress={() => setView({ mode: 'txn', goalId: goal.id, dir: 'deposit' })}
            style={({ pressed }) => [
              styles.txnBtn,
              { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
            ]}
          >
            <SymbolView name="arrow.down" tintColor={palette.primaryButton.fg} size={16} weight="semibold" />
            <Text style={[styles.txnBtnText, { color: palette.primaryButton.fg }]}>{t('savings.deposit')}</Text>
          </Pressable>
          <Pressable
            onPress={() => setView({ mode: 'txn', goalId: goal.id, dir: 'withdraw' })}
            disabled={withdrawDisabled}
            style={({ pressed }) => [
              styles.txnBtn,
              {
                backgroundColor: pressed ? palette.secondaryButton.pressed : withdrawColors.bg,
              },
            ]}
          >
            <SymbolView name="arrow.up" tintColor={withdrawColors.fg} size={16} weight="semibold" />
            <Text style={[styles.txnBtnText, { color: withdrawColors.fg }]}>{t('savings.withdraw')}</Text>
          </Pressable>
        </View>

        {/* 编辑入口（从标题区移入内容区，DESIGN §9.9：非保存动作不放标题两侧） */}
        <Pressable onPress={() => setView({ mode: 'form', goal })} hitSlop={8} style={styles.editLink}>
          <Text style={{ color: palette.link, fontSize: 15 }}>{t('savings.editInfo')}</Text>
        </Pressable>

        {goal.note ? (
          <View style={[styles.noteCard, { backgroundColor: palette.card }]}>
            <Text style={{ color: palette.textSecondary, fontSize: 14 }}>{goal.note}</Text>
          </View>
        ) : null}

        {/* 存取记录 */}
        <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>{t('savings.history')}</Text>
        <View style={[styles.card, { backgroundColor: palette.card }]}>
          {(entriesQ.data ?? []).length === 0 ? (
            <Text style={{ color: palette.textHint, padding: Space[4] }}>{t('savings.historyEmpty')}</Text>
          ) : (
            (entriesQ.data ?? []).map((e, i) => {
              const dep = e.direction === 'deposit';
              return (
                <View key={e.id}>
                  {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.separator }]} /> : null}
                  <View style={styles.entryRow}>
                    <SymbolView
                      name={dep ? 'arrow.down.circle.fill' : 'arrow.up.circle.fill'}
                      tintColor={dep ? palette.expense : palette.income}
                      size={22}
                    />
                    <View style={styles.flex}>
                      <Text style={{ color: palette.textPrimary, fontSize: 15 }}>
                        {dep ? t('savings.deposit') : t('savings.withdraw')}
                      </Text>
                      <Text style={{ color: palette.textHint, fontSize: 12 }}>
                        {new Date(e.created_at).toLocaleDateString(INTL_LOCALE[locale])}
                        {e.note ? ` · ${e.note}` : ''}
                      </Text>
                    </View>
                    <Text style={{ color: dep ? palette.amountExpense : palette.amountIncome, fontWeight: '600' }}>
                      {formatAmount(e.amount, dep ? '-' : '+')}
                    </Text>
                  </View>
                </View>
              );
            })
          )}
        </View>

        {isOwner ? (
          <Pressable onPress={onDelete} style={styles.deleteRow}>
            <Text style={{ color: dangerActionColor, fontSize: 16 }}>{t('savings.deleteTitle')}</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function Detail({ label, value, palette }: { label: string; value: string; palette: ReturnType<typeof usePalette> }) {
  return (
    <View style={styles.detailItem}>
      <Text style={{ color: palette.textHint, fontSize: 12 }}>{label}</Text>
      <Text style={{ color: palette.textPrimary, fontSize: 15, fontWeight: '600' }}>{value}</Text>
    </View>
  );
}

// ── 新建 / 编辑目标 ───────────────────────────────────────────────────────────
const DEADLINE_PRESETS: { key: string; labelKey: string; months: number | null }[] = [
  { key: 'none', labelKey: 'savings.noDeadline', months: null },
  { key: '3m', labelKey: 'savings.months3', months: 3 },
  { key: '6m', labelKey: 'savings.months6', months: 6 },
  { key: '1y', labelKey: 'savings.year1', months: 12 },
];

function deadlineFromMonths(months: number | null): string | null {
  if (months == null) return null;
  const d = new Date();
  d.setMonth(d.getMonth() + months);
  return d.toISOString().slice(0, 10);
}

function GoalForm({ goal, onBack }: { goal: SavingsGoal | null; onBack: () => void }) {
  const { code, symbol } = useFamilyCurrency();
  const palette = useSheetPalette();
  useLocalePreference();
  const familyQ = useMyFamily();
  const currencyDraft = useCurrencyDraft(goal?.family_id ?? familyQ.data?.id);
  const createM = useCreateGoal();
  const updateM = useUpdateGoal();
  const isEdit = !!goal;

  const [name, setName] = useState(goal?.name ?? '');
  const [target, setTarget] = useState(goal?.target_amount ? (goal.target_amount / 100).toString() : '');
  const [note, setNote] = useState(goal?.note ?? '');
  // 编辑态保留原截止日（以 preset 'keep' 表示不改）；新建默认无期限。
  const [preset, setPreset] = useState<string>(isEdit ? 'keep' : 'none');

  const saving = createM.isPending || updateM.isPending;
  const targetCents = toCents(target);
  const canSave =
    name.trim() !== '' && targetCents > 0 && !!currencyDraft.draftCode && !currencyDraft.verifying && !saving;

  const resolveDeadline = (): string | null | undefined => {
    if (preset === 'keep') return undefined; // 不修改
    const p = DEADLINE_PRESETS.find((x) => x.key === preset);
    return deadlineFromMonths(p?.months ?? null);
  };

  const handleSave = async () => {
    if (!canSave) return;
    const trimmed = name.trim();
    try {
      const expectedCurrency = await currencyDraft.verify();
      if (!expectedCurrency) return;
      if (isEdit) {
        const deadline = resolveDeadline();
        await updateM.mutateAsync({
          id: goal.id,
          expectedCurrency,
          name: trimmed,
          target_amount: targetCents,
          note: note.trim() || null,
          ...(deadline === undefined ? {} : { deadline }),
        });
      } else {
        const fid = familyQ.data?.id;
        if (!fid) {
          Alert.alert(t('category.cannotCreate'), t('category.noFamily'), alertOk());
          return;
        }
        await createM.mutateAsync({
          family_id: fid,
          expectedCurrency,
          name: trimmed,
          target_amount: targetCents,
          deadline: deadlineFromMonths(DEADLINE_PRESETS.find((x) => x.key === preset)?.months ?? null),
          note: note.trim() || null,
        });
      }
      onBack();
    } catch (e) {
      if (await currencyDraft.handleConflict(e)) return;
      Alert.alert(t('account.saveFailed'), (e as Error).message ?? String(e), alertOk());
    }
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.flex}>
      {/* 显式保存型：返回 + ✓（DESIGN §9.9） */}
      <SheetHeader
        title={isEdit ? t('savings.edit') : t('savings.create')}
        onClose={onBack}
        onConfirm={handleSave}
        confirmDisabled={!canSave}
      />

      <ScrollView contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        <Field label={t('savings.name')} palette={palette}>
          <SwiftUITextField
            style={[styles.input, { backgroundColor: palette.field }]}
            color={palette.textPrimary}
            placeholder={t('savings.namePlaceholder')}
            value={name}
            onChangeText={setName}
            maxLength={12}
            autoFocus={!isEdit}
          />
        </Field>

        <Field label={`${t('savings.amount')} · ${code ?? '—'} (${symbol})`} palette={palette}>
          <TextInput
            style={[styles.input, { backgroundColor: palette.card, color: palette.textPrimary }]}
            placeholder="0.00"
            placeholderTextColor={palette.textHint}
            value={target}
            onChangeText={setTarget}
            keyboardType="decimal-pad"
          />
        </Field>

        <Field label={t('savings.deadlineOptional')} palette={palette}>
          <View style={styles.chips}>
            {(isEdit
              ? [{ key: 'keep', labelKey: 'savings.keep', months: null }, ...DEADLINE_PRESETS]
              : DEADLINE_PRESETS
            ).map((p) => {
              const active = preset === p.key;
              return (
                <Pressable
                  key={p.key}
                  onPress={() => setPreset(p.key)}
                  style={[styles.chip, { backgroundColor: active ? palette.accentTint : palette.card }]}
                >
                  <Text style={{ color: active ? palette.accent : palette.textPrimary, fontSize: 14 }}>
                    {t(p.labelKey)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Field>

        <Field label={t('savings.noteOptional')} palette={palette}>
          <SwiftUITextField
            style={[styles.input, { backgroundColor: palette.field }]}
            color={palette.textPrimary}
            placeholder={t('savings.notePlaceholder')}
            value={note}
            onChangeText={setNote}
            maxLength={50}
          />
        </Field>
      </ScrollView>
    </SafeAreaView>
  );
}

// ── 存入 / 取出 ──────────────────────────────────────────────────────────────
function TxnForm({
  goal,
  dir,
  onBack,
  onAchieved,
}: {
  goal: SavingsGoal;
  dir: 'deposit' | 'withdraw';
  onBack: () => void;
  onAchieved: (name: string) => void;
}) {
  const { formatAmount, code, symbol } = useFamilyCurrency();
  const currencyDraft = useCurrencyDraft(goal.family_id);
  const palette = useSheetPalette();
  useLocalePreference();
  const depositM = useSavingsDeposit();
  const withdrawM = useSavingsWithdraw();
  const isDep = dir === 'deposit';

  const [raw, setRaw] = useState('');
  const [note, setNote] = useState('');
  const cents = toCents(raw);
  const saving = depositM.isPending || withdrawM.isPending;
  const overWithdraw = !isDep && cents > goal.saved_amount;
  const canSave = cents > 0 && !!currencyDraft.draftCode && !currencyDraft.verifying && !overWithdraw && !saving;

  const handleSave = async () => {
    if (!canSave) return;
    try {
      const expectedCurrency = await currencyDraft.verify();
      if (!expectedCurrency) return;
      const wasAchieved = !!goal.achieved_at;
      if (isDep) {
        const updated = (await depositM.mutateAsync({
          goalId: goal.id,
          expectedCurrency,
          amountCents: cents,
          version: goal.version,
          note,
        })) as SavingsGoal;
        onBack();
        // 首次达成 → 中性达成提示（PRD §9.6：仅首次触发一次；DESIGN §12 去礼花）
        if (!wasAchieved && updated?.achieved_at) onAchieved(goal.name);
      } else {
        await withdrawM.mutateAsync({
          goalId: goal.id,
          amountCents: cents,
          version: goal.version,
          expectedCurrency,
          note,
        });
        onBack();
      }
    } catch (e) {
      if (await currencyDraft.handleConflict(e)) return;
      Alert.alert(
        isDep ? t('savings.depositFail') : t('savings.withdrawFail'),
        (e as Error).message ?? String(e),
        alertOk(),
      );
    }
  };

  return (
    <SafeAreaView edges={['left', 'right']} style={styles.flex}>
      {/* 显式保存型：返回 + ✓（DESIGN §9.9） */}
      <SheetHeader
        title={isDep ? t('savings.deposit') : t('savings.withdraw')}
        onBack={onBack}
        onConfirm={handleSave}
        confirmDisabled={!canSave}
      />

      <ScrollView contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        <Text style={{ color: palette.textSecondary, paddingHorizontal: Space[1] }}>
          {t('savings.savedOf', { name: goal.name, amount: formatAmount(goal.saved_amount, '') })}
        </Text>
        <Text style={{ color: palette.textSecondary, paddingHorizontal: Space[1] }}>
          {t('currency.inputHint', { code: code ?? '—', symbol })}
        </Text>
        <AmountField
          containerStyle={[styles.bigAmountBox, { backgroundColor: palette.field }]}
          style={[styles.bigAmountText, { color: isDep ? palette.amountExpense : palette.amountIncome }]}
          placeholder="0.00"
          placeholderTextColor={palette.textHint}
          value={raw}
          onChangeText={setRaw}
          keyboardType="decimal-pad"
          autoFocus
        />
        {overWithdraw ? (
          <Text style={{ color: palette.state.danger.foreground, paddingHorizontal: Space[1] }}>
            {t('savings.overWithdraw')}
          </Text>
        ) : null}
        <SwiftUITextField
          style={[styles.input, { backgroundColor: palette.field }]}
          color={palette.textPrimary}
          placeholder={isDep ? t('savings.depositNote') : t('savings.withdrawNote')}
          value={note}
          onChangeText={setNote}
          maxLength={50}
        />
        <Text style={{ color: palette.textHint, fontSize: 12, paddingHorizontal: Space[1] }}>
          {isDep ? t('savings.depositHint') : t('savings.withdrawHint')}
        </Text>
      </ScrollView>
    </SafeAreaView>
  );
}

// ── 进度条 ───────────────────────────────────────────────────────────────────
function ProgressBar({ pct, palette, big }: { pct: number; palette: ReturnType<typeof usePalette>; big?: boolean }) {
  return (
    <View style={[styles.track, { backgroundColor: palette.controlTrack, height: big ? 12 : 8 }]}>
      <View
        style={[
          styles.fill,
          { backgroundColor: pct >= 100 ? palette.state.success.foreground : palette.accent, width: `${pct}%` },
        ]}
      />
    </View>
  );
}

function Field({
  label,
  palette,
  children,
}: {
  label: string;
  palette: ReturnType<typeof usePalette>;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.field}>
      <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>{label}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Space[6],
    paddingTop: Space[5],
    paddingBottom: Space[4],
    gap: Space[3],
  },
  title: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  action: { fontSize: 16, minWidth: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[2], paddingHorizontal: Space[6] },
  content: {
    paddingTop: Space[4],
    paddingHorizontal: Space[6],
    paddingBottom: Space[12],
    gap: Space[3],
  },
  editLink: { alignSelf: 'center' },
  primary: {
    height: 48,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Space[8],
    marginTop: Space[3],
  },
  primaryText: { fontSize: 16, fontWeight: '600' },
  goalCard: { padding: Space[4], borderRadius: Radius.lg, gap: Space[2] },
  goalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  goalName: { fontSize: 17, fontWeight: '600' },
  goalMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  goalSaved: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  addGoal: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[2],
    height: 48,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  track: { width: '100%', borderRadius: Radius.full, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: Radius.full },
  detailCard: { padding: Space[5], borderRadius: Radius.lg, gap: Space[2], alignItems: 'center' },
  detailSaved: { fontSize: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  detailMetaRow: { flexDirection: 'row', justifyContent: 'space-around', alignSelf: 'stretch', marginTop: Space[3] },
  detailItem: { alignItems: 'center', gap: 2 },
  txnBtns: { flexDirection: 'row', gap: Space[3] },
  txnBtn: {
    flex: 1,
    height: 48,
    borderRadius: Radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[2],
  },
  txnBtnText: { fontSize: 16, fontWeight: '600' },
  noteCard: { padding: Space[4], borderRadius: Radius.lg },
  groupTitle: { fontSize: 13, paddingHorizontal: Space[1] },
  card: { borderRadius: Radius.lg, overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: Space[4] + 22 },
  entryRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], padding: Space[4] },
  deleteRow: { alignItems: 'center', paddingVertical: Space[4], marginTop: Space[2] },
  formContent: {
    paddingTop: SHEET_CONTENT_TOP_PADDING,
    paddingHorizontal: Space[6],
    paddingBottom: Space[12],
    gap: Space[4],
  },
  field: { gap: Space[2] },
  input: { height: 50, borderRadius: Radius.md, paddingHorizontal: Space[4], fontSize: 16 },
  bigAmountBox: { minHeight: 72, borderRadius: Radius.md, paddingHorizontal: Space[4] },
  bigAmountText: { fontSize: 36, fontWeight: '700', fontVariant: ['tabular-nums'] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Space[2] },
  chip: { paddingHorizontal: Space[3], paddingVertical: Space[2], borderRadius: Radius.full },
});
