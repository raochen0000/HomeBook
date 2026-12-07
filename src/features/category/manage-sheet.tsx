import { dangerActionColor } from '@/constants/action-colors';
import { useFamilyCurrency } from '@/features/family/currency-context';
/**
 * 分类管理（流程 11）：查看系统/自定义分类，新增、编辑、停用自定义分类，按家庭隐藏系统分类。
 * - 所有成员可新增/编辑；仅户主可停用自定义分类、隐藏/显示系统分类（UI 校验，RLS 允许家庭成员写）。
 * - 系统预设分类全局只读，但家庭可隐藏不用的系统分类（family_hidden_categories 覆盖表）。
 *   「其他支出 / 其他收入」作兜底不可隐藏；「储蓄·*」走专门入口、从列表过滤。
 * 单 Modal 内以 view 状态在「列表 / 编辑器」间切换，避免嵌套 Modal。
 */
import { Button as NativeButton, Host, HStack, Picker, Text as UIText } from '@expo/ui/swift-ui';
import {
  accessibilityAddTraits,
  buttonBorderShape,
  buttonStyle,
  controlSize,
  font,
  frame,
  pickerStyle,
  tag,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { Fragment, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  fetchCategoryMoveImpact,
  useArchiveCategory,
  useBudget,
  useBudgetProgress,
  useCategories,
  useCategoryLayout,
  useCreateCategory,
  useEnableCategoryGroup,
  useHiddenCategoryIds,
  useHideSystemCategory,
  useMyFamily,
  useIncomePlanning,
  useSaveIncomeCategory,
  type IncomeType,
  useMyProfile,
  useMoveCategory,
  useRecurringRules,
  useUnhideSystemCategory,
  useUpdateCategory,
  type Category,
  type CategoryType,
} from '@/api';
import { CategoryLoadError } from '@/components/category-load-error';
import { useCategoryLoadTimeout } from '@/components/use-category-load-timeout';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import { SwiftUITextField } from '@/components/swift-ui-text-field';
import { PageSheet } from '@/components/page-sheet';
import { FixedColors, Radius, Space, useCategoryColors, usePalette, useSheetPalette } from '@/constants/design';
import { CategoryColorOptions } from '@/features/category/color-options';
import { isLikelyNetworkError } from '@/features/record/save-attempt';
import { CacheInlineNotice, hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { alertOk, displayCategoryName, t, useLocalePreference } from '@/i18n';
import { buildCategoryHierarchy, displayedCategoryColorKey } from '@/lib/category-hierarchy';
import {
  categoryColorKey,
  categorySwatchColor,
  persistedCategoryColorKey,
  placementCategoryColorKey,
  type CustomCategoryColorKey,
} from '@/lib/category-style';
import { currentPeriodInTimeZone } from '@/lib/format';
import { usesNativeGlassHeader } from '@/lib/native-header';
import { FixedHeaderBackdrop } from '@/components/fixed-header-backdrop';
import { isNetworkAvailable } from '@/lib/query-network';

type SymbolName = Extract<SymbolViewProps['name'], string>;
type IconGroup = { title: string; icons: readonly SymbolName[] };

/** 分类图标库（SF Symbols），收入/支出共用同一套分组交互。 */
const CATEGORY_ICON_GROUPS: readonly IconGroup[] = [
  {
    title: 'category.gFun',
    icons: [
      'gamecontroller.fill',
      'film.fill',
      'music.note',
      'tv.fill',
      'theatermasks.fill',
      'party.popper.fill',
      'ticket.fill',
      'dice.fill',
      'mic.fill',
      'headphones',
      'camera.fill',
      'photo.on.rectangle',
    ],
  },
  {
    title: 'category.gFood',
    icons: [
      'fork.knife',
      'cup.and.saucer.fill',
      'mug.fill',
      'wineglass.fill',
      'takeoutbag.and.cup.and.straw.fill',
      'birthday.cake.fill',
      'popcorn.fill',
      'frying.pan.fill',
      'carrot.fill',
      'fish.fill',
      'leaf.fill',
      'waterbottle.fill',
    ],
  },
  {
    title: 'category.gHealth',
    icons: [
      'cross.case.fill',
      'pills.fill',
      'stethoscope',
      'mouth.fill',
      'cross.vial.fill',
      'bandage.fill',
      'syringe.fill',
      'heart.text.square.fill',
      'facemask.fill',
      'medical.thermometer.fill',
      'waveform.path.ecg',
      'heart.fill',
    ],
  },
  {
    title: 'category.gLearn',
    icons: [
      'book.fill',
      'books.vertical.fill',
      'graduationcap.fill',
      'pencil.and.ruler.fill',
      'pencil',
      'highlighter',
      'backpack.fill',
      'text.book.closed.fill',
      'character.book.closed.fill',
      'brain.head.profile',
      'laptopcomputer',
      'bookmark.fill',
    ],
  },
  {
    title: 'category.gTransit',
    icons: [
      'car.fill',
      'bus.fill',
      'tram.fill',
      'fuelpump.fill',
      'airplane',
      'moped.fill',
      'bicycle',
      'bolt.car.fill',
      'train.side.front.car',
      'ferry.fill',
      'parkingsign.circle.fill',
      'electronic.toll.collection',
    ],
  },
  {
    title: 'category.gShop',
    icons: [
      'cart.fill',
      'bag.fill',
      'handbag.fill',
      'basket.fill',
      'gift.fill',
      'giftcard.fill',
      'tag.fill',
      'creditcard.fill',
      'shippingbox.fill',
      'storefront.fill',
      'barcode.viewfinder',
      'wallet.pass.fill',
    ],
  },
  {
    title: 'category.gLife',
    icons: [
      'phone.fill',
      'simcard.fill',
      'wifi',
      'network.badge.shield.half.filled',
      'icloud.fill',
      'bolt.fill',
      'flame.fill',
      'drop.fill',
      'key.fill',
      'umbrella.fill',
      'calendar',
      'doc.text.fill',
    ],
  },
  {
    title: 'category.gPersonal',
    icons: [
      'person.fill',
      'crown.fill',
      'star.fill',
      'tshirt.fill',
      'comb.fill',
      'teddybear.fill',
      'stroller.fill',
      'scissors',
      'eyeglasses',
      'shoeprints.fill',
      'sparkles',
      'hands.sparkles.fill',
    ],
  },
  {
    title: 'category.gHome',
    icons: [
      'house.fill',
      'bed.double.fill',
      'sofa.fill',
      'lightbulb.fill',
      'wrench.and.screwdriver.fill',
      'shower.fill',
      'washer.fill',
      'refrigerator.fill',
      'dishwasher.fill',
      'oven.fill',
      'microwave.fill',
      'bathtub.fill',
    ],
  },
  {
    title: 'category.gPet',
    icons: [
      'pawprint.fill',
      'pawprint.circle.fill',
      'cat.fill',
      'dog.fill',
      'fish.fill',
      'bird.fill',
      'tortoise.fill',
      'hare.fill',
      'ant.fill',
      'ladybug.fill',
      'cross.case.fill',
      'scissors',
    ],
  },
  {
    title: 'category.gFit',
    icons: [
      'figure.run',
      'dumbbell.fill',
      'figure.walk',
      'figure.strengthtraining.traditional',
      'figure.yoga',
      'figure.pool.swim',
      'figure.outdoor.cycle',
      'sportscourt.fill',
      'tennis.racket',
      'soccerball',
      'basketball.fill',
      'figure.hiking',
    ],
  },
  {
    title: 'category.gWork',
    icons: [
      'briefcase.fill',
      'folder.fill',
      'doc.text.fill',
      'paperclip',
      'printer.fill',
      'scanner.fill',
      'desktopcomputer',
      'keyboard.fill',
      'calendar.badge.clock',
      'chart.bar.fill',
      'laptopcomputer',
      'envelope.fill',
    ],
  },
  {
    title: 'category.gMoney',
    icons: [
      'dollarsign.circle.fill',
      'banknote.fill',
      'creditcard.fill',
      'chart.line.uptrend.xyaxis',
      'chart.pie.fill',
      'percent',
      'building.columns.fill',
      'wallet.pass.fill',
      'yensign.circle.fill',
      'bitcoinsign.circle.fill',
      'arrow.up.right.circle.fill',
      'arrow.down.right.circle.fill',
    ],
  },
  {
    title: 'category.gOther',
    icons: [
      'ellipsis.circle.fill',
      'questionmark.circle.fill',
      'circle.grid.3x3.fill',
      'square.grid.2x2.fill',
      'archivebox.fill',
      'exclamationmark.circle.fill',
      'wand.and.stars',
      'plus.circle.fill',
      'minus.circle.fill',
      'circle.fill',
      'globe',
      'building.2.fill',
    ],
  },
];

const DEFAULT_EXPENSE_ICON = 'gamecontroller.fill';
const DEFAULT_INCOME_ICON = 'dollarsign.circle.fill';

type ViewState =
  | { mode: 'list' }
  | { mode: 'new'; type: CategoryType; parentId?: string; isGroup?: boolean }
  | { mode: 'edit'; category: Category }
  | { mode: 'move'; category: Category };

/** 兜底分类不可隐藏，保证记账时每种类型至少有一个可选分类。 */
const PROTECTED_SYSTEM_NAMES = new Set(['其他支出', '其他收入']);
const CATEGORY_SEGMENT_HEIGHT = 34;
const CATEGORY_FIXED_HEIGHT = CATEGORY_SEGMENT_HEIGHT + Space[4] * 2;

export function CategoryManageScreen({ initialType = 'expense' }: { initialType?: CategoryType }) {
  const palette = useSheetPalette();
  useLocalePreference();
  const [view, setView] = useState<Exclude<ViewState, { mode: 'list' }> | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <List
        palette={palette}
        initialType={initialType}
        setView={(next) => {
          if (next.mode !== 'list') {
            setView(next);
            setOpen(true);
          }
        }}
      />
      <PageSheet visible={open} onClose={() => setOpen(false)} onDismiss={() => setView(null)} allowSwipeDismissal>
        {view?.mode === 'move' ? (
          <MoveCategory category={view.category} onBack={() => setOpen(false)} />
        ) : view ? (
          <Editor view={view} onBack={() => setOpen(false)} />
        ) : null}
      </PageSheet>
    </>
  );
}

// ── 列表 ─────────────────────────────────────────────────────────────────────
function List({
  palette,
  setView,
  initialType,
}: {
  palette: ReturnType<typeof usePalette>;
  setView: (v: ViewState) => void;
  initialType: CategoryType;
}) {
  const headerHeight = useHeaderHeight();
  const { formatAmount } = useFamilyCurrency();
  const catColors = useCategoryColors();
  useLocalePreference();
  const profileQ = useMyProfile();
  const familyQ = useMyFamily();
  const period = currentPeriodInTimeZone(familyQ.data?.timezone);
  const budgetQ = useBudget(period);
  const progressQ = useBudgetProgress(period);
  const recurringQ = useRecurringRules();
  const catsQ = useCategories();
  const layoutQ = useCategoryLayout();
  const hiddenQ = useHiddenCategoryIds();
  const categoriesTimedOut = useCategoryLoadTimeout(
    !!catsQ.data && !!layoutQ.data && !!hiddenQ.data,
    catsQ.isError || layoutQ.isError || hiddenQ.isError,
  );
  const archiveM = useArchiveCategory();
  const hideM = useHideSystemCategory();
  const unhideM = useUnhideSystemCategory();
  const enableGroupM = useEnableCategoryGroup();

  const isOwner = !!familyQ.data && familyQ.data.owner_user_id === profileQ.data?.id;
  const familyId = familyQ.data?.id;
  const hidden = hiddenQ.data ?? new Set<string>();
  const [type, setType] = useState<CategoryType>(initialType);
  const layoutById = useMemo(
    () => new Map((layoutQ.data ?? []).map((item) => [item.category_id, item])),
    [layoutQ.data],
  );
  const hierarchy = useMemo(
    () => buildCategoryHierarchy(catsQ.data ?? [], layoutQ.data ?? []),
    [catsQ.data, layoutQ.data],
  );

  const { system, custom } = useMemo(() => {
    const list = (catsQ.data ?? []).filter(
      (c) => c.type === type && !c.name.startsWith('储蓄·') && !layoutById.get(c.id)?.parent_category_id,
    );
    return {
      system: list.filter((c) => c.is_system),
      custom: list.filter((c) => !c.is_system),
    };
  }, [catsQ.data, type, layoutById]);

  const canShowImpact = () => {
    if (budgetQ.isSuccess && recurringQ.isSuccess && layoutQ.isSuccess) return true;
    Alert.alert(t('account.saveFailed'), t('category.loadBeforeChange'), [
      {
        text: t('common.retry'),
        onPress: () => {
          void layoutQ.refetch();
          void budgetQ.refetch();
          void recurringQ.refetch();
        },
      },
      { text: t('common.cancel'), style: 'cancel' },
    ]);
    return false;
  };

  const impactMessage = (category: Category, action: 'archive' | 'hide') => {
    const children = (layoutQ.data ?? []).filter((item) => item.parent_category_id === category.id);
    const visibleChildren = children.filter((item) =>
      (catsQ.data ?? []).some((child) => child.id === item.category_id && !hidden.has(child.id)),
    );
    const affectedIds = new Set([category.id, ...children.map((item) => item.category_id)]);
    const rules = (recurringQ.data ?? []).filter((rule) => rule.enabled && affectedIds.has(rule.category_id));
    const budget = budgetQ.data?.categories.find((item) => item.category_id === category.id);
    const messages: string[] = [];
    if (layoutById.get(category.id)?.is_group)
      messages.push(t('category.impactChildren', { count: visibleChildren.length }));
    if (budget)
      messages.push(
        t(action === 'archive' ? 'category.impactBudgetArchived' : 'category.impactBudgetHidden', {
          amount: formatAmount(budget.amount, ''),
        }),
      );
    if (rules.length > 0) messages.push(t('category.impactRecurring', { count: rules.length }));
    return messages.length ? `\n${messages.join('\n')}` : '';
  };

  const addChild = (c: Category) => {
    if (!familyId) return;
    const openEditor = () => setView({ mode: 'new', type, parentId: c.id });
    if (layoutById.get(c.id)?.is_group) {
      openEditor();
      return;
    }
    if (!layoutQ.isSuccess || !budgetQ.isSuccess || !progressQ.isSuccess) {
      Alert.alert(t('account.saveFailed'), t('category.loadBeforeChange'), [
        {
          text: t('common.retry'),
          onPress: () => {
            void layoutQ.refetch();
            void budgetQ.refetch();
            void progressQ.refetch();
          },
        },
        { text: t('common.cancel'), style: 'cancel' },
      ]);
      return;
    }
    const budget = budgetQ.data?.categories.find((item) => item.category_id === c.id);
    if (budget && !isOwner) {
      Alert.alert(t('category.ownerOnlyDisable'), t('category.moveOwnerBudget'), alertOk());
      return;
    }
    const budgetInfo = budget
      ? `\n${t('category.groupBudgetInfo', { budget: formatAmount(budget.amount, ''), used: formatAmount(progressQ.data?.byCategory.get(c.id) ?? 0, '') })}`
      : '';
    Alert.alert(
      t('category.makeGroupTitle', { name: displayCategoryName(c.name, c.is_system) }),
      `${t('category.makeGroupBody')}${budgetInfo}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('category.makeGroup'),
          onPress: async () => {
            try {
              await enableGroupM.mutateAsync({ familyId, categoryId: c.id });
              openEditor();
            } catch (error) {
              Alert.alert(t('account.saveFailed'), error instanceof Error ? error.message : String(error), alertOk());
            }
          },
        },
      ],
    );
  };

  const onArchive = (c: Category) => {
    if (!isOwner) {
      Alert.alert(t('category.ownerOnlyDisable'), t('category.ownerOnlyDisableBody'), alertOk());
      return;
    }
    if (!canShowImpact()) return;
    Alert.alert(
      t('category.disableTitle'),
      `${t('category.disableBody', { name: displayCategoryName(c.name, c.is_system) })}${impactMessage(c, 'archive')}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('category.disable'),
          style: 'destructive',
          onPress: async () => {
            try {
              await archiveM.mutateAsync(c.id);
            } catch (e) {
              Alert.alert(t('category.disableFailed'), (e as Error).message ?? String(e), alertOk());
            }
          },
        },
      ],
    );
  };

  const onToggleHide = (c: Category) => {
    if (!isOwner) {
      Alert.alert(t('category.ownerOnlyHide'), t('category.ownerOnlyHideBody'), alertOk());
      return;
    }
    if (!familyId) return;
    const isHidden = hidden.has(c.id);
    const run = async () => {
      try {
        if (isHidden) await unhideM.mutateAsync({ familyId, categoryId: c.id });
        else await hideM.mutateAsync({ familyId, categoryId: c.id });
      } catch (e) {
        Alert.alert(
          isHidden ? t('category.showFailed') : t('category.hideFailed'),
          (e as Error).message ?? String(e),
          alertOk(),
        );
      }
    };
    if (isHidden) {
      void run(); // 恢复显示无需确认
      return;
    }
    if (!canShowImpact()) return;
    Alert.alert(
      t('category.hideTitle'),
      `${t('category.hideBody', { name: displayCategoryName(c.name, c.is_system) })}${impactMessage(c, 'hide')}`,
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.hide'), style: 'destructive', onPress: () => void run() },
      ],
    );
  };

  const renderRow = (c: Category, editable: boolean, child = false, emptyGroup = false) => {
    const color = categorySwatchColor(catColors, displayedCategoryColorKey(c.id, hierarchy, { name: c.name, type }));
    const isHidden = c.is_system && hidden.has(c.id);
    const isProtected = c.is_system && PROTECTED_SYSTEM_NAMES.has(c.name);
    return (
      <View key={c.id} style={styles.row}>
        <Pressable
          style={styles.categoryMain}
          disabled={!editable}
          onPress={editable ? () => setView({ mode: 'edit', category: c }) : undefined}
        >
          <View style={[styles.iconDot, { backgroundColor: color, opacity: isHidden ? 0.4 : 1 }]}>
            <SymbolView
              name={(c.icon ?? 'circle.fill') as SymbolViewProps['name']}
              tintColor={FixedColors.onCategory}
              size={17}
            />
          </View>
          <Text style={[styles.rowName, { color: palette.textPrimary, opacity: isHidden ? 0.4 : 1, flexShrink: 1 }]}>
            {displayCategoryName(c.name, c.is_system)}
          </Text>
          {emptyGroup ? (
            <Text style={{ color: palette.textSecondary, fontSize: 13, flexShrink: 1 }}>
              {t('category.groupEmpty')}
            </Text>
          ) : null}
        </Pressable>
        {!child && !isHidden ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('category.addChild')}
            hitSlop={10}
            onPress={() => addChild(c)}
            style={styles.archiveBtn}
          >
            <SymbolView name="plus" tintColor={palette.accent} size={18} />
          </Pressable>
        ) : null}
        {!layoutById.get(c.id)?.is_group && !isHidden && !isProtected ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('category.move')}
            hitSlop={10}
            onPress={() => setView({ mode: 'move', category: c })}
            style={styles.archiveBtn}
          >
            <SymbolView name="arrow.right.arrow.left" tintColor={palette.textSecondary} size={16} />
          </Pressable>
        ) : null}
        {c.is_system ? (
          isProtected ? (
            <Text style={[styles.sysTag, { color: palette.textHint }]}>{t('category.system')}</Text>
          ) : (
            <>
              {isHidden ? (
                <Text style={[styles.sysTag, { color: palette.textHint }]}>{t('category.hidden')}</Text>
              ) : null}
              <Pressable hitSlop={10} onPress={() => onToggleHide(c)} style={styles.archiveBtn}>
                <SymbolView name={isHidden ? 'eye.slash' : 'eye'} tintColor={palette.textSecondary} size={20} />
              </Pressable>
            </>
          )
        ) : (
          <Pressable hitSlop={10} onPress={() => onArchive(c)} style={styles.archiveBtn}>
            <SymbolView name="minus.circle" tintColor={dangerActionColor} size={20} />
          </Pressable>
        )}
      </View>
    );
  };

  const renderTree = (category: Category) => {
    const children = (catsQ.data ?? []).filter((item) => layoutById.get(item.id)?.parent_category_id === category.id);
    return (
      <Fragment key={category.id}>
        {renderRow(
          category,
          !category.is_system || type === 'income',
          false,
          !!layoutById.get(category.id)?.is_group && children.length === 0,
        )}
        {children.map((child) => (
          <View key={child.id} style={{ paddingLeft: Space[5] }}>
            {renderRow(child, !child.is_system || type === 'income', true)}
          </View>
        ))}
      </Fragment>
    );
  };

  const hasData = !!catsQ.data && !!layoutQ.data && !!hiddenQ.data;
  const loading =
    !hasData &&
    !categoriesTimedOut &&
    (catsQ.isLoading ||
      layoutQ.isLoading ||
      hiddenQ.isLoading ||
      (isNetworkAvailable() &&
        !familyQ.isError &&
        !profileQ.isError &&
        [catsQ, layoutQ, hiddenQ].some((query) => query.fetchStatus === 'paused')));

  const fixedControl = (
    <Host style={styles.segmentHost}>
      <Picker
        modifiers={[pickerStyle('segmented')]}
        selection={type}
        onSelectionChange={(txn) => setType(txn as CategoryType)}
      >
        <UIText modifiers={[tag('expense')]}>{t('record.expense')}</UIText>
        <UIText modifiers={[tag('income')]}>{t('record.income')}</UIText>
      </Picker>
    </Host>
  );

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.flex}>
        {hasData && !usesNativeGlassHeader && fixedControl}

        {!hasData ? (
          <View style={[styles.flex, usesNativeGlassHeader && { paddingTop: headerHeight }]}>
            {loading ? (
              <View style={styles.loading} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')}>
                <ActivityIndicator />
              </View>
            ) : (
              <CategoryLoadError
                onRetry={() =>
                  Promise.all([
                    familyQ.refetch(),
                    profileQ.refetch(),
                    catsQ.refetch(),
                    layoutQ.refetch(),
                    hiddenQ.refetch(),
                  ])
                }
              />
            )}
          </View>
        ) : (
          <ScrollView
            contentInsetAdjustmentBehavior={usesNativeGlassHeader ? 'never' : 'automatic'}
            contentInset={usesNativeGlassHeader ? { top: headerHeight } : undefined}
            contentOffset={usesNativeGlassHeader ? { x: 0, y: -headerHeight } : undefined}
            scrollIndicatorInsets={usesNativeGlassHeader ? { top: headerHeight + CATEGORY_FIXED_HEIGHT } : undefined}
            contentContainerStyle={[
              styles.content,
              usesNativeGlassHeader && { paddingTop: CATEGORY_FIXED_HEIGHT + Space[4] },
            ]}
          >
            <CacheInlineNotice
              failed={hasSettledRefreshFailure([catsQ, layoutQ, hiddenQ, familyQ, profileQ])}
              updatedAt={Math.min(catsQ.dataUpdatedAt, layoutQ.dataUpdatedAt, hiddenQ.dataUpdatedAt)}
            />
            {/* 新增 */}
            <Pressable
              onPress={() => setView({ mode: 'new', type, isGroup: true })}
              style={[styles.addRow, { backgroundColor: palette.card }]}
            >
              <View style={[styles.iconDot, { backgroundColor: palette.accent }]}>
                <SymbolView name="plus" tintColor={palette.onAccent} size={17} weight="semibold" />
              </View>
              <Text style={[styles.rowName, { color: palette.link }]}>{t('category.addGroup')}</Text>
            </Pressable>

            {custom.length > 0 ? (
              <View style={styles.group}>
                <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>{t('category.custom')}</Text>
                <View style={[styles.card, { backgroundColor: palette.card }]}>{custom.map(renderTree)}</View>
              </View>
            ) : null}

            <View style={styles.group}>
              <Text style={[styles.groupTitle, { color: palette.textSecondary }]}>{t('category.systemPreset')}</Text>
              <View style={[styles.card, { backgroundColor: palette.card }]}>{system.map(renderTree)}</View>
            </View>
          </ScrollView>
        )}
        {usesNativeGlassHeader && (
          <>
            <FixedHeaderBackdrop height={headerHeight + (hasData ? CATEGORY_FIXED_HEIGHT : 0)} />
            {hasData && <View style={[styles.fixedControl, { top: headerHeight }]}>{fixedControl}</View>}
          </>
        )}
      </SafeAreaView>
    </View>
  );
}

function MoveCategory({ category, onBack }: { category: Category; onBack: () => void }) {
  const { formatAmount } = useFamilyCurrency();
  const palette = useSheetPalette();
  const familyQ = useMyFamily();
  const profileQ = useMyProfile();
  const catsQ = useCategories();
  const layoutQ = useCategoryLayout();
  const hiddenQ = useHiddenCategoryIds();
  const moveM = useMoveCategory();
  const updateM = useUpdateCategory();
  const [checking, setChecking] = useState(false);
  const currentParent =
    (layoutQ.data ?? []).find((item) => item.category_id === category.id)?.parent_category_id ?? null;
  const groups = (catsQ.data ?? []).filter(
    (item) =>
      item.type === category.type &&
      !hiddenQ.data?.has(item.id) &&
      (layoutQ.data ?? []).some((row) => row.category_id === item.id && row.is_group),
  );
  const choose = async (parentId: string | null) => {
    const familyId = familyQ.data?.id;
    if (!familyId || parentId === currentParent || checking) return;
    setChecking(true);
    let message = t('category.moveConfirmBody');
    try {
      const impact = await fetchCategoryMoveImpact(
        familyId,
        category.id,
        parentId,
        currentPeriodInTimeZone(familyQ.data?.timezone),
      );
      if (impact.hasOwnBudget) {
        Alert.alert(t('category.moveConfirmTitle'), t('category.moveOwnBudget'), alertOk());
        return;
      }
      if (impact.hasAffectedBudget && familyQ.data?.owner_user_id !== profileQ.data?.id) {
        Alert.alert(t('category.ownerOnlyDisable'), t('category.moveOwnerBudget'), alertOk());
        return;
      }
      if (impact.sourceBudget !== null)
        message += `\n${t('category.moveBudgetChange', { name: currentParent ? displayCategoryName(catsQ.data?.find((c) => c.id === currentParent)?.name ?? '', catsQ.data?.find((c) => c.id === currentParent)?.is_system ?? false) : displayCategoryName(category.name, category.is_system), before: formatAmount(impact.sourceUsed, ''), after: formatAmount(Math.max(0, impact.sourceUsed - impact.categoryUsed), '') })}`;
      if (impact.targetBudget !== null)
        message += `\n${t('category.moveBudgetChange', { name: displayCategoryName(catsQ.data?.find((c) => c.id === parentId)?.name ?? '', catsQ.data?.find((c) => c.id === parentId)?.is_system ?? false), before: formatAmount(impact.targetUsed, ''), after: formatAmount(impact.targetUsed + impact.categoryUsed, '') })}`;
    } catch (error) {
      Alert.alert(t('account.saveFailed'), error instanceof Error ? error.message : String(error), alertOk());
      return;
    } finally {
      setChecking(false);
    }
    Alert.alert(t('category.moveConfirmTitle'), message, [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('category.move'),
        onPress: async () => {
          try {
            const hierarchy = buildCategoryHierarchy(catsQ.data ?? [], layoutQ.data ?? []);
            const movedType = category.type === 'income' ? 'income' : 'expense';
            const parent = parentId ? (catsQ.data ?? []).find((item) => item.id === parentId) : null;
            const retainedColor = persistedCategoryColorKey(
              displayedCategoryColorKey(category.id, hierarchy, { name: category.name, type: movedType }),
            );
            await moveM.mutateAsync({ familyId, categoryId: category.id, parentId });
            if (!category.is_system) {
              const colorKey = parent
                ? placementCategoryColorKey({
                    type: movedType,
                    parent: {
                      name: parent.name,
                      type: parent.type === 'income' ? 'income' : 'expense',
                      color_key: parent.color_key,
                    },
                  })
                : retainedColor;
              await updateM.mutateAsync({ id: category.id, color_key: colorKey });
              for (const childId of hierarchy.childrenByParent.get(category.id) ?? []) {
                const child = hierarchy.byId.get(childId);
                if (!child || child.is_system || child.color_key === colorKey) continue;
                await updateM.mutateAsync({ id: childId, color_key: colorKey });
              }
            }
            onBack();
          } catch (error) {
            Alert.alert(t('account.saveFailed'), error instanceof Error ? error.message : String(error), alertOk());
          }
        },
      },
    ]);
  };
  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.flex}>
        <SheetHeader title={t('category.moveTitle')} onClose={onBack} />
        <ScrollView contentContainerStyle={[styles.content, styles.moveContent]}>
          {currentParent ? (
            <Pressable style={styles.row} onPress={() => void choose(null)}>
              <Text style={{ color: palette.textPrimary }}>{t('category.moveStandalone')}</Text>
            </Pressable>
          ) : null}
          {groups.map((group) => (
            <Pressable
              key={group.id}
              disabled={group.id === currentParent || moveM.isPending || checking}
              style={styles.row}
              onPress={() => void choose(group.id)}
            >
              <Text style={{ color: palette.textPrimary }}>{displayCategoryName(group.name, group.is_system)}</Text>
              {group.id === currentParent ? <SymbolView name="checkmark" tintColor={palette.accent} size={17} /> : null}
            </Pressable>
          ))}
          {groups.length === 0 ? <Text style={{ color: palette.textSecondary }}>{t('category.noGroups')}</Text> : null}
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

// ── 新增 / 编辑 ───────────────────────────────────────────────────────────────
function Editor({ view, onBack }: { view: Extract<ViewState, { mode: 'new' | 'edit' }>; onBack: () => void }) {
  const palette = useSheetPalette();
  useLocalePreference();
  const catColors = useCategoryColors();
  const familyQ = useMyFamily();
  const catsQ = useCategories();
  const layoutQ = useCategoryLayout();
  const createM = useCreateCategory();
  const updateM = useUpdateCategory();
  const planningQ = useIncomePlanning();
  const saveIncomeM = useSaveIncomeCategory();
  const [incomeDraft, setIncomeDraft] = useState<IncomeType | null>(null);

  const isEdit = view.mode === 'edit';
  const type: CategoryType = isEdit ? (view.category.type as CategoryType) : view.type;

  const systemIncome = isEdit && view.category.is_system && type === 'income';
  const inheritedId = isEdit ? view.category.id : view.parentId;
  const configuredType = planningQ.data?.types.find((item) => item.category_id === inheritedId)?.income_type;
  const incomeType: IncomeType =
    incomeDraft ?? (configuredType === 'active' || configuredType === 'passive' ? configuredType : 'unclassified');
  const [name, setName] = useState(isEdit ? view.category.name : '');
  const defaultIcon = type === 'expense' ? DEFAULT_EXPENSE_ICON : DEFAULT_INCOME_ICON;
  const [icon, setIcon] = useState(isEdit ? (view.category.icon ?? defaultIcon) : defaultIcon);
  const [iconGroup, setIconGroup] = useState(
    () => CATEGORY_ICON_GROUPS.find((group) => group.icons.some((item) => item === icon))?.title,
  );
  const inheritedColor = useMemo(() => {
    const hierarchy = buildCategoryHierarchy(catsQ.data ?? [], layoutQ.data ?? []);
    const parentId =
      view.mode === 'edit'
        ? (hierarchy.layoutById.get(view.category.id)?.parent_category_id ?? null)
        : (view.parentId ?? null);
    const parentCategory = parentId ? hierarchy.byId.get(parentId) : undefined;
    const parent = parentCategory
      ? {
          name: parentCategory.name,
          type: (parentCategory.type === 'income' ? 'income' : 'expense') as CategoryType,
          color_key: parentCategory.color_key,
        }
      : null;
    if (parent) return placementCategoryColorKey({ type, parent });
    if (view.mode === 'edit') {
      return persistedCategoryColorKey(categoryColorKey(view.category.name, type, view.category.color_key));
    }
    return placementCategoryColorKey({ type, parent: null });
  }, [catsQ.data, layoutQ.data, type, view]);
  const parentKnown = view.mode === 'new' || layoutQ.isSuccess;
  const editingParentId =
    view.mode === 'edit'
      ? ((layoutQ.data ?? []).find((item) => item.category_id === view.category.id)?.parent_category_id ?? null)
      : (view.parentId ?? null);
  const canChooseColor = type === 'expense' && parentKnown && !editingParentId;
  const [chosenColor, setChosenColor] = useState<CustomCategoryColorKey>(() =>
    view.mode === 'edit'
      ? persistedCategoryColorKey(categoryColorKey(view.category.name, type, view.category.color_key))
      : placementCategoryColorKey({ type: 'expense', parent: null }),
  );
  const colorKey = canChooseColor ? chosenColor : inheritedColor;

  const saving = createM.isPending || updateM.isPending || saveIncomeM.isPending;
  const trimmed = name.trim();
  const color = categorySwatchColor(catColors, colorKey);

  const handleSave = async () => {
    if (!trimmed) return;
    const parentId = isEdit
      ? ((layoutQ.data ?? []).find((item) => item.category_id === view.category.id)?.parent_category_id ?? null)
      : (view.parentId ?? null);
    // Only siblings must have distinct names; different parents may use the same name.
    const dup =
      (!isEdit || trimmed !== view.category.name) &&
      (catsQ.data ?? []).some(
        (c) =>
          c.type === type &&
          c.name === trimmed &&
          c.status === 'active' &&
          (!isEdit || c.id !== view.category.id) &&
          ((layoutQ.data ?? []).find((item) => item.category_id === c.id)?.parent_category_id ?? null) === parentId,
      );
    if (dup) {
      Alert.alert(t('category.existsTitle'), t('category.exists', { name: trimmed }), alertOk());
      return;
    }
    const persist = async (confirmed = false) => {
      if (isEdit && type === 'income' && !confirmed && incomeType !== (configuredType ?? 'unclassified')) {
        Alert.alert(t('category.incomeClassification'), t('category.incomeClassificationHistory'), [
          { text: t('common.cancel'), style: 'cancel' },
          { text: t('common.confirm'), onPress: () => void persist(true) },
        ]);
        return;
      }
      try {
        if (type === 'income') {
          const familyId = familyQ.data?.id;
          if (!familyId || !planningQ.data) throw new Error('Income configuration unavailable');
          if (!isNetworkAvailable()) throw new Error('Offline');
          await saveIncomeM.mutateAsync({
            familyId,
            categoryId: isEdit ? view.category.id : null,
            name: trimmed,
            icon,
            colorKey,
            parentId: parentId ?? null,
            isGroup: !isEdit && !!view.isGroup,
            incomeType,
            system: systemIncome,
          });
        } else if (isEdit) {
          await updateM.mutateAsync({
            id: view.category.id,
            name: trimmed,
            icon,
            ...(canChooseColor ? { color_key: colorKey } : {}),
          });
          if (canChooseColor) {
            const hierarchy = buildCategoryHierarchy(catsQ.data ?? [], layoutQ.data ?? []);
            for (const childId of hierarchy.childrenByParent.get(view.category.id) ?? []) {
              const child = hierarchy.byId.get(childId);
              if (!child || child.is_system || child.color_key === colorKey) continue;
              await updateM.mutateAsync({ id: childId, color_key: colorKey });
            }
          }
        } else {
          const fid = familyQ.data?.id;
          if (!fid) {
            Alert.alert(t('category.cannotCreate'), t('category.noFamily'), alertOk());
            return;
          }
          await createM.mutateAsync({
            family_id: fid,
            name: trimmed,
            icon,
            type,
            color_key: colorKey,
            parent_category_id: view.parentId,
            is_group: view.isGroup,
          });
        }
        onBack();
      } catch (e) {
        const code = typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined;
        if (code === '23505') {
          Alert.alert(t('category.existsTitle'), t('category.exists', { name: trimmed }), alertOk());
        } else {
          Alert.alert(
            t('account.saveFailed'),
            isLikelyNetworkError(e) ? t('category.saveNetworkError') : t('category.saveError'),
            alertOk(),
          );
        }
      }
    };
    const sameNameElsewhere =
      parentId &&
      (catsQ.data ?? []).some(
        (c) => c.type === type && c.name === trimmed && c.id !== (isEdit ? view.category.id : null),
      );
    if (sameNameElsewhere) {
      Alert.alert(t('category.existsTitle'), t('category.duplicateHint'), [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('common.save'), onPress: () => void persist() },
      ]);
    } else await persist();
  };

  const renderIconChoice = (ic: SymbolName, groupTitle: string) => {
    const active = ic === icon && groupTitle === iconGroup;
    return (
      <Pressable
        key={ic}
        accessibilityRole="radio"
        accessibilityState={{ selected: active }}
        onPress={() => {
          setIcon(ic);
          setIconGroup(groupTitle);
        }}
        style={[
          styles.iconCell,
          {
            backgroundColor: palette.base,
            borderWidth: 2,
            borderColor: active ? palette.accent : 'transparent',
          },
        ]}
      >
        <SymbolView
          name={ic}
          tintColor={active ? palette.accent : palette.textSecondary}
          size={28}
          resizeMode="scaleAspectFit"
          style={styles.iconSymbol}
        />
      </Pressable>
    );
  };

  const renderIconGrid = (icons: readonly SymbolName[], groupTitle: string) => {
    const rows: SymbolName[][] = [];
    for (let i = 0; i < icons.length; i += 6) {
      rows.push(icons.slice(i, i + 6));
    }

    return (
      <View style={styles.iconGrid}>
        {rows.map((row, index) => (
          <View key={`${row.join('-')}-${index}`} style={styles.iconRow}>
            {Array.from({ length: 6 }, (_, slotIndex) => {
              const ic = row[slotIndex];
              return (
                <View key={ic ?? `empty-${index}-${slotIndex}`} style={styles.iconSlot}>
                  {ic ? renderIconChoice(ic, groupTitle) : null}
                </View>
              );
            })}
          </View>
        ))}
      </View>
    );
  };

  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.flex}>
        {/* 显式保存型：返回 + ✓（DESIGN §9.9） */}
        <SheetHeader
          title={
            isEdit
              ? t('category.edit')
              : view.isGroup
                ? t('category.addGroup')
                : view.parentId
                  ? t('category.addChild')
                  : t('category.add')
          }
          onClose={onBack}
          onConfirm={handleSave}
          confirmDisabled={
            !trimmed || saving || !layoutQ.isSuccess || !catsQ.isSuccess || (type === 'income' && !planningQ.data)
          }
        />

        <View style={styles.editorContent}>
          <View style={[styles.identityCard, { backgroundColor: palette.card }]}>
            <View style={styles.preview}>
              <View
                accessible
                accessibilityRole="image"
                accessibilityLabel={type === 'expense' ? t('category.expenseType') : t('category.incomeType')}
                style={[styles.previewDot, { backgroundColor: color }]}
              >
                <SymbolView
                  name={icon as SymbolViewProps['name']}
                  tintColor={FixedColors.onCategory}
                  size={34}
                  resizeMode="scaleAspectFit"
                  style={styles.previewSymbol}
                />
              </View>
            </View>
            {systemIncome ? (
              <Text
                style={[
                  styles.nameInput,
                  styles.nameInputText,
                  { backgroundColor: palette.base, color: palette.textPrimary },
                ]}
              >
                {displayCategoryName(name, true)}
              </Text>
            ) : (
              <SwiftUITextField
                style={[styles.nameInput, { backgroundColor: palette.base }]}
                fontSize={17}
                color={palette.textPrimary}
                placeholder={t('category.namePlaceholder')}
                value={name}
                onChangeText={setName}
                align="center"
              />
            )}
          </View>
          {type === 'income' ? (
            <View
              style={{
                backgroundColor: palette.card,
                borderRadius: Radius.md,
                padding: Space[3],
                flexDirection: 'row',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: Space[2],
              }}
            >
              <Text style={{ color: palette.textSecondary }}>{t('category.incomeClassification')}</Text>
              <Host style={{ height: 36, flexGrow: 1, minWidth: 220 }}>
                <HStack spacing={4} modifiers={[frame({ height: 36, alignment: 'center' })]}>
                  {(['active', 'passive', 'unclassified'] as const).map((kind) => (
                    <NativeButton
                      key={kind}
                      onPress={() => setIncomeDraft(kind)}
                      modifiers={[
                        buttonStyle('bordered'),
                        controlSize('small'),
                        buttonBorderShape('capsule'),
                        tint(kind === incomeType ? palette.accent : palette.textSecondary),
                        ...(kind === incomeType ? [accessibilityAddTraits(['isSelected'])] : []),
                      ]}
                    >
                      <UIText
                        modifiers={[font({ size: 13 })]}
                      >{`${t(kind === 'active' ? 'category.incomeActive' : kind === 'passive' ? 'category.incomePassive' : 'category.incomeUnclassified')}${kind === incomeType ? ' ✓' : ''}`}</UIText>
                    </NativeButton>
                  ))}
                </HStack>
              </Host>
              {!planningQ.data && (planningQ.isError || planningQ.fetchStatus === 'paused') ? (
                <Pressable onPress={() => void planningQ.refetch()}>
                  <Text style={{ color: palette.accent }}>
                    {t('common.loadFailed')} · {t('common.retry')}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {!systemIncome ? (
            <ScrollView
              style={styles.iconScroll}
              contentContainerStyle={styles.iconScrollContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {canChooseColor ? <CategoryColorOptions value={chosenColor} onChange={setChosenColor} /> : null}
              <View style={[styles.iconPickerCard, { backgroundColor: palette.card }]}>
                {CATEGORY_ICON_GROUPS.map((group) => (
                  <View key={group.title} style={styles.iconPickerGroup}>
                    <Text style={[styles.iconGroupTitle, { color: palette.textSecondary }]}>{t(group.title)}</Text>
                    {renderIconGrid(group.icons, group.title)}
                  </View>
                ))}
              </View>
            </ScrollView>
          ) : null}
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  fixedControl: { position: 'absolute', left: 0, right: 0, zIndex: 1, paddingBottom: Space[4] },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Space[6],
    paddingTop: Space[5],
    paddingBottom: Space[4],
  },
  title: { flex: 1, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  action: { fontSize: 16 },
  segmentHost: { height: CATEGORY_SEGMENT_HEIGHT, marginTop: Space[4], marginHorizontal: Space[4] },
  content: { paddingHorizontal: Space[6], paddingTop: Space[4], paddingBottom: Space[12], gap: Space[5] },
  moveContent: { paddingTop: SHEET_CONTENT_TOP_PADDING },
  addRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    padding: Space[3],
    borderRadius: Radius.lg,
  },
  group: { gap: Space[2] },
  groupTitle: { fontSize: 13 },
  card: { borderRadius: Radius.lg, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    paddingHorizontal: Space[3],
    paddingVertical: Space[3],
  },
  iconDot: { width: 32, height: 32, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  categoryMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  rowName: { fontSize: 16, fontWeight: '500' },
  sysTag: { fontSize: 13 },
  archiveBtn: { padding: Space[1] },
  editorContent: { flex: 1, paddingTop: SHEET_CONTENT_TOP_PADDING, paddingHorizontal: Space[6], gap: Space[4] },
  identityCard: { borderRadius: Radius.lg, padding: Space[4], gap: Space[3] },
  preview: { alignItems: 'center' },
  previewDot: { width: 64, height: 64, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  nameInput: { height: 50, borderRadius: Radius.md, paddingHorizontal: Space[4] },
  nameInputText: { paddingTop: 14, textAlign: 'center' },
  iconScroll: { flex: 1 },
  iconScrollContent: { gap: Space[4], paddingBottom: Space[6] },
  iconPickerCard: { borderRadius: Radius.lg, padding: Space[3], gap: Space[4] },
  iconPickerGroup: { gap: Space[2] },
  iconGroupTitle: { fontSize: 13 },
  iconGrid: { gap: Space[2] },
  iconRow: { flexDirection: 'row', alignItems: 'center' },
  iconSlot: { flex: 1, alignItems: 'center' },
  iconCell: { width: 44, height: 44, borderRadius: Radius.full, alignItems: 'center', justifyContent: 'center' },
  iconSymbol: { width: 28, height: 28 },
  previewSymbol: { width: 34, height: 34 },
});
