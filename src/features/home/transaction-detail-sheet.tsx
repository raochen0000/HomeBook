import { useFamilyCurrency } from '@/features/family/currency-context';
/**
 * 流水详情（只读）：列表项点击后从底部升起、贴合内容高度的 bottom sheet（抓手可下拉关 / 点遮罩关）。
 * 内容短且固定，用系统 pageSheet 会在底部留大片空白；RN Modal 无 detent / 自适应高度，故自绘贴合内容
 * （与 FilterDropdown、AppleLoginSheet 同一约束，DESIGN §9.9：短内容 sheet 自绘、高/可滚动内容才用系统 pageSheet）。
 * 整个内容区域使用 UI 线程手势支持下拉关闭。
 * 编辑 / 删除走列表左滑，不在此处。RN 实现（remote 头像可直接用 expo-image）。
 */
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useEffect } from 'react';
import { Modal, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { useAllCategories, useCategoryLayout, useFamilyMembers, useMyProfile, type Transaction } from '@/api';
import { UserAvatar } from '@/components/user-avatar';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { displayCategoryName, t, useLocalePreference } from '@/i18n';
import { i18n } from '@/i18n/instance';
import { fromI18nLanguage, INTL_LOCALE } from '@/i18n/locale';
import { categoryColorKey, categorySymbol } from '@/lib/category-style';
import { buildCategoryHierarchy, categoryPath } from '@/lib/category-hierarchy';
import { clockTime, maskAmount, signForType } from '@/lib/format';
import { memberDisplayName } from '@/lib/member-name';

/** 下拉超过此位移（pt）即判定为关闭，否则弹回原位。 */
const DISMISS_THRESHOLD = 80;

function fullDate(iso: string): string {
  const d = new Date(iso);
  const loc = INTL_LOCALE[fromI18nLanguage(i18n.language)];
  return `${d.toLocaleDateString(loc, { year: 'numeric', month: 'long', day: 'numeric' })} ${clockTime(iso)}`;
}

function MemberRow({
  label,
  nickname,
  avatarNickname,
  avatarUrl,
  sub,
}: {
  label: string;
  nickname: string;
  avatarNickname: string;
  avatarUrl: string | null;
  sub?: string;
}) {
  const palette = usePalette();
  return (
    <View style={styles.field}>
      <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>{label}</Text>
      <View style={styles.member}>
        <UserAvatar avatarUrl={avatarUrl} nickname={avatarNickname} size={28} />
        <Text style={[styles.fieldValue, { color: palette.textPrimary }]}>
          {nickname}
          {sub ? <Text style={{ color: palette.textTertiary }}>{`  ${sub}`}</Text> : null}
        </Text>
      </View>
    </View>
  );
}

export function TransactionDetailSheet({
  visible,
  transaction,
  onClose,
  hidden = false,
}: {
  visible: boolean;
  transaction: Transaction | null;
  onClose: () => void;
  hidden?: boolean;
}) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <GestureHandlerRootView style={{ flex: 1 }}>
        {transaction ? <Body visible={visible} transaction={transaction} onClose={onClose} hidden={hidden} /> : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

function Body({
  visible,
  transaction: txn,
  onClose,
  hidden,
}: {
  visible: boolean;
  transaction: Transaction;
  onClose: () => void;
  hidden: boolean;
}) {
  const { formatAmount } = useFamilyCurrency();
  const palette = usePalette();
  useLocalePreference();
  const insets = useSafeAreaInsets();
  const catColors = useCategoryColors();
  const categoriesQ = useAllCategories();
  const layoutQ = useCategoryLayout();
  const membersQ = useFamilyMembers();
  const profileQ = useMyProfile();

  const { height } = useWindowDimensions();
  const translateY = useSharedValue(0);
  const startY = useSharedValue(0);
  useEffect(() => {
    if (visible) {
      cancelAnimation(translateY);
      translateY.set(0);
    }
  }, [visible, translateY]);
  const pan = Gesture.Pan()
    .activeOffsetY([-10, 10])
    .failOffsetX([-20, 20])
    .onStart(() => {
      cancelAnimation(translateY);
      startY.set(translateY.get());
    })
    .onUpdate((event) => translateY.set(Math.max(0, startY.get() + event.translationY)))
    .onEnd((event) => {
      if (translateY.get() > DISMISS_THRESHOLD || event.velocityY > 800) {
        translateY.set(
          withSpring(
            height,
            { duration: 300, dampingRatio: 1, velocity: event.velocityY, overshootClamping: true },
            (finished) => {
              if (finished) scheduleOnRN(onClose);
            },
          ),
        );
      } else {
        translateY.set(withSpring(0, { duration: 300, dampingRatio: 0.8, velocity: event.velocityY }));
      }
    })
    .onFinalize((_event, success) => {
      if (!success) translateY.set(withSpring(0));
    });
  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ translateY: translateY.get() }] }));

  const ttype = (txn.type === 'income' ? 'income' : 'expense') as 'income' | 'expense';
  const cat = (categoriesQ.data ?? []).find((c) => c.id === txn.category_id) ?? null;
  const hierarchy = buildCategoryHierarchy(categoriesQ.data ?? [], layoutQ.data ?? []);
  const path = categoryPath(
    txn.category_id,
    hierarchy,
    (category) => displayCategoryName(category.name, category.is_system),
    t('category.unspecified'),
  );
  const pathSeparator =
    path &&
    (hierarchy.layoutById.get(txn.category_id)?.is_group ||
      hierarchy.layoutById.get(txn.category_id)?.parent_category_id)
      ? path.indexOf(' / ')
      : -1;
  const members = membersQ.data ?? [];
  const myId = profileQ.data?.id;
  const memberOf = (id: string) => members.find((member) => member.id === id);
  const nameOf = (id: string) => {
    if (id === myId) return profileQ.data?.nickname ?? t('common.me');
    const member = memberOf(id);
    if (!member?.nickname) return t('common.member');
    return memberDisplayName(member.nickname, member.departed);
  };
  const avatarNameOf = (id: string) => {
    if (id === myId) return profileQ.data?.nickname ?? t('common.me');
    return memberOf(id)?.nickname || t('common.member');
  };
  const avatarOf = (id: string) =>
    members.find((m) => m.id === id)?.avatar_url ?? (id === myId ? (profileQ.data?.avatar_url ?? null) : null);

  const iconColor = catColors[categoryColorKey(cat?.name ?? '', ttype, cat?.color_key)];
  const amountColor = ttype === 'income' ? palette.income : palette.expense;
  const editedByOther = !!txn.last_editor_user_id && txn.last_editor_user_id !== txn.recorder_user_id;

  return (
    <View style={styles.backdrop}>
      {/* 上方遮罩：点击关闭 */}
      <Pressable style={styles.scrim} onPress={onClose} />
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[
            styles.sheet,
            {
              backgroundColor: palette.sheet,
              borderTopColor: palette.separator,
              paddingBottom: Math.max(insets.bottom, Space[4]),
            },
            animatedStyle,
          ]}
        >
          {/* 抓手命中区：下拉可关闭 */}
          <View style={styles.grabberArea}>
            <View style={[styles.grabber, { backgroundColor: palette.separator }]} />
          </View>

          <View style={styles.content}>
            {/* 头部：分类图标 + 名称/类型 + 金额（同一水平行） */}
            <View style={styles.head}>
              <View style={[styles.catIcon, { backgroundColor: iconColor }]}>
                <SymbolView
                  name={categorySymbol(cat?.icon ?? null, ttype) as SymbolViewProps['name']}
                  tintColor="#FFFFFF"
                  size={26}
                />
              </View>
              <View style={styles.headText}>
                <Text style={[styles.catName, { color: palette.textPrimary }]} numberOfLines={2}>
                  {pathSeparator >= 0 && path ? (
                    <>
                      <Text style={{ color: palette.textSecondary }}>{path.slice(0, pathSeparator + 3)}</Text>
                      {path.slice(pathSeparator + 3)}
                    </>
                  ) : (
                    (path ?? t('common.uncategorized'))
                  )}
                </Text>
                <Text style={[styles.typeTag, { color: palette.textSecondary }]}>
                  {ttype === 'income' ? t('record.income') : t('record.expense')}
                </Text>
              </View>
              <Text style={[styles.amount, { color: amountColor }]} numberOfLines={1}>
                {maskAmount(formatAmount(txn.amount, signForType(ttype)), hidden)}
              </Text>
            </View>

            <View style={[styles.divider, { backgroundColor: palette.separator }]} />

            {/* 字段 */}
            <View style={styles.field}>
              <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>{t('record.time')}</Text>
              <Text style={[styles.fieldValue, { color: palette.textPrimary }]}>{fullDate(txn.occurred_at)}</Text>
            </View>
            {txn.note ? (
              <View style={styles.field}>
                <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>{t('record.note')}</Text>
                <Text style={[styles.fieldValue, { color: palette.textPrimary }]}>{txn.note}</Text>
              </View>
            ) : null}
            <MemberRow
              label={t('record.recorder')}
              nickname={nameOf(txn.recorder_user_id)}
              avatarNickname={avatarNameOf(txn.recorder_user_id)}
              avatarUrl={avatarOf(txn.recorder_user_id)}
            />
            {editedByOther ? (
              <MemberRow
                label={t('record.modifier')}
                nickname={nameOf(txn.last_editor_user_id as string)}
                avatarNickname={avatarNameOf(txn.last_editor_user_id as string)}
                avatarUrl={avatarOf(txn.last_editor_user_id as string)}
                sub={t('record.modifiedAt', { time: fullDate(txn.updated_at) })}
              />
            ) : null}
            {txn.is_recurring ? (
              <View style={[styles.recurringOrigin, { borderTopColor: palette.separator }]}>
                <SymbolView
                  name={{ ios: 'clock', android: 'schedule', web: 'schedule' }}
                  size={16}
                  tintColor={palette.textSecondary}
                />
                <Text style={[styles.recurringText, { color: palette.textSecondary }]}>
                  {t('record.recurringOrigin')}
                </Text>
              </View>
            ) : null}
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  scrim: { flex: 1 },
  sheet: {
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: Space[5],
  },
  grabberArea: { alignItems: 'center', justifyContent: 'center', paddingTop: Space[2], paddingBottom: Space[1] },
  grabber: { width: 38, height: 5, borderRadius: Radius.full },
  content: { paddingTop: Space[2], gap: Space[3] },
  head: { flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  headText: { flex: 1, minWidth: 0 },
  catIcon: {
    width: 52,
    height: 52,
    borderRadius: Math.round(52 * 0.2237),
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  catName: { fontSize: 20, fontWeight: '700' },
  typeTag: { fontSize: 13, marginTop: 2 },
  amount: { fontSize: 26, fontWeight: '700', flexShrink: 0 },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: Space[1] },
  field: { gap: Space[1] },
  fieldLabel: { fontSize: 13 },
  fieldValue: { fontSize: 15, lineHeight: 21 },
  member: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  recurringOrigin: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: Space[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[2],
  },
  recurringText: { fontSize: 13, flexShrink: 1 },
});
