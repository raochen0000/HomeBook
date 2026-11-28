import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { useAccountingPrefs, useIncomePlanning, type IncomeTarget } from '@/api';
import { Radius, Space, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { t } from '@/i18n';
import { effectiveIncomeTarget, sumOrdinaryIncome } from '@/lib/income-planning';
import type { AmountParts } from '@/lib/format';
import { useNetworkAvailable } from '@/lib/query-network';

import { useGoalIncome } from './use-goal-income';
import { useGoalPeriods } from './use-goal-periods';

function compactGoalAmount(parts: AmountParts | null): string {
  return parts ? `${parts.currency}${parts.integer}${parts.decimal === '00' ? '' : `.${parts.decimal}`}` : '—';
}

function GoalProgress({
  title,
  target,
  income,
  hidden,
  loading,
  onWrap,
}: {
  title: string;
  target: IncomeTarget | null;
  income: number | undefined;
  hidden: boolean;
  loading: boolean;
  onWrap: () => void;
}) {
  const palette = usePalette();
  const { amountParts } = useFamilyCurrency();
  const amount = target?.amount ?? 0;
  const pct = amount > 0 && income !== undefined ? Math.round((income / amount) * 100) : 0;
  const valueText =
    amount > 0 && income !== undefined
      ? `${compactGoalAmount(amountParts(income, ''))} / ${compactGoalAmount(amountParts(amount, ''))}`
      : t('settings.notSet');
  const label = hidden
    ? `${title}, ${t('report.amountHidden')}`
    : `${title}, ${valueText}${amount > 0 ? `, ${pct}%` : ''}`;
  return (
    <View style={styles.goal} accessible accessibilityLabel={label}>
      <View style={styles.goalHeading}>
        <Text
          onTextLayout={(event) => {
            if (event.nativeEvent.lines.length > 1) onWrap();
          }}
          style={[styles.goalTitle, { color: palette.textSecondary }]}
        >
          {title}
        </Text>
        {!hidden && amount > 0 && income !== undefined ? (
          <Text
            onTextLayout={(event) => {
              if (event.nativeEvent.lines.length > 1) onWrap();
            }}
            style={[styles.percent, { color: palette.textPrimary }]}
          >
            {pct}%
          </Text>
        ) : null}
      </View>
      {loading && amount > 0 ? (
        <ActivityIndicator color={palette.textSecondary} />
      ) : (
        <View style={[styles.track, { backgroundColor: palette.controlTrack }]}>
          {!hidden && amount > 0 && income !== undefined ? (
            <View
              style={[
                styles.fill,
                { width: `${Math.max(0, Math.min(100, pct))}%`, backgroundColor: palette.state.success.iconBg },
              ]}
            />
          ) : null}
          <Text
            onTextLayout={(event) => {
              if (event.nativeEvent.lines.length > 1) onWrap();
            }}
            style={[styles.trackText, { color: palette.textPrimary }]}
          >
            {hidden && amount > 0 ? '•••• / ••••' : valueText}
          </Text>
        </View>
      )}
    </View>
  );
}

export function FamilyGoalCard({
  familyId,
  timeZone,
  onPress,
}: {
  familyId: string;
  timeZone: string;
  onPress: () => void;
}) {
  const palette = usePalette();
  const { width, fontScale } = useWindowDimensions();
  const [cardWidth, setCardWidth] = useState(0);
  const [wrapped, setWrapped] = useState('');
  const online = useNetworkAvailable();
  const prefs = useAccountingPrefs();
  const planning = useIncomePlanning();
  const periods = useGoalPeriods(timeZone);
  const targets = planning.data?.targets ?? [];
  const month = effectiveIncomeTarget(targets, 'month', periods.monthStart);
  const year = effectiveIncomeTarget(targets, 'year', periods.yearStart);
  const hasGoal = (month?.amount ?? 0) > 0 || (year?.amount ?? 0) > 0;
  const income = useGoalIncome({ familyId, ...periods, enabled: !!planning.data && hasGoal });
  const missingPlanning = !planning.data;
  const missingIncome = hasGoal && !income.data;
  const waiting = missingPlanning || missingIncome;
  const failed =
    (missingPlanning && (planning.isError || planning.fetchStatus === 'paused')) ||
    (missingIncome && (income.isError || income.fetchStatus === 'paused'));
  const hidden = prefs.data ? prefs.data.amount_privacy : true;
  const stale = (!online || planning.isError || (hasGoal && income.isError)) && !waiting;
  const monthIncome = income.data ? sumOrdinaryIncome(income.data.days, periods.monthStart, periods.end) : undefined;
  const yearIncome = income.data ? sumOrdinaryIncome(income.data.days, periods.yearStart, periods.end) : undefined;
  const { formatAmount, amountParts } = useFamilyCurrency();
  // Protect full amounts at larger font sizes and in currencies with long symbols.
  const longest = hidden
    ? 0
    : Math.max(
        monthIncome === undefined || !month?.amount
          ? 0
          : `${compactGoalAmount(amountParts(monthIncome, ''))} / ${compactGoalAmount(amountParts(month.amount, ''))}`
              .length,
        yearIncome === undefined || !year?.amount
          ? 0
          : `${compactGoalAmount(amountParts(yearIncome, ''))} / ${compactGoalAmount(amountParts(year.amount, ''))}`
              .length,
      );
  const describeGoal = (title: string, target: IncomeTarget | null, actual: number | undefined) => {
    if (!target?.amount) return `${title}, ${t('settings.notSet')}`;
    if (hidden || actual === undefined) return `${title}, ${t(hidden ? 'report.amountHidden' : 'common.loading')}`;
    return t('report.incomeGoalOverviewA11y', {
      title,
      income: formatAmount(actual, ''),
      target: formatAmount(target.amount, ''),
      percent: Math.round((actual / target.amount) * 100),
    });
  };
  const accessibility = waiting
    ? `${t('report.familyIncomeTarget')}, ${t(failed ? 'common.loadFailed' : 'common.loading')}`
    : `${t('report.familyIncomeTarget')}. ${describeGoal(t('report.monthlyIncomeTarget'), month, monthIncome)}. ${describeGoal(t('report.annualIncomeTarget'), year, yearIncome)}${stale ? `. ${t('common.cachedStatus')}` : ''}`;
  const layoutKey = `${width}:${cardWidth}:${fontScale}:${longest}`;
  const singleColumn =
    wrapped === layoutKey ||
    fontScale > 1.2 ||
    longest * 6.5 * fontScale + 20 > ((cardWidth || width - Space[4] * 2) - Space[4] * 2 - Space[3] * 2) / 2;
  const onWrap = () => {
    if (!singleColumn) setWrapped(layoutKey);
  };
  return (
    <View
      onLayout={(event) => setCardWidth(event.nativeEvent.layout.width)}
      style={[styles.card, { backgroundColor: palette.card }]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibility}
        accessibilityHint={t('report.incomeGoalOpenSettings')}
        onPress={onPress}
        style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
      >
        <View style={styles.header}>
          <Text style={[styles.title, { color: palette.textPrimary }]}>{t('report.familyIncomeTarget')}</Text>
          <SymbolView name="chevron.right" size={14} tintColor={palette.textSecondary} />
        </View>
        {stale ? <Text style={{ color: palette.textSecondary }}>{t('common.cachedStatus')}</Text> : null}
        {waiting && !failed ? (
          <ActivityIndicator accessibilityLabel={t('common.loading')} color={palette.textSecondary} />
        ) : failed ? (
          <Text style={{ color: palette.textSecondary }}>
            {t(!online ? 'common.noCachedData' : 'common.loadFailed')}
          </Text>
        ) : (
          <View style={[styles.goals, singleColumn && styles.goalsStack]}>
            <GoalProgress
              title={t('report.monthlyGoalShort')}
              target={month}
              income={monthIncome}
              hidden={hidden}
              loading={waiting}
              onWrap={onWrap}
            />
            <View
              style={
                singleColumn
                  ? [styles.horizontalDivider, { backgroundColor: palette.separator }]
                  : [styles.verticalDivider, { backgroundColor: palette.separator }]
              }
            />
            <GoalProgress
              title={t('report.annualGoalShort')}
              target={year}
              income={yearIncome}
              hidden={hidden}
              loading={waiting}
              onWrap={onWrap}
            />
          </View>
        )}
      </Pressable>
      {failed ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void planning.refetch();
            if (hasGoal) void income.refetch();
          }}
        >
          <Text style={{ color: palette.accent }}>{t('common.retry')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4], gap: Space[3] },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space[3],
    marginBottom: Space[4],
  },
  title: { fontSize: 17, fontWeight: '600', flexShrink: 1 },
  goals: { flexDirection: 'row', gap: Space[3], alignItems: 'stretch' },
  goalsStack: { flexDirection: 'column' },
  goal: { flex: 1, gap: Space[2], minWidth: 0 },
  goalHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Space[1] },
  goalTitle: { fontSize: 14, lineHeight: 20, flexShrink: 1 },
  percent: { fontSize: 14, lineHeight: 20, fontWeight: '600', flexShrink: 1, textAlign: 'right' },
  track: { minHeight: 32, borderRadius: Radius.full, justifyContent: 'center', overflow: 'hidden' },
  fill: { position: 'absolute', left: 0, top: 0, bottom: 0 },
  trackText: {
    paddingHorizontal: Space[2],
    paddingVertical: Space[1],
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  verticalDivider: { width: StyleSheet.hairlineWidth },
  horizontalDivider: { height: StyleSheet.hairlineWidth },
});
