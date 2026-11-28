import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Radius, Space, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { ReportCardHeader } from '@/features/report/presentation';
import { t } from '@/i18n';
import { maskAmount } from '@/lib/format';

export function IncomeTargetCard({
  income,
  target,
  period,
  palette,
  hidden,
  editable,
  noFamily,
  onFamily,
  loading,
  error,
  stale,
  onRetry,
  onOpen,
}: {
  income: number;
  target: number | null;
  period: 'month' | 'year' | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  editable: boolean;
  noFamily: boolean;
  onFamily: () => void;
  loading: boolean;
  error: boolean;
  stale: boolean;
  onRetry: () => void;
  onOpen: () => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const pct = target && target > 0 ? Math.round((income / target) * 100) : 0;
  return (
    <View style={[styles.card, { backgroundColor: palette.card }]}>
      <View style={styles.row}>
        <ReportCardHeader title={t('report.familyIncomeTarget')} />
      </View>
      {stale && <Text style={{ color: palette.textSecondary }}>{t('common.cachedStatus')}</Text>}
      {noFamily ? (
        <Pressable onPress={onFamily} accessibilityRole="button">
          <Text style={{ color: palette.accent }}>{t('category.noFamily')}</Text>
        </Pressable>
      ) : !period ? (
        <Text style={{ color: palette.textSecondary }}>{t('report.incomeGoalPeriodHint')}</Text>
      ) : loading ? (
        <ActivityIndicator color={palette.accent} />
      ) : error ? (
        <Pressable onPress={onRetry} accessibilityRole="button">
          <Text style={{ color: palette.accent }}>
            {t('common.loadFailed')} · {t('common.retry')}
          </Text>
        </Pressable>
      ) : !target ? (
        <View style={styles.row}>
          <Text style={{ color: palette.textSecondary }}>{t('report.noIncomeTarget')}</Text>
          {editable ? (
            <Pressable
              onPress={onOpen}
              accessibilityRole="button"
              accessibilityLabel={t('report.incomeGoalOpenSettings')}
              style={styles.action}
            >
              <Text style={{ color: palette.accent }}>{t('report.incomeGoalSet')}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : (
        <>
          <Text style={{ color: palette.textSecondary }}>
            {t(period === 'month' ? 'report.monthlyIncomeTarget' : 'report.annualIncomeTarget')}
          </Text>
          <Text style={[styles.amount, { color: palette.textPrimary }]}>
            {maskAmount(formatAmount(income, ''), hidden)}{' '}
            <Text style={[styles.target, { color: palette.textSecondary }]}>
              / {maskAmount(formatAmount(target, ''), hidden)}
            </Text>
          </Text>
          {!hidden && (
            <View style={styles.row}>
              <View style={[styles.track, { backgroundColor: palette.controlTrack }]}>
                <View style={[styles.fill, { width: `${Math.min(100, pct)}%`, backgroundColor: palette.income }]} />
              </View>
              <Text style={{ color: palette.income }}>{pct}%</Text>
            </View>
          )}
          {!hidden && (
            <Text style={{ color: palette.textSecondary }}>
              {income > target
                ? t('report.incomeGoalExceeded', { amount: formatAmount(income - target, '') })
                : income === target
                  ? t('report.incomeGoalReached')
                  : t('report.incomeGoalRemaining', { amount: formatAmount(target - income, '') })}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4], gap: Space[3] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  action: { minHeight: 44, justifyContent: 'center' },
  amount: { fontSize: 26, fontWeight: '700' },
  target: { fontSize: 18, fontWeight: '400' },
  track: { flex: 1, height: 8, borderRadius: 4, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 4 },
});
