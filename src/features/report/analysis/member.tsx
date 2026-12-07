import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { type Category, type ReportAnalytics } from '@/api';
import { UserAvatar } from '@/components/user-avatar';
import { Radius, Space, useCategoryColors, usePalette } from '@/constants/design';
import { displayCategoryName, t } from '@/i18n';
import { categoryColorKey, categorySwatchColor } from '@/lib/category-style';
import { memberDisplayName } from '@/lib/member-name';
import { SectionCard, useReportCurrency } from './shared';

function MemberAmountBar({
  value,
  max,
  metric,
  hidden,
}: {
  value: number;
  max: number;
  metric: 'income' | 'expense';
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const [width, setWidth] = useState(0);
  const [labelWidth, setLabelWidth] = useState(0);
  const fitsFill = labelWidth > 0 && (width * value) / max >= labelWidth + 8;
  const color = metric === 'income' ? palette.amountIncome : palette.amountExpense;
  const label = currency(value, metric === 'income' ? '+' : '-', hidden);
  return (
    <View
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={[styles.contributionTrack, { backgroundColor: palette.base }]}
    >
      <Text
        onLayout={(event) => setLabelWidth(event.nativeEvent.layout.width)}
        style={[
          styles.contributionAmount,
          {
            color: fitsFill ? palette.chart.onSeries : color,
            marginRight: fitsFill ? width * (1 - value / max) : 0,
            zIndex: fitsFill ? 1 : 0,
          },
        ]}
      >
        {label}
      </Text>
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.contributionFill, { backgroundColor: color, width: `${(value / max) * 100}%` }]}
      >
        {!fitsFill ? (
          <View style={[styles.contributionOverlay, { width }]}>
            <Text style={[styles.contributionAmount, { color: palette.chart.onSeries }]}>{label}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function MemberAnalysis({
  expenseAnalytics,
  incomeAnalytics,
  members,
  categories,
  hidden,
}: {
  expenseAnalytics: ReportAnalytics;
  incomeAnalytics: ReportAnalytics;
  members: { id: string; nickname: string; departed: boolean; avatarUrl: string | null }[];
  categories: Category[];
  hidden: boolean;
}) {
  const currency = useReportCurrency();
  const palette = usePalette();
  const colors = useCategoryColors();
  const membersById = new Map(members.map((member) => [member.id, member]));
  const expenseById = new Map(expenseAnalytics.members.map((member) => [member.userId, member]));
  const incomeById = new Map(incomeAnalytics.members.map((member) => [member.userId, member.incomeAmount]));
  const categoriesById = new Map(categories.map((category) => [category.id, category]));
  const preferenceByMember = new Map<string, { name: string; amount: number; color: string }>();
  for (const item of expenseAnalytics.memberCategories) {
    const category = categoriesById.get(item.categoryId);
    const current = preferenceByMember.get(item.userId);
    if (current && current.amount >= item.amount) continue;
    preferenceByMember.set(item.userId, {
      name: category ? displayCategoryName(category.name, category.is_system) : t('common.uncategorized'),
      amount: item.amount,
      color: categorySwatchColor(colors, categoryColorKey(category?.name ?? '', 'expense', category?.color_key)),
    });
  }
  const memberIds = Array.from(
    new Set([...members.map((member) => member.id), ...expenseById.keys(), ...incomeById.keys()]),
  );
  const rows = memberIds
    .map((id) => ({
      id,
      name: memberDisplayName(
        membersById.get(id)?.nickname ?? t('common.member'),
        membersById.get(id)?.departed ?? false,
      ),
      avatarUrl: membersById.get(id)?.avatarUrl ?? null,
      nickname: membersById.get(id)?.nickname ?? t('common.member'),
      count: expenseById.get(id)?.count ?? 0,
      expense: expenseById.get(id)?.expenseAmount ?? 0,
      income: incomeById.get(id) ?? 0,
      preference: preferenceByMember.get(id) ?? null,
    }))
    .sort((a, b) => b.count - a.count || b.expense - a.expense);
  const maxCount = Math.max(1, ...rows.map((row) => row.count));
  const maxAmount = Math.max(1, ...rows.flatMap((row) => [row.income, row.expense]));

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.participation')}</Text>
        <Text style={[styles.heroAmount, { color: palette.accent }]}>
          {hidden ? '****' : t('report.countWithUnit', { count: expenseAnalytics.summary.transactionCount })}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.memberScopeHint')}</Text>
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.participation')}</Text>
        {rows.length === 0 ? (
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        ) : (
          rows.map((row) => (
            <View
              key={row.id}
              style={styles.memberRow}
              accessible
              accessibilityLabel={`${row.name} · ${hidden ? '****' : t('report.countWithUnit', { count: row.count })}`}
            >
              <UserAvatar avatarUrl={row.avatarUrl} nickname={row.nickname} size={32} />
              <View style={[styles.barTrack, { backgroundColor: palette.base }]}>
                <View
                  style={[
                    styles.barFill,
                    { backgroundColor: palette.accent, width: `${Math.max(5, (row.count / maxCount) * 100)}%` },
                  ]}
                />
              </View>
              <Text style={[styles.memberAmount, { color: palette.textPrimary }]}>
                {hidden ? '****' : t('report.countWithUnit', { count: row.count })}
              </Text>
            </View>
          ))
        )}
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.contribution')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.incomeSlashExpense')}</Text>
        {rows.map((row) => (
          <View
            key={row.id}
            style={styles.contributionRow}
            accessible
            accessibilityLabel={`${row.name} · ${t('record.income')} ${currency(row.income, '+', hidden)} · ${t('record.expense')} ${currency(row.expense, '-', hidden)}`}
          >
            <UserAvatar avatarUrl={row.avatarUrl} nickname={row.nickname} size={32} />
            <View style={styles.contributionBars}>
              {(['income', 'expense'] as const).map((metric) => (
                <MemberAmountBar key={metric} value={row[metric]} max={maxAmount} metric={metric} hidden={hidden} />
              ))}
            </View>
          </View>
        ))}
      </SectionCard>
      <SectionCard>
        <Text style={[styles.cardTitle, { color: palette.textPrimary }]}>{t('report.expensePref')}</Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.topCategoryShort')}</Text>
        {rows.some((row) => row.preference) ? (
          rows
            .filter((row) => row.preference)
            .map((row) => (
              <View
                key={row.id}
                style={styles.preferenceRow}
                accessible
                accessibilityLabel={`${row.name} · ${row.preference?.name ?? ''} · ${currency(row.preference?.amount ?? 0, '-', hidden)}`}
              >
                <UserAvatar avatarUrl={row.avatarUrl} nickname={row.nickname} size={32} />
                <View style={styles.preferenceCategory}>
                  <View style={[styles.colorDot, { backgroundColor: row.preference?.color ?? palette.textHint }]} />
                  <Text style={[styles.flex, { color: palette.textPrimary }]} numberOfLines={1}>
                    {row.preference?.name}
                  </Text>
                </View>
                <Text style={[styles.memberAmount, { color: row.preference?.color ?? palette.expense }]}>
                  {currency(row.preference?.amount ?? 0, '-', hidden)}
                </Text>
              </View>
            ))
        ) : (
          <Text style={{ color: palette.textSecondary }}>{t('report.emptyTopicExpense')}</Text>
        )}
      </SectionCard>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  eyebrow: { fontSize: 13, lineHeight: 18 },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  colorDot: { width: 9, height: 9, borderRadius: Radius.full },
  memberRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 48 },
  memberAmount: { minWidth: 78, textAlign: 'right', fontSize: 12, fontVariant: ['tabular-nums'] },
  barTrack: { flex: 1, height: 8, borderRadius: Radius.full, overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: Radius.full },
  contributionRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 56 },
  contributionBars: { flex: 1, minWidth: 0, gap: Space[2] },
  contributionTrack: {
    minHeight: 24,
    borderRadius: Radius.sm,
    overflow: 'hidden',
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  contributionFill: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: Radius.sm, overflow: 'hidden' },
  contributionOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    alignItems: 'flex-end',
    justifyContent: 'center',
    paddingHorizontal: 4,
    paddingVertical: 2,
  },
  contributionAmount: {
    fontSize: 12,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 4,
    fontWeight: '500',
    maxWidth: '100%',
    textAlign: 'right',
  },
  preferenceRow: { flexDirection: 'row', alignItems: 'center', gap: Space[3], minHeight: 44 },
  preferenceCategory: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Space[2] },
});
