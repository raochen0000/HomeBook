import { randomUUID } from 'expo-crypto';
import { PersonalEntryConflict, personalCategories, type PersonalEntryInput } from '@/features/personal-ledger/model';
import type { AccountingPrefs } from '@/api/accounting-prefs';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { useCurrencyDraft } from '@/features/family/use-currency-draft';
/**
 * 记账面板（流程 2 + 流程 10 编辑/删除）。
 *
 * DESIGN §5.3：记账面板 = 原生 Sheet 壳 + 自定义大号金额键盘（L-Custom）。
 * 这里用 RN `Modal`（iOS `pageSheet`，自带下滑关）承载原生 Sheet 观感，顶部用居中抓手提示「拖拽」，
 * 内部金额键盘按设计走自定义 RN 层（@expo/ui 无此交互），避免 RNHostView 桥接的脆弱性。
 *
 * 布局：固定区（抓手 / 标题 / 支出收入分段 / 大号金额）+ 弹性详情区（分类区可滚动；备注·时间·记账人固定）
 * + 底部 dock（数字键盘 / 保存）。分类始终以完整网格展示，并在详情卡内独立滚动。
 */
import {
  Button as UIButton,
  DatePicker,
  Host,
  HStack,
  Picker,
  Popover,
  Text as UIText,
  VStack,
  ScrollView as UIScrollView,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  datePickerStyle,
  environment,
  frame,
  labelsHidden,
  padding,
  pickerStyle,
  shapes,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { onlineManager } from '@tanstack/react-query';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { scheduleOnRN } from 'react-native-worklets';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import Svg, { Circle, Line, Rect } from 'react-native-svg';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SwiftUIPrimaryButton } from '@/components/swift-ui-primary-button';
import { SwiftUITextField } from '@/components/swift-ui-text-field';

import {
  useAccountingPrefs,
  useAllCategories,
  useCategoryLayout,
  useCreateTransaction,
  useHasTransactions,
  useHiddenCategoryIds,
  useMemberships,
  useMyFamily,
  useMyProfile,
  useUpdateTransaction,
  type Category,
  type Transaction,
} from '@/api';
import { PageSheet } from '@/components/page-sheet';
import { CategoryLoadError } from '@/components/category-load-error';
import { useCategoryLoadTimeout } from '@/components/use-category-load-timeout';
import { CacheInlineNotice, hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { playToastHaptic, toast, ToastNotice, type ToastItem } from '@/components/toast';
import { FixedColors, Radius, Space, useCategoryColors, useSheetPalette } from '@/constants/design';
import { alertOk, displayCategoryName, INTL_LOCALE, NATIVE_LOCALE, t, useLocalePreference } from '@/i18n';
import { toI18nLanguage } from '@/i18n/locale';
import {
  buildCategoryHierarchy,
  categoryPath,
  displayedCategoryColorKey,
  selectableRecordCategories,
} from '@/lib/category-hierarchy';
import { categorySwatchColor, categorySymbol } from '@/lib/category-style';
import { isNetworkAvailable } from '@/lib/query-network';

import {
  loadCategoryUsage,
  recentCategoryUsage,
  recordCategoryUsage,
  sortCategoriesByUsage,
  type CategoryUsageEvent,
} from './category-usage';
import { displayParts, KEY_ROWS, rawToCents } from './amount-entry';
import { MemberPopover } from './member-popover';
import { calculatorDisplay, pressCalculator } from './amount-calculator';
import { isLikelyNetworkError, isSaveAttemptTimeout, SAVE_NETWORK_TIMEOUT_MS, withDeadline } from './save-attempt';

type TxnType = 'expense' | 'income';

export type RecordSheetProps = {
  visible: boolean;
  destinationLabel?: string;
  personal?: {
    save: (input: PersonalEntryInput, id: string) => Promise<void>;
    writable: boolean;
    offline: boolean;
    preferences: AccountingPrefs;
  };
  onClose: () => void;
  /** 当前家庭 id（记一笔必须，创建即绑定，不可变）。 */
  familyId: string;
  /** 当前登录用户 id（记账人默认值）。 */
  recorderId: string;
  /** null = 新建；非 null = 编辑该流水。 */
  editing: Transaction | null;
  /**
   * 保存成功回调。firstRecord=true 表示这是家庭第一笔（父层在面板关闭后弹庆祝）。
   * updated=true 表示编辑；「更新成功」由本面板在关闭动画结束后发出，父层不要再提示「已记一笔」。
   */
  onSaved?: (info: { firstRecord: boolean; updated?: boolean }) => void;
  /** 面板关闭动画结束（iOS）；父层用它在面板消失后再弹首次记账庆祝。 */
  onDismiss?: () => void;
};

// 固定时间触发区域，使时间文字变化时 Popover 锚点保持不变。
const TIME_TRIGGER_WIDTH = 96;

/** 外壳：原生 pageSheet。内部表单只在打开时挂载，靠 useState 初值按 editing 还原（避免 setState-in-effect）。 */
export function RecordSheet({
  visible,
  onClose,
  onDismiss,
  familyId,
  recorderId,
  editing,
  onSaved,
  personal,
  destinationLabel,
}: RecordSheetProps) {
  const updateToastPending = useRef(false);

  return (
    <PageSheet
      visible={visible}
      allowSwipeDismissal
      onClose={onClose}
      onDismiss={() => {
        const showUpdated = updateToastPending.current;
        updateToastPending.current = false;
        onDismiss?.();
        // 面板已离开屏幕后再提示，避免被 pageSheet 挡住。
        if (showUpdated) toast.success(t('record.updated'));
      }}
    >
      <RecordForm
        personal={personal}
        destinationLabel={destinationLabel}
        familyId={familyId}
        recorderId={recorderId}
        editing={editing}
        onClose={onClose}
        onSaved={onSaved}
        onUpdated={() => {
          updateToastPending.current = true;
        }}
      />
    </PageSheet>
  );
}

function RecordForm({
  familyId,
  recorderId,
  editing,
  personal,
  destinationLabel,
  onClose,
  onSaved,
  onUpdated,
}: Omit<RecordSheetProps, 'visible' | 'onDismiss'> & { onUpdated: () => void }) {
  const { symbol } = useFamilyCurrency();
  const currencyDraft = useCurrencyDraft(familyId);
  const palette = useSheetPalette();
  const { locale } = useLocalePreference();
  const { fontScale } = useWindowDimensions();
  const catColors = useCategoryColors();

  const categoriesQ = useAllCategories(!personal);
  const layoutQ = useCategoryLayout(!personal);
  const hiddenQ = useHiddenCategoryIds(!personal);
  const membersQ = useMemberships(!personal);
  const familyQ = useMyFamily(!personal);
  const profileQ = useMyProfile(!personal);
  const createM = useCreateTransaction();
  const updateM = useUpdateTransaction();
  const hasTransactionsQ = useHasTransactions(familyId);
  // 只用本次等待控制按钮。请求超过 8 秒后 mutation 可能仍在飞，按钮要先恢复。
  const [awaitingSave, setAwaitingSave] = useState(false);
  const saveInFlight = useRef(false);
  const [continueToast, setContinueToast] = useState<ToastItem | null>(null);
  const continueToastSeq = useRef(0);
  const mountedRef = useRef(true);
  const saving = awaitingSave;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 记账偏好（记账设置 §18.3.1）：默认记账类型 + 记一笔后行为。
  const familyPrefs = useAccountingPrefs(!personal).data;
  const prefs = personal?.preferences ?? familyPrefs;
  const personalDraftId = useRef<string | null>(null);
  const afterBehavior = prefs?.after_record_behavior ?? 'close';

  // 初值按 editing 还原（表单随每次打开重新挂载，初值即生效）；新建时用「默认记账类型」偏好。
  const [type, setType] = useState<TxnType>(
    editing ? (editing.type === 'income' ? 'income' : 'expense') : (prefs?.default_txn_type ?? 'expense'),
  );
  const [raw, setRaw] = useState(editing?.amount ? (editing.amount / 100).toString() : '');
  const [calculatorMode, setCalculatorMode] = useState(false);
  const expression = calculatorMode ? raw : '';
  const [flipping, setFlipping] = useState(false);
  const flip = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const transition = useRef(0);
  const expressionScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [attemptedExit, setAttemptedExit] = useState(false);
  const finishFlip = (version: number) => {
    if (mountedRef.current && transition.current === version) setFlipping(false);
  };
  // 隐藏背面时使用透明度并限制旋转角度，避免 iOS 3D 背面裁剪影响键盘外的内容。
  const normalFace = useAnimatedStyle(() => ({
    opacity: flip.value < 0.5 ? 1 : 0,
    transform: [{ perspective: 1000 }, { rotateY: `${Math.min(flip.value * 180, 90)}deg` }],
  }));
  const calculatorFace = useAnimatedStyle(() => ({
    opacity: flip.value >= 0.5 ? 1 : 0,
    transform: [{ perspective: 1000 }, { rotateY: `${Math.max(flip.value * 180 - 180, -90)}deg` }],
  }));
  const [categoryId, setCategoryId] = useState<string | null>(editing?.category_id ?? null);
  const [recent, setRecent] = useState<{ expense: string | null; income: string | null }>({
    expense: null,
    income: null,
  });
  const [recentLoaded, setRecentLoaded] = useState(false);
  const [note, setNote] = useState(editing?.note ?? '');
  const [occurredAt, setOccurredAt] = useState<Date>(editing?.occurred_at ? new Date(editing.occurred_at) : new Date());
  const [recorderUserId, setRecorderUserId] = useState(editing?.recorder_user_id ?? recorderId);
  const [memberOpen, setMemberOpen] = useState(false);
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const [usage, setUsage] = useState<CategoryUsageEvent[]>([]);
  const [usageLoaded, setUsageLoaded] = useState(false);
  // 分类区可用宽度（实测），用于网格每行 5 个、同一像素宽。
  const [catAreaW, setCatAreaW] = useState(0);

  // 同家庭成员；仅户主可查看并切换「记账人」，普通成员默认记到自己名下。
  const members = personal ? [] : (membersQ.data ?? []);
  const showRecorder = members.length > 1 && members.some((m) => m.userId === recorderId && m.role === 'owner');

  // 可手动选择的分类：当前类型 + 排除储蓄类系统分类（储蓄走专门入口，PRD 口径）+ 排除本家庭隐藏的系统分类。
  // 仅显示当前 Tab 类型——支出 Tab 不混入收入分类，反之亦然。
  // 编辑时保留原分类；已有二级分类的一级不作为可选项。
  const categoryRows = personal ? personalCategories : categoriesQ.data;
  const categoryLayout = personal ? undefined : layoutQ.data;
  const hierarchy = useMemo(
    () => buildCategoryHierarchy(categoryRows ?? [], categoryLayout ?? []),
    [categoryRows, categoryLayout],
  );
  const hiddenCategories = personal ? undefined : hiddenQ.data;
  const categories = useMemo<Category[]>(
    () =>
      sortCategoriesByUsage(
        selectableRecordCategories(hierarchy, type, hiddenCategories ?? new Set<string>(), editing?.category_id),
        usage,
        type,
      ),
    [hierarchy, hiddenCategories, type, editing?.category_id, usage],
  );

  useEffect(() => {
    let active = true;
    void loadCategoryUsage(familyId, recorderId)
      .then((events) => {
        if (active) setUsage(events);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setUsageLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [familyId, recorderId]);

  useEffect(() => {
    let active = true;
    const prefix = `homebook:last-category:${familyId}:${recorderId}`;
    void AsyncStorage.multiGet([`${prefix}:expense`, `${prefix}:income`])
      .then((rows) => {
        if (active) setRecent({ expense: rows[0]?.[1] ?? null, income: rows[1]?.[1] ?? null });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setRecentLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [familyId, recorderId]);

  // 旧流水若未重新选择分类，编辑时保留其原一级分类，避免自动改写历史。
  const keepingOriginalGroup =
    !!editing &&
    categoryId === editing.category_id &&
    type === editing.type &&
    !categories.some((category) => category.id === editing.category_id);

  // 用户选择优先；否则使用本人最近分类，首次或失效时回退到对应的「其他」。
  const effectiveCategoryId = useMemo(() => {
    if (keepingOriginalGroup) return categoryId;
    if (categoryId) return categories.some((c) => c.id === categoryId) ? categoryId : null;
    if (recent[type] && categories.some((c) => c.id === recent[type])) return recent[type];
    return categories[0]?.id ?? null;
  }, [categoryId, categories, keepingOriginalGroup, recent, type]);

  // 常规宽度每行 5 个；窄屏减少列数，避免选中外环互相重叠。
  const catColumns =
    catAreaW > 0 ? Math.max(1, Math.min(5, Math.floor(catAreaW / (60 * Math.max(1, Math.min(fontScale, 2)))))) : 5;
  const catItemW = catAreaW > 0 ? catAreaW / catColumns : 64;
  const toolbarHeight = Math.max(48, Math.ceil(28 * fontScale));

  const calculation = calculatorDisplay(expression, attemptedExit);
  const cents = calculatorMode ? (calculation.cents ?? 0) : rawToCents(raw);
  const categoriesReady =
    !!personal || (categoriesQ.data !== undefined && layoutQ.data !== undefined && hiddenQ.data !== undefined);
  const categoriesTimedOut = useCategoryLoadTimeout(
    categoriesReady,
    categoriesQ.isError || layoutQ.isError || hiddenQ.isError,
  );
  const canSave =
    cents > 0 &&
    !!effectiveCategoryId &&
    (personal ? personal.writable : !!familyId) &&
    !!currencyDraft.draftCode &&
    !saving &&
    categoriesReady &&
    (!!personal || !!editing || recentLoaded);
  const amountColor = type === 'expense' ? palette.amountExpense : palette.amountIncome;
  const sign = type === 'expense' ? '-' : '+';
  const shownAmount = calculatorMode ? calculation.raw : raw;
  const parts = displayParts(shownAmount ?? '');
  const toggleCalculator = () => {
    if (calculatorMode && !calculation.complete) {
      setAttemptedExit(true);
      return;
    }
    setAttemptedExit(false);
    if (calculatorMode) setRaw(calculation.raw ?? '');

    const next = !calculatorMode;
    setCalculatorMode(next);
    const version = ++transition.current;
    if (reducedMotion !== false) {
      flip.value = next ? 1 : 0;
      setFlipping(false);
      return;
    }
    setFlipping(true);
    flip.value = withTiming(
      next ? 1 : 0,
      {
        duration: 240,
        easing: Easing.inOut(Easing.ease),
        reduceMotion: ReduceMotion.System,
      },
      (finished) => {
        if (finished) scheduleOnRN(finishFlip, version);
      },
    );
  };

  const handleSave = async () => {
    if (!canSave || !effectiveCategoryId || saveInFlight.current) return;
    saveInFlight.current = true;
    // 家庭第一笔？只查询是否存在任意流水，不加载历史列表。
    const isFirstRecord = !editing && hasTransactionsQ.isSuccess && !hasTransactionsQ.data;
    setAwaitingSave(true);
    const startedAt = Date.now();
    let writeStarted = false;
    try {
      if (personal) {
        personalDraftId.current ??= randomUUID();
        await personal.save(
          {
            type,
            amount: cents,
            category_id: effectiveCategoryId,
            note: note.trim() || null,
            occurred_at: occurredAt.toISOString(),
          },
          editing?.id ?? personalDraftId.current,
        );
        personalDraftId.current = null;
        if (!mountedRef.current) return;
        if (editing) onUpdated();
        if (!editing && afterBehavior === 'continue') {
          setRaw('');
          setNote('');
          setCategoryId(null);
          playToastHaptic('success');
          setContinueToast({
            id: ++continueToastSeq.current,
            kind: 'success',
            text: t('record.savedContinue'),
            duration: 3000,
          });
        } else {
          onSaved?.({ firstRecord: false, updated: !!editing });
          onClose();
        }
        return;
      }
      if (!onlineManager.isOnline()) {
        Alert.alert(t('record.networkRetry'), undefined, alertOk());
        return;
      }
      // Cache is for display. Before a write, confirm stale family/category/member reads online.
      const [latestCategories, latestLayout, latestHidden, latestFamily, latestMembers] = await withDeadline(
        Promise.all([
          categoriesQ.refetch({ throwOnError: true, cancelRefetch: false }).then((r) => r.data),
          layoutQ.refetch({ throwOnError: true, cancelRefetch: false }).then((r) => r.data),
          hiddenQ.refetch({ throwOnError: true, cancelRefetch: false }).then((r) => r.data),
          familyQ.refetch({ throwOnError: true, cancelRefetch: false }).then((r) => r.data),
          membersQ.isStale || membersQ.isError
            ? membersQ.refetch({ throwOnError: true, cancelRefetch: false }).then((r) => r.data)
            : membersQ.data,
        ]),
        SAVE_NETWORK_TIMEOUT_MS,
      );
      if (!mountedRef.current) return;
      if (!latestCategories || !latestLayout || !latestHidden || latestFamily?.id !== familyId || !latestMembers) {
        Alert.alert(t('record.networkRetry'), undefined, alertOk());
        return;
      }
      const expectedCurrency = currencyDraft.check(latestFamily.currency_code);
      if (!expectedCurrency) return;
      const selectable = selectableRecordCategories(
        buildCategoryHierarchy(latestCategories, latestLayout),
        type,
        latestHidden,
        editing?.category_id,
      );
      const preservingOriginal = !!editing && effectiveCategoryId === editing.category_id && type === editing.type;
      if (!preservingOriginal && !selectable.some((category) => category.id === effectiveCategoryId)) {
        setCategoryId(effectiveCategoryId);
        Alert.alert(t('common.categoryChanged'), undefined, alertOk());
        return;
      }
      if (
        !latestMembers.some((member) => member.userId === recorderUserId) ||
        (recorderUserId !== recorderId &&
          !latestMembers.some((member) => member.userId === recorderId && member.role === 'owner'))
      ) {
        Alert.alert(t('record.networkRetry'), undefined, alertOk());
        return;
      }
      writeStarted = true;
      if (editing) {
        await withDeadline(
          updateM.mutateAsync({
            id: editing.id,
            expectedCurrency,
            type,
            amount: cents,
            category_id: effectiveCategoryId,
            note: note || null,
            occurred_at: occurredAt.toISOString(),
            recorder_user_id: recorderUserId,
          }),
          Math.max(1, SAVE_NETWORK_TIMEOUT_MS - (Date.now() - startedAt)),
        );
        if (!mountedRef.current) return;
        onUpdated();
        onSaved?.({ firstRecord: false, updated: true });
        onClose();
        return;
      }

      await withDeadline(
        createM.mutateAsync({
          family_id: familyId,
          expectedCurrency,
          recorder_user_id: recorderUserId,
          type,
          amount: cents,
          category_id: effectiveCategoryId,
          note: note || null,
          occurred_at: occurredAt.toISOString(),
        }),
        Math.max(1, SAVE_NETWORK_TIMEOUT_MS - (Date.now() - startedAt)),
      );
      if (!mountedRef.current) return;
      if (recorderUserId === recorderId) {
        const savedAt = Date.now();
        if (usageLoaded) {
          setUsage((events) => [
            ...recentCategoryUsage(events, savedAt),
            { categoryId: effectiveCategoryId, type, savedAt },
          ]);
        }
        void recordCategoryUsage(familyId, recorderId, effectiveCategoryId, type).catch(() => {});
      }
      setRecent((previous) => ({ ...previous, [type]: effectiveCategoryId }));
      void AsyncStorage.setItem(`homebook:last-category:${familyId}:${recorderId}:${type}`, effectiveCategoryId).catch(
        () => {},
      );

      // 记一笔后行为（§18.3.1）：继续记下一笔 → 清空金额/备注/分类、面板不关；否则保存即关。
      if (afterBehavior === 'continue') {
        setRaw('');

        setNote('');
        setCategoryId(null);
        // 根上的 Toast 在 pageSheet 后面。面板不关时，把同一条提示画在面板里。
        playToastHaptic('success');
        setContinueToast({
          id: ++continueToastSeq.current,
          kind: 'success',
          text: t('record.savedContinue'),
          duration: 3000,
        });
      } else {
        // 庆祝交由父层在面板关闭后展示（onDismiss），这里只上报「是否家庭第一笔」并关闭面板。
        onSaved?.({ firstRecord: isFirstRecord });
        onClose();
      }
    } catch (e) {
      if (!mountedRef.current) return;
      if (personal) {
        Alert.alert(
          t('record.saveFailed'),
          t(
            e instanceof PersonalEntryConflict
              ? 'personal.savedDraftConflict'
              : personal.offline
                ? 'personal.localWriteError'
                : 'personal.writeError',
          ),
          alertOk(),
        );
        return;
      }
      if (await currencyDraft.handleConflict(e)) return;
      if (writeStarted && (isSaveAttemptTimeout(e) || isLikelyNetworkError(e))) {
        Alert.alert(t('record.saveUncertain'), undefined, alertOk());
        return;
      }
      if (isSaveAttemptTimeout(e) || isLikelyNetworkError(e)) {
        Alert.alert(t('record.networkRetry'), undefined, alertOk());
        return;
      }
      Alert.alert(t('record.saveFailed'), (e as Error).message ?? String(e), alertOk());
    } finally {
      saveInFlight.current = false;
      if (mountedRef.current) setAwaitingSave(false);
    }
  };

  // 金额的每次按键都更新表单，分类网格只在内容、选择或布局变化时重绘。
  const categoryItems = useMemo(
    () =>
      categories.map((c) => {
        const itemWidth = catItemW;
        const active = c.id === effectiveCategoryId;
        const color = categorySwatchColor(
          catColors,
          displayedCategoryColorKey(c.id, hierarchy, { name: c.name, type }),
        );
        const name = displayCategoryName(c.name, c.is_system);
        const path =
          categoryPath(
            c.id,
            hierarchy,
            (category) => displayCategoryName(category.name, category.is_system),
            t('category.unspecified', { lng: toI18nLanguage(locale) }),
          ) ?? name;
        const duplicate = categories.some(
          (other) => other.id !== c.id && displayCategoryName(other.name, other.is_system) === name,
        );
        return (
          <Pressable
            key={c.id}
            style={[styles.catItem, { width: itemWidth }]}
            accessibilityRole="radio"
            accessibilityLabel={path}
            accessibilityState={{ selected: active }}
            onPress={() => {
              setCategoryId(c.id);
              if (duplicate)
                setContinueToast({
                  id: ++continueToastSeq.current,
                  kind: 'info',
                  text: t('category.selectedPath', { path }),
                  duration: 2500,
                });
            }}
          >
            <View style={[styles.catRing, active && { borderColor: palette.accent, borderWidth: 2 }]}>
              <View style={[styles.catCircle, { backgroundColor: color, opacity: active ? 1 : 0.78 }]}>
                <SymbolView
                  name={categorySymbol(c.icon, type) as SymbolViewProps['name']}
                  tintColor={FixedColors.onCategory}
                  size={22}
                />
              </View>
              {active ? (
                <View style={[styles.catCheck, { backgroundColor: palette.accent, borderColor: palette.card }]}>
                  <SymbolView name="checkmark" tintColor={palette.onAccent} size={10} />
                </View>
              ) : null}
            </View>
            <Text
              numberOfLines={2}
              style={{
                color: active ? palette.accent : palette.textSecondary,
                fontSize: 12,
                fontWeight: active ? '600' : '400',
                maxWidth: itemWidth,
              }}
            >
              {name}
            </Text>
          </Pressable>
        );
      }),
    [
      categories,
      catItemW,
      effectiveCategoryId,
      catColors,
      hierarchy,
      type,
      palette.accent,
      palette.onAccent,
      palette.card,
      palette.textSecondary,
      locale,
    ],
  );

  const divider = <View style={[styles.divider, { backgroundColor: palette.separator }]} />;
  const dateLabel = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).format(occurredAt);
  const timeLabel = new Intl.DateTimeFormat(INTL_LOCALE[locale], {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(occurredAt);

  // 大字号时让整个上方表单滚动，避免金额、备注和分类争抢固定高度。
  const largeType = fontScale > 1.5;
  const CategoryList = largeType ? View : ScrollView;
  const categoryPanel = (
    <View style={styles.catArea} onLayout={(e) => setCatAreaW(e.nativeEvent.layout.width)}>
      {categoriesReady && !personal ? (
        <CacheInlineNotice
          failed={hasSettledRefreshFailure([familyQ, profileQ, categoriesQ, layoutQ, hiddenQ])}
          updatedAt={Math.min(categoriesQ.dataUpdatedAt, layoutQ.dataUpdatedAt, hiddenQ.dataUpdatedAt)}
        />
      ) : null}
      {(!categoriesReady &&
        !categoriesTimedOut &&
        (categoriesQ.isLoading ||
          layoutQ.isLoading ||
          hiddenQ.isLoading ||
          (isNetworkAvailable() &&
            !familyQ.isError &&
            !profileQ.isError &&
            [categoriesQ, layoutQ, hiddenQ].some((query) => query.fetchStatus === 'paused')))) ||
      !usageLoaded ? (
        <View style={styles.catLoading}>
          <ActivityIndicator />
        </View>
      ) : !categoriesReady ? (
        <CategoryLoadError
          onRetry={() =>
            Promise.all([
              familyQ.refetch(),
              profileQ.refetch(),
              categoriesQ.refetch(),
              layoutQ.refetch(),
              hiddenQ.refetch(),
            ])
          }
        />
      ) : (
        <CategoryList style={styles.catScroll} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {keepingOriginalGroup ? (
            <Text style={{ color: palette.textSecondary, fontSize: 12, paddingVertical: Space[2] }}>
              {t('record.legacyCategoryKept')}
            </Text>
          ) : null}
          {categories.length === 0 && !keepingOriginalGroup ? (
            <Text style={{ color: palette.textSecondary }}>{t('record.noSubcategories')}</Text>
          ) : null}
          {categoryId && !effectiveCategoryId ? (
            <Text style={{ color: palette.textSecondary }}>{t('common.categoryChanged')}</Text>
          ) : null}
          <View style={styles.catGrid}>{categoryItems}</View>
        </CategoryList>
      )}
    </View>
  );
  const noteRow = (
    <>
      {divider}

      {/* 备注 */}
      <View style={styles.rowInner}>
        <SymbolView name="pencil" tintColor={palette.iconMuted} size={16} />
        <SwiftUITextField
          fillRow
          scaleWithSystem
          color={palette.textPrimary}
          fontSize={15}
          placeholder={t('record.notePlaceholder')}
          value={note}
          onChangeText={setNote}
          maxLength={50}
          returnKey="done"
        />
      </View>
    </>
  );
  const toolbar = (
    <View style={styles.toolbar}>
      <Host style={[styles.toolbarHost, { height: toolbarHeight }]}>
        <UIScrollView axes="horizontal" showsIndicators={false}>
          <HStack spacing={Space[1]} alignment="center">
            <HStack spacing={0}>
              <Popover isPresented={dateOpen} onIsPresentedChange={setDateOpen} arrowEdge="bottom">
                <Popover.Trigger>
                  <UIButton
                    label={dateLabel}
                    systemImage="calendar"
                    onPress={() => {
                      setTimeOpen(false);
                      setMemberOpen(false);
                      setDateOpen(true);
                    }}
                    modifiers={[
                      padding({ horizontal: 8, vertical: 4 }),
                      background(palette.cardPill, shapes.capsule()),
                      frame({ minHeight: 44 }),
                      tint(palette.accent),
                      accessibilityLabel(`${t('dates.date')}: ${dateLabel}`),
                    ]}
                  />
                </Popover.Trigger>
                <Popover.Content>
                  <VStack spacing={8} modifiers={[padding({ all: 16 }), frame({ width: 300 })]}>
                    <DatePicker
                      selection={occurredAt}
                      displayedComponents={['date']}
                      onDateChange={setOccurredAt}
                      modifiers={[
                        datePickerStyle('graphical'),
                        tint(palette.accent),
                        labelsHidden(),
                        environment('locale', NATIVE_LOCALE[locale]),
                        accessibilityLabel(t('dates.date')),
                      ]}
                    />
                  </VStack>
                </Popover.Content>
              </Popover>
            </HStack>
            <HStack spacing={0}>
              <Popover isPresented={timeOpen} onIsPresentedChange={setTimeOpen}>
                <Popover.Trigger>
                  <UIButton
                    label={timeLabel}
                    systemImage="clock"
                    onPress={() => {
                      setDateOpen(false);
                      setMemberOpen(false);
                      setTimeOpen(true);
                    }}
                    modifiers={[
                      padding({ horizontal: 8, vertical: 4 }),
                      frame({ width: Math.ceil(TIME_TRIGGER_WIDTH * Math.max(1, fontScale)) }),
                      background(palette.cardPill, shapes.capsule()),
                      frame({ minHeight: 44 }),
                      tint(palette.accent),
                      accessibilityLabel(`${t('record.time')}: ${timeLabel}`),
                    ]}
                  />
                </Popover.Trigger>
                <Popover.Content>
                  <VStack spacing={8} modifiers={[padding({ all: 16 }), frame({ width: 220 })]}>
                    <DatePicker
                      selection={occurredAt}
                      displayedComponents={['hourAndMinute']}
                      onDateChange={setOccurredAt}
                      modifiers={[
                        datePickerStyle('wheel'),
                        labelsHidden(),
                        environment('locale', NATIVE_LOCALE[locale]),
                        accessibilityLabel(t('record.time')),
                      ]}
                    />
                  </VStack>
                </Popover.Content>
              </Popover>
            </HStack>
            {showRecorder ? (
              <MemberPopover
                members={members}
                selectedUserId={recorderUserId}
                open={memberOpen}
                onOpenChange={(open) => {
                  if (open) {
                    setDateOpen(false);
                    setTimeOpen(false);
                  }
                  setMemberOpen(open);
                }}
                onSelect={setRecorderUserId}
              />
            ) : null}
          </HStack>
        </UIScrollView>
      </Host>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel={t('record.calculator')}
        accessibilityState={{ checked: calculatorMode }}
        onPress={toggleCalculator}
        style={[styles.calculatorToggle, { backgroundColor: calculatorMode ? palette.cardPill : 'transparent' }]}
      >
        <Svg width={21} height={21} viewBox="0 0 24 24" fill="none">
          <Rect
            x={4}
            y={2}
            width={16}
            height={20}
            rx={3}
            stroke={calculatorMode ? palette.accent : palette.iconMuted}
            strokeWidth={1.7}
          />
          <Line
            x1={7}
            y1={7}
            x2={17}
            y2={7}
            stroke={calculatorMode ? palette.accent : palette.iconMuted}
            strokeWidth={1.7}
          />
          {[8, 12, 16].flatMap((x) =>
            [12, 17].map((y) => (
              <Circle
                key={`${x}-${y}`}
                cx={x}
                cy={y}
                r={1}
                fill={calculatorMode ? palette.accent : palette.iconMuted}
              />
            )),
          )}
        </Svg>
      </Pressable>
    </View>
  );

  const FormBody = largeType ? ScrollView : View;
  return (
    <View style={[styles.root, { backgroundColor: palette.base }]} onAccessibilityEscape={onClose}>
      <FormBody style={styles.formArea} keyboardShouldPersistTaps="handled">
        {/* 居中抓手（替代「取消」：拖拽 / 下滑收起，由 pageSheet 原生处理） */}
        <View style={styles.grabberWrap}>
          <View style={[styles.grabber, { backgroundColor: palette.separator }]} />
        </View>

        {/* 标题行：标题居中（删除入口走列表左滑，DESIGN §9.9：非保存动作不放标题两侧） */}
        <View style={styles.topBar}>
          <View style={styles.topActionSpacer} />
          <Text maxFontSizeMultiplier={1.8} numberOfLines={1} style={[styles.topTitle, { color: palette.textPrimary }]}>
            {editing ? t('record.editTitle') : t('record.title')}
            {destinationLabel ? ` · ${destinationLabel}` : ''}
          </Text>
          <View style={styles.topActionSpacer} />
        </View>

        {/* 支出 / 收入：iOS 原生分段控件（SwiftUI Picker.segmented） */}
        <Host style={styles.segmentHost}>
          <Picker
            modifiers={[pickerStyle('segmented')]}
            selection={type}
            onSelectionChange={(value) => {
              if ((value === 'expense' || value === 'income') && value !== type) {
                setType(value);
                setCategoryId(null);
              }
            }}
          >
            <UIText modifiers={[tag('expense')]}>{t('record.expense')}</UIText>
            <UIText modifiers={[tag('income')]}>{t('record.income')}</UIText>
          </Picker>
        </Host>

        {/* 大号金额（收入绿 / 支出红） */}
        <View style={[styles.amountRow, largeType && styles.compactAmount]}>
          <Text
            maxFontSizeMultiplier={1.65}
            adjustsFontSizeToFit
            numberOfLines={1}
            style={[styles.amountInt, { color: amountColor }]}
          >
            {shownAmount === null ? (
              '—'
            ) : (
              <>
                <Text style={styles.amountSign}>{`${sign}${symbol}`}</Text>
                {parts.integer}
                {parts.hasDot && <Text style={styles.amountDec}>{`.${parts.decimal}`}</Text>}
              </>
            )}
          </Text>
        </View>
        <View style={styles.expressionSlot}>
          <ScrollView
            ref={expressionScroll}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={{ flexGrow: 0 }}
            contentContainerStyle={styles.expressionContent}
            onContentSizeChange={() => expressionScroll.current?.scrollToEnd({ animated: false })}
          >
            <Text style={[styles.expression, { color: palette.textSecondary }]}>
              {calculatorMode && calculation.hasOperator ? expression : ''}
            </Text>
          </ScrollView>
          {calculatorMode && calculation.error && (
            <Text accessibilityRole="alert" style={[styles.expression, { color: palette.textSecondary }]}>
              {t(`record.calculatorError.${calculation.error}`)}
            </Text>
          )}
        </View>

        <View style={[styles.detailCard, { backgroundColor: palette.card }]}>
          {largeType && noteRow}
          {categoryPanel}
          {!largeType && (
            <>
              {noteRow}
              {divider}
              {toolbar}
            </>
          )}
        </View>
      </FormBody>
      {largeType && <View style={[styles.pinnedToolbar, { backgroundColor: palette.card }]}>{toolbar}</View>}

      {/* pageSheet 已为 Home Indicator 预留安全区；dock 不重复叠加 inset，才能贴近 sheet 底部。 */}
      <View style={styles.bottomDock}>
        <View style={styles.keypadContainer}>
          {(reducedMotion !== false ? [calculatorMode] : [false, true]).map((isCalculator) => (
            <Animated.View
              key={reducedMotion !== false ? 'static-keyboard' : String(isCalculator)}
              pointerEvents={!flipping && calculatorMode === isCalculator ? 'auto' : 'none'}
              accessibilityElementsHidden={flipping || calculatorMode !== isCalculator}
              importantForAccessibility={flipping || calculatorMode !== isCalculator ? 'no-hide-descendants' : 'auto'}
              style={[
                styles.keypad,
                styles.keypadFace,
                reducedMotion !== false ? undefined : isCalculator ? calculatorFace : normalFace,
              ]}
            >
              {KEY_ROWS.map((row, ri) => (
                <View key={ri} style={styles.keyRow}>
                  {[...row, ...(isCalculator ? ['÷×−+'[ri]] : [])].map((k) => (
                    <Pressable
                      key={k}
                      accessibilityRole="button"
                      accessibilityLabel={k === '⌫' ? t('record.calculatorDelete') : k}
                      style={({ pressed }) => [
                        styles.key,
                        {
                          backgroundColor:
                            isCalculator && '+−×÷'.includes(k)
                              ? pressed
                                ? palette.secondaryButton.pressed
                                : palette.accentTint
                              : pressed
                                ? palette.separator
                                : palette.card,
                        },
                      ]}
                      onPress={() => {
                        setAttemptedExit(false);
                        setRaw((previous) => pressCalculator(previous, k));
                      }}
                    >
                      {k === '⌫' ? (
                        <SymbolView name="delete.left" tintColor={palette.textPrimary} size={24} />
                      ) : (
                        <Text
                          adjustsFontSizeToFit
                          numberOfLines={1}
                          maxFontSizeMultiplier={1.45}
                          style={[
                            styles.keyText,
                            { color: isCalculator && '+−×÷'.includes(k) ? palette.accent : palette.textPrimary },
                          ]}
                        >
                          {k}
                        </Text>
                      )}
                    </Pressable>
                  ))}
                </View>
              ))}
            </Animated.View>
          ))}
        </View>

        <View style={styles.saveDock}>
          <SwiftUIPrimaryButton
            label={t('common.save')}
            onPress={() => {
              if (!flipping) void handleSave();
            }}
            disabled={!canSave}
            busy={saving}
          />
        </View>
      </View>

      {continueToast ? (
        <ToastNotice key={continueToast.id} item={continueToast} top={Space[8]} onHide={() => setContinueToast(null)} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingHorizontal: Space[4], paddingTop: Space[2] },
  formArea: { flex: 1, minHeight: 0 },
  grabberWrap: { alignItems: 'center', paddingBottom: Space[1] },
  grabber: { width: 36, height: 5, borderRadius: Radius.full, alignSelf: 'center' },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: Space[3] },
  topAction: { fontSize: 16 },
  topActionRight: { width: 48, alignItems: 'flex-end' },
  topActionSpacer: { width: 48 },
  topTitle: { fontSize: 17, fontWeight: '600' },
  segmentHost: { height: 34, marginTop: Space[2] },
  amountRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', paddingVertical: Space[5] },
  compactAmount: { paddingVertical: Space[3] },
  amountSign: { fontSize: 28, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amountInt: { fontSize: 48, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amountDec: { fontSize: 28, fontWeight: '400', fontVariant: ['tabular-nums'] },
  expressionSlot: { marginTop: -Space[3], marginBottom: Space[2], minHeight: 18 },
  expressionContent: { flexGrow: 1, justifyContent: 'center' },
  expression: {
    textAlign: 'center',
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  pinnedToolbar: { paddingHorizontal: Space[4], borderRadius: Radius.lg },
  detailCard: { flex: 1, minHeight: 0, borderRadius: Radius.lg, paddingHorizontal: Space[4] },
  catArea: { flex: 1, minHeight: 0 },
  catScroll: { flex: 1 },
  catLoading: { height: 80, alignItems: 'center', justifyContent: 'center' },
  // 完整网格按实测宽度均分，窄屏时自动减少列数。
  catGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: Space[3], paddingVertical: Space[2] },
  catItem: { alignItems: 'center', gap: Space[1] },
  catRing: { width: 58, height: 58, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  catCircle: { width: 52, height: 52, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  catCheck: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    width: 18,
    height: 18,
    borderRadius: Radius.full,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: Space[6] },
  rowInner: { flexDirection: 'row', alignItems: 'center', gap: Space[2], paddingVertical: Space[3], minHeight: 48 },
  toolbar: { flexDirection: 'row', alignItems: 'center', gap: Space[2], minHeight: 48 },
  toolbarHost: { flex: 1, minWidth: 0 },
  calculatorToggle: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.full,
  },
  // pageSheet 自带安全区，额外留白用于避免按钮与底部圆角贴合。
  bottomDock: { paddingTop: Space[2], paddingBottom: Space[8] },
  keypadContainer: { height: 4 * 50 + 3 * Space[2], overflow: 'hidden' },
  keypad: { gap: Space[2] },
  keypadFace: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  keyRow: { flexDirection: 'row', gap: Space[2] },
  key: {
    flex: 1,
    height: 50,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 0,
    shadowOffset: { width: 0, height: 1 },
  },
  keyText: { fontSize: 26, fontWeight: '500', fontVariant: ['tabular-nums'] },
  saveDock: { marginTop: Space[3] },
});
