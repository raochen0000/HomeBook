import { useFamilyCurrency } from '@/features/family/currency-context';
import { useCurrencyDraft } from '@/features/family/use-currency-draft';
import { Host, Picker, Toggle, Text as UIText } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled, labelsHidden, pickerStyle, tag, tint } from '@expo/ui/swift-ui/modifiers';
/**
 * 预算（流程 8）：查看本月总预算/已用/剩余 + 分类预算执行条；仅户主可设置/调整。
 * 「已用」口径排除储蓄类流水（与报表一致）。预警一律按总预算计算；分类超支单独高亮。
 * 单 Modal 内在「查看 / 编辑」间切换。
 */
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  findNodeHandle,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type ScrollViewInstance,
  type TextInputInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  useBudget,
  useBudgetProgress,
  useCategories,
  useCategoryLayout,
  useHiddenCategoryIds,
  useMyFamily,
  useMyProfile,
  useSaveBudget,
  type Category,
} from '@/api';
import { AmountField } from '@/components/amount-field';
import { PageSheet } from '@/components/page-sheet';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import {
  budgetProgressColor,
  FixedColors,
  Radius,
  Space,
  useCategoryColors,
  usePalette,
  useSheetPalette,
} from '@/constants/design';
import { CacheInlineNotice, hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { alertOk, displayCategoryName, t, useLocalePreference } from '@/i18n';
import {
  budgetLevel,
  daysToMonthEnd,
  effectiveBudget,
  onceFallbackAmount,
  periodMonthLabel,
  resumeBudgetAmount,
  shiftPeriod,
} from '@/lib/budget';
import { categoryColorKey, categorySwatchColor } from '@/lib/category-style';
import { currentPeriodInTimeZone } from '@/lib/format';
import { isNetworkAvailable } from '@/lib/query-network';

const toCents = (raw: string) => Math.round(Number(raw || '0') * 100);

/** 金额输入：仅保留数字与至多一个小数点，小数最多两位。 */
function sanitizeAmountInput(raw: string): string {
  const cleaned = raw.replace(/[^\d.]/g, '');
  const dot = cleaned.indexOf('.');
  if (dot < 0) return cleaned;
  const intPart = cleaned.slice(0, dot);
  const fracPart = cleaned
    .slice(dot + 1)
    .replace(/\./g, '')
    .slice(0, 2);
  return `${intPart}.${fracPart}`;
}

export function BudgetScreen() {
  const palette = useSheetPalette();
  useLocalePreference();
  const profileQ = useMyProfile();
  const familyQ = useMyFamily();
  const period = currentPeriodInTimeZone(familyQ.data?.timezone);
  const budgetQ = useBudget(period);
  const progressQ = useBudgetProgress(period);
  const [editing, setEditing] = useState(false);

  const isOwner = familyQ.data?.owner_user_id === profileQ.data?.id;
  const used = progressQ.data ?? { usedAmount: 0, byCategory: new Map<string, number>() };

  const budget = budgetQ.data?.budget ?? null;
  const cats = budgetQ.data?.categories ?? [];
  const missing = budgetQ.data === undefined || (!!budget && progressQ.data === undefined);
  const failed =
    familyQ.isError || profileQ.isError || budgetQ.isError || (!!budget && progressQ.isError) || !isNetworkAvailable();

  const notice = (
    <CacheInlineNotice
      failed={hasSettledRefreshFailure([budgetQ, progressQ, familyQ, profileQ])}
      updatedAt={budgetQ.dataUpdatedAt}
    />
  );

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.flex}>
        {missing ? (
          <View style={styles.center}>
            {failed ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void familyQ.refetch();
                  void profileQ.refetch();
                  void budgetQ.refetch();
                  void progressQ.refetch();
                }}
              >
                <Text style={{ color: palette.textSecondary }}>
                  {t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')} · {t('common.retry')}
                </Text>
              </Pressable>
            ) : (
              <ActivityIndicator />
            )}
          </View>
        ) : !budget ? (
          <View style={styles.center}>
            {notice}
            <SymbolView name="chart.pie" tintColor={palette.iconMuted} size={48} />
            <Text style={{ color: palette.textSecondary }}>{t('budget.empty')}</Text>
            {isOwner ? (
              <Pressable
                onPress={() => setEditing(true)}
                style={({ pressed }) => [
                  styles.primary,
                  { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
                ]}
              >
                <Text style={[styles.primaryText, { color: palette.primaryButton.fg }]}>{t('budget.title')}</Text>
              </Pressable>
            ) : (
              <Text style={{ color: palette.textHint, fontSize: 13 }}>{t('budget.askOwner')}</Text>
            )}
          </View>
        ) : (
          <BudgetView
            notice={notice}
            palette={palette}
            total={budget.total_amount}
            usedTotal={used.usedAmount}
            usedByCat={used.byCategory}
            categories={cats}
            isOwner={isOwner}
            repeats={budget.continues || budget.period < period}
            monthLabel={periodMonthLabel(period)}
            resumeMonthLabel={periodMonthLabel(shiftPeriod(period, 1))}
            resumeAmount={resumeBudgetAmount(budgetQ.data?.rows ?? [], period)}
            onEdit={() => setEditing(true)}
          />
        )}
      </SafeAreaView>
      <PageSheet visible={editing} onClose={() => setEditing(false)} allowSwipeDismissal>
        <Editor period={period} active={editing} onBack={() => setEditing(false)} />
      </PageSheet>
    </View>
  );
}

function BudgetView({
  notice,
  palette,
  total,
  usedTotal,
  usedByCat,
  categories,
  isOwner,
  repeats,
  monthLabel,
  resumeMonthLabel,
  resumeAmount,
  onEdit,
}: {
  notice: ReactNode;
  palette: ReturnType<typeof usePalette>;
  total: number;
  usedTotal: number;
  usedByCat: Map<string, number>;
  categories: { category_id: string; amount: number }[];
  isOwner: boolean;
  repeats: boolean;
  monthLabel: string;
  resumeMonthLabel: string;
  resumeAmount: number | null;
  onEdit: () => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const ruleMode = repeats ? t('budget.repeats') : t('budget.once', { month: monthLabel });
  const ruleDetail = repeats
    ? t('budget.remainder')
    : resumeAmount == null
      ? t('budget.returnsNone')
      : t('budget.returns', { month: resumeMonthLabel, amount: formatAmount(resumeAmount, '') });
  const catColors = useCategoryColors();
  useLocalePreference();
  const catsQ = useCategories('expense');
  const catById = useMemo(() => new Map((catsQ.data ?? []).map((c) => [c.id, c])), [catsQ.data]);
  const activeBudgetCategories = categories.filter((item) => catById.has(item.category_id));

  const pct = total > 0 ? Math.round((usedTotal / total) * 100) : 0;
  const level = budgetLevel(pct);
  const remaining = total - usedTotal;
  const daysLeft = daysToMonthEnd();

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
      {notice}
      {/* 总预算卡 */}
      <View style={[styles.totalCard, { backgroundColor: palette.card }]}>
        <Text style={{ color: palette.textSecondary }}>{t('budget.usedOfTotal')}</Text>
        <Text style={[styles.totalAmount, { color: palette.textPrimary }]}>
          {formatAmount(usedTotal, '')}
          <Text style={{ color: palette.textHint, fontSize: 18 }}> / {formatAmount(total, '')}</Text>
        </Text>
        <View style={[styles.track, { backgroundColor: palette.controlTrack }]}>
          <View
            style={[
              styles.fill,
              { backgroundColor: budgetProgressColor(palette, level), width: `${Math.min(100, pct)}%` },
            ]}
          />
        </View>
        <View style={styles.totalMeta}>
          <Text style={{ color: budgetProgressColor(palette, level), fontWeight: '600' }}>
            {level === 'danger'
              ? t('common.overBy', { amount: formatAmount(-remaining, '') })
              : t('common.leftover', { amount: formatAmount(remaining, '') })}
          </Text>
          <Text style={{ color: palette.textSecondary, fontSize: 13 }}>
            {t('budget.pctDays', { pct, days: daysLeft })}
          </Text>
        </View>
      </View>

      <View
        accessibilityLabel={t('budget.ruleA11y', { mode: ruleMode, detail: ruleDetail })}
        style={[styles.rule, { backgroundColor: palette.card }]}
      >
        <View style={styles.flex}>
          <Text style={{ color: palette.textPrimary, fontSize: 15 }}>{t('budget.rule')}</Text>
          <Text style={{ color: palette.textSecondary, fontSize: 13 }}>{ruleDetail}</Text>
        </View>
        <Text style={{ color: palette.textSecondary, fontSize: 15, flexShrink: 0 }}>{ruleMode}</Text>
      </View>

      {/* 分类预算执行 */}
      {activeBudgetCategories.length > 0 ? (
        <View style={styles.group}>
          <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>{t('budget.byCategory')}</Text>
          <View style={[styles.card, { backgroundColor: palette.card }]}>
            {activeBudgetCategories.map((bc, i) => {
              const cat = catById.get(bc.category_id);
              if (!cat) return null;
              const u = usedByCat.get(bc.category_id) ?? 0;
              const cpct = bc.amount > 0 ? Math.round((u / bc.amount) * 100) : 0;
              const clevel = budgetLevel(cpct);
              const displayName = cat ? displayCategoryName(cat.name, cat.is_system) : t('category.retired');
              return (
                <View key={bc.category_id}>
                  {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.separator }]} /> : null}
                  <View style={styles.catRow}>
                    <View
                      style={[
                        styles.catDot,
                        {
                          backgroundColor: categorySwatchColor(
                            catColors,
                            categoryColorKey(cat?.name ?? '', 'expense', cat?.color_key),
                          ),
                        },
                      ]}
                    >
                      <SymbolView
                        name={(cat?.icon ?? 'circle.fill') as SymbolViewProps['name']}
                        tintColor={FixedColors.onCategory}
                        size={14}
                      />
                    </View>
                    <View style={styles.flex}>
                      <View style={styles.catRowTop}>
                        <Text style={{ color: palette.textPrimary, fontSize: 15, fontWeight: '500' }}>
                          {displayName}
                        </Text>
                        <Text
                          style={{
                            color: clevel === 'danger' ? palette.state.danger.foreground : palette.textSecondary,
                            fontSize: 13,
                          }}
                        >
                          {formatAmount(u, '')} / {formatAmount(bc.amount, '')}
                        </Text>
                      </View>
                      <View style={[styles.trackSm, { backgroundColor: palette.controlTrack }]}>
                        <View
                          style={[
                            styles.fill,
                            { backgroundColor: budgetProgressColor(palette, clevel), width: `${Math.min(100, cpct)}%` },
                          ]}
                        />
                      </View>
                    </View>
                  </View>
                </View>
              );
            })}
          </View>
        </View>
      ) : null}

      {isOwner ? (
        <Pressable
          onPress={onEdit}
          style={({ pressed }) => [
            styles.secondary,
            { borderColor: palette.separator, backgroundColor: pressed ? palette.outlineButtonPressed : 'transparent' },
          ]}
          accessibilityRole="button"
        >
          <SymbolView name="square.and.pencil" tintColor={palette.accent} size={18} />
          <Text style={{ color: palette.link, fontSize: 16 }}>{t('budget.adjust')}</Text>
        </Pressable>
      ) : (
        <Text style={{ color: palette.textHint, fontSize: 13, textAlign: 'center', paddingTop: Space[2] }}>
          {t('budget.ownerSets')}
        </Text>
      )}
    </ScrollView>
  );
}

// ── 设置 / 调整预算（户主）──────────────────────────────────────────────────
function isBudgetConflict(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const record = error as { code?: string; message?: string };
  return record.code === '40001' && (record.message ?? '').includes('预算已更新');
}

function Editor({ period, active, onBack }: { period: string; active: boolean; onBack: () => void }) {
  const { code, symbol, formatAmount } = useFamilyCurrency();
  const palette = useSheetPalette();
  useLocalePreference();
  const catColors = useCategoryColors();
  const familyQ = useMyFamily();
  const currencyDraft = useCurrencyDraft(familyQ.data?.id);
  const budgetQ = useBudget(period);
  const catsQ = useCategories('expense');
  const layoutQ = useCategoryLayout();
  const hiddenQ = useHiddenCategoryIds();
  const saveM = useSaveBudget();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const totalInputRef = useRef<TextInputInstance>(null);
  const categoryInputRefs = useRef<Record<string, TextInputInstance | null>>({});

  // 选择器剔除本家庭隐藏的系统分类；但保留「已设过预算」的分类，避免编辑时丢失既有分配。
  const expenseCats = useMemo<Category[]>(() => {
    const hidden = hiddenQ.data ?? new Set<string>();
    const budgeted = new Set((budgetQ.data?.categories ?? []).map((c) => c.category_id));
    const childIds = new Set(
      (layoutQ.data ?? []).filter((item) => item.parent_category_id).map((item) => item.category_id),
    );
    return (catsQ.data ?? []).filter(
      (c) => !childIds.has(c.id) && !c.name.startsWith('储蓄·') && (!hidden.has(c.id) || budgeted.has(c.id)),
    );
  }, [catsQ.data, hiddenQ.data, budgetQ.data, layoutQ.data]);

  const [total, setTotal] = useState('');
  const [alertEnabled, setAlertEnabled] = useState(true);
  const [once, setOnce] = useState(false);
  const [catAmounts, setCatAmounts] = useState<Record<string, string>>({});
  const [conflictAmount, setConflictAmount] = useState<number | null>(null);
  const wasActive = useRef(false);
  const baselineRef = useRef(budgetQ.data?.rows ?? []);
  const fallbackAmount = onceFallbackAmount(budgetQ.data?.rows ?? [], period);
  const amountLabel = once
    ? fallbackAmount == null
      ? t('budget.hintOnceNone')
      : t('budget.hintOnce', { amount: formatAmount(fallbackAmount, '') })
    : t('budget.hintForward');

  useEffect(() => {
    if (!active) {
      wasActive.current = false;
      return;
    }
    if (wasActive.current || !budgetQ.isSuccess) return;
    wasActive.current = true;
    const current = budgetQ.data?.budget ?? null;
    baselineRef.current = budgetQ.data?.rows ?? [];
    setTotal(current?.total_amount ? (current.total_amount / 100).toString() : '');
    setAlertEnabled(current?.alert_enabled ?? true);
    setOnce(!!current && current.period === period && !current.continues);
    setConflictAmount(null);
    const init: Record<string, string> = {};
    for (const category of budgetQ.data?.categories ?? []) {
      init[category.category_id] = (category.amount / 100).toString();
    }
    setCatAmounts(init);
  }, [active, budgetQ.data, budgetQ.isSuccess, period]);

  const totalCents = toCents(total);
  const validCategoryIds = new Set(expenseCats.map((category) => category.id));
  const validAmounts = Object.entries(catAmounts).filter(([categoryId]) => validCategoryIds.has(categoryId));
  const catSum = validAmounts.reduce((s, [, value]) => s + toCents(value), 0);
  const overAllocated = totalCents > 0 && catSum > totalCents;
  const canSave =
    totalCents > 0 &&
    !!currencyDraft.draftCode &&
    !currencyDraft.verifying &&
    !saveM.isPending &&
    layoutQ.isSuccess &&
    catsQ.isSuccess &&
    hiddenQ.isSuccess &&
    budgetQ.isSuccess;

  /**
   * 分类数量与行高都会随隐藏分类、长名称和动态字号变化，不能用索引估算滚动位置。
   * 使用 ScrollView 的原生定位能力，把实际获得焦点的金额框滚到键盘上方。
   */
  const revealFocusedAmount = (input: TextInputInstance | null) => {
    const nodeHandle = findNodeHandle(input);
    if (nodeHandle == null) return;
    requestAnimationFrame(() => {
      scrollRef.current?.getScrollResponder().scrollResponderScrollNativeHandleToKeyboard(nodeHandle, Space[3], true);
    });
  };

  const handleSave = async () => {
    if (!canSave) return;
    const fid = familyQ.data?.id;
    if (!fid) {
      Alert.alert(t('budget.cannotSave'), t('category.noFamily'), alertOk());
      return;
    }
    const doSave = async () => {
      try {
        const expectedCurrency = await currencyDraft.verify();
        if (!expectedCurrency) return;
        const expected = effectiveBudget(baselineRef.current, period);
        await saveM.mutateAsync({
          familyId: fid,
          expectedCurrency,
          period,
          totalAmount: totalCents,
          alertEnabled,
          continues: !once,
          expectedPeriod: expected?.period ?? null,
          expectedRevision: expected?.revision ?? 0,
          categories: validAmounts.map(([category_id, v]) => ({ category_id, amount: toCents(v) })),
        });
        onBack();
      } catch (e) {
        if (await currencyDraft.handleConflict(e)) return;
        if (isBudgetConflict(e)) {
          const refreshed = await budgetQ.refetch();
          const rows = refreshed.data && 'rows' in refreshed.data ? refreshed.data.rows : [];
          baselineRef.current = rows;
          const latest = effectiveBudget(rows, period);
          setConflictAmount(latest?.total_amount ?? null);
          Alert.alert(
            t('budget.conflictTitle'),
            latest
              ? t('budget.conflictLatest', { amount: formatAmount(latest.total_amount, '') })
              : t('budget.conflict'),
            alertOk(),
          );
          return;
        }
        Alert.alert(t('account.saveFailed'), (e as Error).message ?? String(e), alertOk());
      }
    };
    if (overAllocated) {
      Alert.alert(t('budget.overTotal'), t('budget.overTotalBody'), [
        { text: t('budget.revise'), style: 'cancel' },
        { text: t('budget.saveAnyway'), onPress: doSave },
      ]);
    } else {
      await doSave();
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.flex}>
        {/* 显式保存型：返回 + ✓（DESIGN §9.9） */}
        <SheetHeader title={t('budget.title')} onClose={onBack} onConfirm={handleSave} confirmDisabled={!canSave} />

        <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            contentContainerStyle={[styles.content, { paddingTop: SHEET_CONTENT_TOP_PADDING }]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          >
            {layoutQ.isError || catsQ.isError || hiddenQ.isError || budgetQ.isError ? (
              <Pressable
                onPress={() => {
                  void layoutQ.refetch();
                  void catsQ.refetch();
                  void hiddenQ.refetch();
                  void budgetQ.refetch();
                }}
              >
                <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
              </Pressable>
            ) : null}
            <Text style={{ color: palette.textSecondary }}>
              {t('currency.inputHint', { code: code ?? '—', symbol })}
            </Text>
            <AmountField
              containerStyle={[styles.bigAmountBox, { backgroundColor: palette.card }]}
              style={[styles.bigAmountText, { color: palette.textPrimary }]}
              placeholder="0.00"
              placeholderTextColor={palette.textHint}
              value={total}
              onChangeText={(v) => setTotal(sanitizeAmountInput(v))}
              ref={totalInputRef}
              onFocus={() => revealFocusedAmount(totalInputRef.current)}
              keyboardType="decimal-pad"
              autoFocus
            />
            <Text style={{ color: palette.textSecondary }}>{amountLabel}</Text>
            {conflictAmount != null ? (
              <Text accessibilityLiveRegion="polite" style={{ color: palette.state.danger.foreground }}>
                {t('budget.conflictLatest', { amount: formatAmount(conflictAmount, '') })}
              </Text>
            ) : null}
            <Host style={styles.segment}>
              <Picker
                modifiers={[pickerStyle('segmented'), disabled(saveM.isPending)]}
                selection={once ? 'once' : 'forward'}
                onSelectionChange={(selected) => {
                  if (selected === 'once' || selected === 'forward') setOnce(selected === 'once');
                }}
              >
                <UIText modifiers={[tag('once')]}>{t('budget.scopeOnce')}</UIText>
                <UIText modifiers={[tag('forward')]}>{t('budget.scopeForward')}</UIText>
              </Picker>
            </Host>

            <View style={[styles.switchRow, { backgroundColor: palette.card }]}>
              <Text style={{ color: palette.textPrimary, fontSize: 15 }}>{t('budget.alert80')}</Text>
              <Host matchContents>
                <Toggle
                  label={t('budget.alert80')}
                  isOn={alertEnabled}
                  onIsOnChange={setAlertEnabled}
                  modifiers={[labelsHidden(), accessibilityLabel(t('budget.alert80')), tint(palette.accent)]}
                />
              </Host>
            </View>

            <View style={styles.groupTitleRow}>
              <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>
                {t('budget.byCategoryOptional')}
              </Text>
              {overAllocated ? (
                <Text style={{ color: palette.state.warning.foreground, fontSize: 12 }}>{t('budget.overShort')}</Text>
              ) : null}
            </View>
            <View style={[styles.card, { backgroundColor: palette.card }]}>
              {expenseCats.map((c, i) => (
                <View key={c.id}>
                  {i > 0 ? <View style={[styles.divider, { backgroundColor: palette.separator }]} /> : null}
                  <View style={styles.catEditRow}>
                    <View
                      style={[
                        styles.catDot,
                        {
                          backgroundColor: categorySwatchColor(
                            catColors,
                            categoryColorKey(c.name, 'expense', c.color_key),
                          ),
                        },
                      ]}
                    >
                      <SymbolView
                        name={(c.icon ?? 'circle.fill') as SymbolViewProps['name']}
                        tintColor={FixedColors.onCategory}
                        size={14}
                      />
                    </View>
                    <Text style={{ color: palette.textPrimary, fontSize: 15, flex: 1 }}>
                      {displayCategoryName(c.name, c.is_system)}
                    </Text>
                    <TextInput
                      style={[styles.catInput, { color: palette.textPrimary, backgroundColor: palette.base }]}
                      placeholder={t('budget.unlimited')}
                      placeholderTextColor={palette.textHint}
                      value={catAmounts[c.id] ?? ''}
                      onChangeText={(v) => setCatAmounts((prev) => ({ ...prev, [c.id]: sanitizeAmountInput(v) }))}
                      ref={(input) => {
                        categoryInputRefs.current[c.id] = input;
                      }}
                      onFocus={() => revealFocusedAmount(categoryInputRefs.current[c.id])}
                      keyboardType="decimal-pad"
                    />
                  </View>
                </View>
              ))}
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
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
  },
  title: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  action: { fontSize: 16, minWidth: 36 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Space[3], paddingHorizontal: Space[6] },
  primary: {
    height: 48,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: Space[8],
  },
  primaryText: { fontSize: 16, fontWeight: '600' },
  secondary: {
    height: 48,
    borderRadius: Radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Space[2],
    borderWidth: StyleSheet.hairlineWidth,
  },
  content: {
    paddingTop: Space[4],
    paddingHorizontal: Space[6],
    paddingBottom: Space[12],
    gap: Space[3],
  },
  totalCard: { padding: Space[5], borderRadius: Radius.lg, gap: Space[2] },
  totalAmount: { fontSize: 30, fontWeight: '700', fontVariant: ['tabular-nums'] },
  totalMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: Space[1] },
  track: { width: '100%', height: 10, borderRadius: Radius.full, overflow: 'hidden' },
  trackSm: { width: '100%', height: 6, borderRadius: Radius.full, overflow: 'hidden', marginTop: Space[1] },
  fill: { height: '100%', borderRadius: Radius.full },
  group: { gap: Space[2] },
  groupTitle: { fontSize: 13, paddingHorizontal: Space[1] },
  groupTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: Space[1],
  },
  card: { borderRadius: Radius.lg, overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: Space[4] + 28 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], padding: Space[4] },
  catRowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  catDot: { width: 28, height: 28, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  bigAmountBox: { minHeight: 64, borderRadius: Radius.md, paddingHorizontal: Space[4] },
  bigAmountText: { fontSize: 32, fontWeight: '700', fontVariant: ['tabular-nums'] },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Space[4],
    paddingVertical: Space[3],
    borderRadius: Radius.md,
  },
  catEditRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    paddingHorizontal: Space[4],
    paddingVertical: Space[3],
  },
  catInput: {
    width: 96,
    height: 36,
    borderRadius: Radius.sm,
    paddingHorizontal: Space[3],
    fontSize: 15,
    textAlign: 'right',
  },
  rule: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space[3],
    paddingHorizontal: Space[4],
    paddingVertical: Space[3],
    borderRadius: Radius.lg,
  },
  segment: { height: 36 },
});
