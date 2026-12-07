import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTransaction, type Category, type FamilyMember } from '@/api';
import { UserAvatar } from '@/components/user-avatar';
import { FixedColors, Space, useCategoryColors, usePalette } from '@/constants/design';
import { i18n, t } from '@/i18n';
import { displayedCategoryColorKey, type CategoryHierarchy } from '@/lib/category-hierarchy';
import { categorySwatchColor, categorySymbol } from '@/lib/category-style';
import { memberDisplayName } from '@/lib/member-name';
import { useReportCurrency } from './shared';

export function TransactionLoadState({ query }: { query: ReturnType<typeof useTransaction> }) {
  const palette = usePalette();
  return (
    <View accessibilityLiveRegion="polite">
      {query.isError || query.fetchStatus === 'paused' ? (
        <Pressable accessibilityRole="button" onPress={() => void query.refetch()} style={styles.loadMore}>
          <Text style={{ color: palette.accent }}>
            {t('common.loadFailed')} · {t('common.retry')}
          </Text>
        </Pressable>
      ) : query.isSuccess ? (
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('summary.entryUnavailable')}</Text>
      ) : (
        <ActivityIndicator accessibilityLabel={t('common.loading')} color={palette.accent} />
      )}
    </View>
  );
}

export function ReportTransactionRow({
  item,
  category,
  hierarchy,
  categoryName,
  member,
  type,
  timeZone,
  hidden,
  onPress,
  style,
}: {
  item: { note: string | null; occurredAt: string; amount: number };
  category: Category | null | undefined;
  hierarchy: CategoryHierarchy;
  categoryName: string;
  member: FamilyMember | undefined;
  type: 'expense' | 'income';
  timeZone?: string;
  hidden: boolean;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const colors = useCategoryColors();
  const categoryColor = categorySwatchColor(
    colors,
    displayedCategoryColorKey(category?.id, hierarchy, { name: category?.name ?? '', type }),
  );
  const memberName = member?.nickname ? memberDisplayName(member.nickname, member.departed) : t('common.member');
  const dateLabel = new Intl.DateTimeFormat(i18n.language, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(new Date(item.occurredAt));
  const amountLabel = currency(item.amount, type === 'income' ? '+' : '-', hidden);
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessible
      accessibilityLabel={[
        categoryName,
        `${t('record.recorder')}: ${memberName}`,
        dateLabel,
        item.note?.trim(),
        amountLabel,
      ]
        .filter(Boolean)
        .join('，')}
      onPress={onPress}
      disabled={!onPress}
      style={[styles.transactionRow, { borderBottomColor: palette.separator }, style]}
    >
      <View style={[styles.transactionCategoryIcon, { backgroundColor: categoryColor }]}>
        <Image
          source={`sf:${categorySymbol(category?.icon ?? null, type)}`}
          tintColor={FixedColors.onCategory}
          style={{ width: 20, height: 20 }}
        />
      </View>
      <View style={styles.flex}>
        <Text style={{ color: palette.textPrimary }} numberOfLines={1}>
          {categoryName}
        </Text>
        <View style={styles.transactionMeta}>
          <UserAvatar avatarUrl={member?.avatar_url} nickname={member?.nickname || memberName} size={20} />
          <Text style={[styles.caption, { color: palette.textSecondary, flexShrink: 1 }]}>{dateLabel}</Text>
        </View>
        {item.note?.trim() ? <Text style={[styles.caption, { color: palette.textSecondary }]}>{item.note}</Text> : null}
      </View>
      <Text style={{ color: type === 'income' ? palette.amountIncome : palette.amountExpense }}>{amountLabel}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  caption: { fontSize: 13, lineHeight: 19 },
  transactionRow: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: Space[2],
  },
  transactionCategoryIcon: { width: 40, height: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  transactionMeta: { flexDirection: 'row', alignItems: 'center', gap: Space[2] },
  loadMore: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});
