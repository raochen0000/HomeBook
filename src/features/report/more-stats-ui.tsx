import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius, Space, usePalette } from '@/constants/design';
import { t } from '@/i18n';
import { buildExpensePeriodStats, type ExpenseDay } from './more-stats';

type Range = { start: Date; end: Date };
type Palette = ReturnType<typeof usePalette>;
type Props = { days: ExpenseDay[]; range: Range; today: Date; hidden: boolean };

function periodLabel(range: Range) {
  const end = new Date(range.end);
  end.setDate(end.getDate() - 1);
  const label = (d: Date) => `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  return `${label(range.start)} – ${label(end)}`;
}
export function MoreStatsEntryCard({
  days,
  range,
  today,
  palette,
  onPress,
}: Props & { palette: Palette; onPress: () => void }) {
  const stats = useMemo(() => buildExpensePeriodStats(days, range, today), [days, range, today]);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.entry, { backgroundColor: palette.card, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={[styles.icon, { backgroundColor: palette.cardPill }]}>
        <SymbolView name="calendar.badge.clock" tintColor={palette.accent} size={22} />
      </View>
      <View style={styles.flex}>
        <Text style={[styles.title, { color: palette.textPrimary }]}>{t('report.moreStats')}</Text>
        <Text style={[styles.meta, { color: palette.textSecondary }]}>{periodLabel(range)}</Text>
        <Text style={[styles.meta, { color: palette.textSecondary }]}>
          {t('report.expenseDays', { count: stats.recordedDays })}
        </Text>
      </View>
      <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={16} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  entry: { flexDirection: 'row', alignItems: 'center', gap: Space[3], borderRadius: Radius.lg, padding: Space[4] },
  icon: { width: 44, height: 44, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 17, fontWeight: '600' },
  meta: { fontSize: 13, lineHeight: 19 },
});
