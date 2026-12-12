import { personalCategories } from '@/features/personal-ledger/model';
import { BottomSheet, Group, Host, RNHostView } from '@expo/ui/swift-ui';
import { presentationBackground, presentationDragIndicator } from '@expo/ui/swift-ui/modifiers';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useAllCategories, useCategoryLayout, useFamilyMembers, useMyProfile, type Transaction } from '@/api';
import { UserAvatar } from '@/components/user-avatar';
import { FixedColors, Space, useCategoryColors, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { displayCategoryName, t, useLocalePreference } from '@/i18n';
import { i18n } from '@/i18n/instance';
import { fromI18nLanguage, INTL_LOCALE } from '@/i18n/locale';
import { buildCategoryHierarchy, categoryPath, displayedCategoryColorKey } from '@/lib/category-hierarchy';
import { categorySwatchColor, categorySymbol } from '@/lib/category-style';
import { clockTime, maskAmount, signForType } from '@/lib/format';
import { memberDisplayName } from '@/lib/member-name';

function fullDate(iso: string, timeZone?: string): string {
  const d = new Date(iso);
  const loc = INTL_LOCALE[fromI18nLanguage(i18n.language)];
  return `${d.toLocaleDateString(loc, { year: 'numeric', month: 'long', day: 'numeric', timeZone })} ${clockTime(iso, timeZone)}`;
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
          {sub ? <Text style={{ color: palette.textHint }}>{`  ${sub}`}</Text> : null}
        </Text>
      </View>
    </View>
  );
}

export function TransactionDetailSheet({
  visible,
  transaction,
  onClose,
  failure,
  onRetry,
  hidden = false,
  personal = false,
  timeZone,
  actions,
  onDismiss,
}: {
  visible: boolean;
  transaction: Transaction | null;
  onClose: () => void;
  failure?: string;
  onRetry?: () => void;
  hidden?: boolean;
  personal?: boolean;
  timeZone?: string;
  actions?: ReactNode;
  onDismiss?: () => void;
}) {
  const palette = usePalette();
  const { height } = useWindowDimensions();
  const [dismissingTransaction, setDismissingTransaction] = useState<Transaction | null>(null);
  const displayedTransaction = visible ? transaction : (transaction ?? dismissingTransaction);

  const dismiss = () => {
    setDismissingTransaction(transaction);
    onClose();
  };

  return (
    <Host style={styles.anchor}>
      <BottomSheet
        isPresented={visible}
        fitToContents
        onIsPresentedChange={(presented) => {
          if (!presented && visible) dismiss();
        }}
        onDismiss={() => {
          setDismissingTransaction(null);
          onDismiss?.();
        }}
      >
        <Group modifiers={[presentationDragIndicator('visible'), presentationBackground(palette.sheet)]}>
          <RNHostView matchContents={{ vertical: true }}>
            <View style={styles.sheet} onAccessibilityEscape={dismiss}>
              <ScrollView style={{ maxHeight: height * 0.7 }} contentContainerStyle={styles.content}>
                {displayedTransaction ? (
                  <>
                    <Body transaction={displayedTransaction} hidden={hidden} personal={personal} timeZone={timeZone} />
                    {actions}
                  </>
                ) : failure ? (
                  <View style={styles.failure}>
                    <Text style={{ color: palette.textSecondary }}>{failure}</Text>
                    {onRetry ? (
                      <Pressable accessibilityRole="button" onPress={onRetry}>
                        <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
                      </Pressable>
                    ) : null}
                  </View>
                ) : (
                  <ActivityIndicator accessibilityLabel={t('common.loading')} color={palette.textSecondary} />
                )}
              </ScrollView>
            </View>
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}

function Body({
  transaction: txn,
  hidden,
  personal,
  timeZone,
}: {
  transaction: Transaction;
  hidden: boolean;
  personal: boolean;
  timeZone?: string;
}) {
  const { formatAmount } = useFamilyCurrency();
  const palette = usePalette();
  useLocalePreference();
  const catColors = useCategoryColors();
  const categoriesQ = useAllCategories(!personal);
  const layoutQ = useCategoryLayout(!personal);
  const membersQ = useFamilyMembers(!personal);
  const profileQ = useMyProfile(!personal);

  const ttype = (txn.type === 'income' ? 'income' : 'expense') as 'income' | 'expense';
  const categories = personal ? personalCategories : (categoriesQ.data ?? []);
  const cat = categories.find((c) => c.id === txn.category_id) ?? null;
  const hierarchy = buildCategoryHierarchy(categories, personal ? [] : (layoutQ.data ?? []));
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

  const iconColor = categorySwatchColor(
    catColors,
    displayedCategoryColorKey(txn.category_id, hierarchy, { name: cat?.name ?? '', type: ttype }),
  );
  const amountColor = ttype === 'income' ? palette.amountIncome : palette.amountExpense;
  const editorId = txn.last_editor_user_id !== txn.recorder_user_id ? txn.last_editor_user_id : null;

  return (
    <>
      {/* 头部：分类图标 + 名称/类型 + 金额（同一水平行） */}
      <View style={styles.head}>
        <View style={[styles.catIcon, { backgroundColor: iconColor }]}>
          <SymbolView
            name={categorySymbol(cat?.icon ?? null, ttype) as SymbolViewProps['name']}
            tintColor={FixedColors.onCategory}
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
        <Text style={[styles.fieldValue, { color: palette.textPrimary }]}>{fullDate(txn.occurred_at, timeZone)}</Text>
      </View>
      {txn.note ? (
        <View style={styles.field}>
          <Text style={[styles.fieldLabel, { color: palette.textSecondary }]}>{t('record.note')}</Text>
          <Text style={[styles.fieldValue, { color: palette.textPrimary }]}>{txn.note}</Text>
        </View>
      ) : null}
      {!personal ? (
        <MemberRow
          label={t('record.recorder')}
          nickname={nameOf(txn.recorder_user_id)}
          avatarNickname={avatarNameOf(txn.recorder_user_id)}
          avatarUrl={avatarOf(txn.recorder_user_id)}
        />
      ) : null}
      {editorId ? (
        <MemberRow
          label={t('record.modifier')}
          nickname={nameOf(editorId)}
          avatarNickname={avatarNameOf(editorId)}
          avatarUrl={avatarOf(editorId)}
          sub={t('record.modifiedAt', { time: fullDate(txn.updated_at, timeZone) })}
        />
      ) : null}
      {txn.is_recurring ? (
        <View style={[styles.recurringOrigin, { borderTopColor: palette.separator }]}>
          <SymbolView name="clock" size={16} tintColor={palette.textSecondary} />
          <Text style={[styles.recurringText, { color: palette.textSecondary }]}>{t('record.recurringOrigin')}</Text>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', width: 0, height: 0 },
  sheet: { paddingHorizontal: Space[5], paddingTop: Space[4] },
  failure: { alignItems: 'center', gap: Space[2] },
  content: { paddingTop: Space[4], paddingBottom: Space[4], gap: Space[3] },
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
