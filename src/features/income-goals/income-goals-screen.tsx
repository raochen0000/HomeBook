import { onlineManager } from '@tanstack/react-query';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useIncomePlanning, useMyFamily, useSaveIncomeTarget, type IncomeTarget } from '@/api';
import { Radius, Space, useSheetPalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { CacheInlineNotice, hasSettledRefreshFailure } from '@/features/sync/cache-inline-notice';
import { t, useLocalePreference } from '@/i18n';
import { effectiveIncomeTarget } from '@/lib/income-planning';
import { isNetworkAvailable } from '@/lib/query-network';

import { IncomeGoalEditorSheet, type IncomeGoalEditorSnapshot } from './editor-sheet';
import { useGoalPeriods } from './use-goal-periods';

function GoalRow({
  title,
  sub,
  record,
  onPress,
}: {
  title: string;
  sub: string;
  record: IncomeTarget | null;
  onPress: () => void;
}) {
  const palette = useSheetPalette();
  const { formatAmount } = useFamilyCurrency();
  const value = record?.amount ? formatAmount(record.amount, '') : t('settings.notSet');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('report.incomeGoalSettingsA11y', { title, value, sub })}
      onPress={onPress}
      style={({ pressed }) => [styles.goalRow, { backgroundColor: pressed ? palette.pressed : palette.card }]}
    >
      <View style={styles.goalContent}>
        <Text style={[styles.goalTitle, { color: palette.textPrimary }]}>{title}</Text>
        <Text style={[styles.goalAmount, { color: palette.textPrimary }]}>{value}</Text>
        <Text style={{ color: palette.textSecondary }}>{sub}</Text>
      </View>
      <Text style={{ color: palette.accent }}>{record?.amount ? t('common.edit') : t('report.incomeGoalSet')}</Text>
      <SymbolView name="chevron.right" size={14} tintColor={palette.textSecondary} />
    </Pressable>
  );
}

export function IncomeGoalsScreen() {
  const palette = useSheetPalette();
  useLocalePreference();
  const family = useMyFamily();
  const { formatAmount } = useFamilyCurrency();
  const planning = useIncomePlanning();
  const save = useSaveIncomeTarget();
  const periods = useGoalPeriods(family.data?.timezone);
  const [snapshot, setSnapshot] = useState<IncomeGoalEditorSnapshot | null>(null);
  const [visible, setVisible] = useState(false);
  const [dismissing, setDismissing] = useState(false);
  const targets = planning.data?.targets ?? [];
  const month = effectiveIncomeTarget(targets, 'month', periods.monthStart);
  const nextMonth = effectiveIncomeTarget(targets, 'month', periods.nextMonthStart);
  const year = effectiveIncomeTarget(targets, 'year', periods.yearStart);
  const latest = snapshot ? effectiveIncomeTarget(targets, snapshot.period, snapshot.periodStart) : null;
  const latestNext =
    snapshot?.period === 'month' ? effectiveIncomeTarget(targets, 'month', snapshot.nextMonthStart) : null;

  const open = (period: 'month' | 'year') => {
    if (!family.data || !planning.data || visible || dismissing) return;
    setSnapshot({
      familyId: family.data.id,
      period,
      periodStart: period === 'month' ? periods.monthStart : periods.yearStart,
      nextMonthStart: periods.nextMonthStart,
      expected: period === 'month' ? month : year,
      nextExpected: period === 'month' ? nextMonth : null,
    });
    setVisible(true);
  };
  const missing = !planning.data;
  const failed = missing && (planning.isError || planning.fetchStatus === 'paused' || family.isError);
  const scheduled =
    nextMonth?.period_start === periods.nextMonthStart &&
    (nextMonth.amount !== month?.amount || nextMonth.continues !== month?.continues);
  return (
    <View style={[styles.root, { backgroundColor: palette.base }]}>
      <SafeAreaView edges={['left', 'right']} style={styles.root}>
        {missing ? (
          <View style={styles.center}>
            {failed ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void family.refetch();
                  void planning.refetch();
                }}
              >
                <Text style={{ color: palette.accent }}>
                  {t(isNetworkAvailable() ? 'common.loadFailed' : 'common.noCachedData')} · {t('common.retry')}
                </Text>
              </Pressable>
            ) : (
              <ActivityIndicator accessibilityLabel={t('common.loading')} color={palette.accent} />
            )}
          </View>
        ) : (
          <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.content}>
            <CacheInlineNotice
              failed={hasSettledRefreshFailure([planning, family])}
              updatedAt={planning.dataUpdatedAt}
            />
            <Text style={{ color: palette.textSecondary }}>{t('report.incomeGoalSharedHint')}</Text>
            <GoalRow
              title={t('report.monthlyIncomeTarget')}
              sub={
                month?.amount
                  ? t(month.continues ? 'report.incomeGoalRepeatsDescription' : 'report.incomeGoalOnceDescription')
                  : t('report.incomeGoalNoTargetHint')
              }
              record={month}
              onPress={() => open('month')}
            />
            {scheduled ? (
              <Text style={{ color: palette.textSecondary }}>
                {t('report.incomeGoalNextExisting', {
                  amount: nextMonth?.amount ? formatAmount(nextMonth.amount, '') : t('common.none'),
                })}
              </Text>
            ) : null}
            <GoalRow
              title={t('report.annualIncomeTarget')}
              sub={t('report.incomeGoalYearLabel', { year: periods.year })}
              record={year}
              onPress={() => open('year')}
            />
          </ScrollView>
        )}
      </SafeAreaView>
      <IncomeGoalEditorSheet
        visible={visible && snapshot?.familyId === family.data?.id}
        snapshot={snapshot}
        latest={latest}
        latestNext={latestNext}
        pending={save.isPending}
        onClose={() => {
          setDismissing(true);
          setVisible(false);
        }}
        onDismiss={() => {
          setVisible(false);
          setSnapshot(null);
          setDismissing(false);
        }}
        onSave={async (amount, continues, expected, next) => {
          if (!snapshot || family.data?.id !== snapshot.familyId || !isNetworkAvailable() || !onlineManager.isOnline())
            throw new Error('Offline or family changed');
          if (
            (snapshot.period === 'month' && periods.monthStart !== snapshot.periodStart) ||
            (snapshot.period === 'year' && periods.yearStart !== snapshot.periodStart)
          )
            throw new Error('Period changed');
          await save.mutateAsync({
            familyId: snapshot.familyId,
            periodType: snapshot.period,
            periodStart: next ? snapshot.nextMonthStart : snapshot.periodStart,
            amount,
            continues,
            expected,
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: Space[5] },
  content: { padding: Space[4], gap: Space[4], paddingBottom: Space[12] },
  goalRow: {
    borderRadius: Radius.lg,
    padding: Space[4],
    minHeight: 112,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
  },
  goalContent: { flex: 1, gap: Space[2] },
  goalTitle: { fontSize: 16, fontWeight: '600' },
  goalAmount: { fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
