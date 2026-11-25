import { PageSheet } from '@/components/page-sheet';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette, useSheetPalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { useCurrencyDraft } from '@/features/family/use-currency-draft';
import { Donut } from '@/features/report/donut';
import { ReportCardHeader, ReportDetailText } from '@/features/report/presentation';
import { t } from '@/i18n';
import { maskAmount } from '@/lib/format';
import { type Dimension } from '@/lib/report';
import { SymbolView } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { IncomeTargets } from './types';

export const DEFAULT_INCOME_TARGETS: IncomeTargets = { annual: 0, custom: 0, activeRatio: 70 };

function centsToYuanText(value: number): string {
  return value > 0 ? String(Math.round(value / 100)) : '';
}

function yuanTextToCents(text: string): number {
  const n = Number(text.replace(/[^\d.]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n * 100);
}

export function IncomeTargetCard({
  income,
  activeIncome,
  passiveIncome,
  target,
  targets,
  dimension,
  projected,
  palette,
  hidden,
  onOpen,
}: {
  income: number;
  activeIncome: number;
  passiveIncome: number;
  target: number;
  targets: IncomeTargets;
  dimension: Dimension;
  projected: number | null;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onOpen: () => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const progress = target > 0 ? Math.min(1, income / target) : 0;
  const activeTarget = target > 0 ? Math.round(target * (targets.activeRatio / 100)) : 0;
  const passiveTarget = Math.max(0, target - activeTarget);
  const projectedText = projected == null ? t('report.noForecast') : maskAmount(formatAmount(projected, ''), hidden);
  const targetLabel = dimension === 'year' ? t('report.annualIncomeTarget') : t('report.customIncomeTarget');
  const progressPct = Math.round(progress * 100);
  const targetText = maskAmount(formatAmount(target, ''), hidden);

  return (
    <View
      style={[styles.card, styles.incomeTargetCard, { backgroundColor: palette.card }]}
      accessibilityLabel={t('report.incomeTargetA11y', {
        label: targetLabel,
        amount: maskAmount(formatAmount(income, ''), hidden),
      })}
    >
      <ReportCardHeader
        title={t('report.familyIncomeTarget')}
        details={<ReportDetailText>{t('report.incomeGoalScopeHint')}</ReportDetailText>}
      />
      <Pressable
        accessibilityRole="button"
        onPress={onOpen}
        style={({ pressed }) => [styles.compactStats, { opacity: pressed ? 0.65 : 1 }]}
      >
        <Text style={{ color: palette.accent }}>{targetLabel}</Text>
        <SymbolView name="chevron.right" size={13} tintColor={palette.textSecondary} />
      </Pressable>
      {target <= 0 ? (
        <View style={[styles.incomeTargetEmpty, { backgroundColor: palette.base }]}>
          <View style={[styles.targetEmptyIcon, { backgroundColor: palette.card }]}>
            <SymbolView name="flag.checkered" tintColor={palette.iconMuted} size={30} />
          </View>
          <View style={styles.flex}>
            <ThemedText style={[styles.targetEmptyTitle, { color: palette.textPrimary }]}>
              {t('report.noIncomeTarget')}
            </ThemedText>
            <ThemedText style={[styles.targetEmptyText, { color: palette.textSecondary }]}>
              {t('report.noIncomeTargetHint')}
            </ThemedText>
          </View>
        </View>
      ) : (
        <>
          <View style={styles.incomeTargetHero}>
            <Donut
              size={76}
              strokeWidth={9}
              trackColor={palette.controlTrack}
              slices={[
                { value: progress, color: palette.income },
                { value: Math.max(0, 1 - progress), color: palette.base },
              ]}
              accessibilityLabel={t('report.incomeTargetDoneA11y', { label: targetLabel, pct: progressPct })}
            >
              <ThemedText style={[styles.targetHeroPct, { color: palette.textPrimary }]}>{progressPct}%</ThemedText>
            </Donut>
            <View style={styles.flex}>
              <ThemedText style={[styles.targetHeroAmount, { color: palette.amountIncome }]} numberOfLines={1}>
                {maskAmount(formatAmount(income, '+'), hidden)}
              </ThemedText>
              <ThemedText style={[styles.targetHeroMeta, { color: palette.textSecondary }]}>
                {t('report.targetProjected', { target: targetText, projected: projectedText })}
              </ThemedText>
            </View>
          </View>
          <View style={[styles.incomeStructureTrack, { backgroundColor: palette.base }]}>
            <View
              style={[
                styles.incomeStructureActive,
                { width: `${targets.activeRatio}%`, backgroundColor: palette.income },
              ]}
            />
            <View style={[styles.incomeStructurePassive, { flex: 1, backgroundColor: palette.chart.highlight }]} />
          </View>
          <View style={styles.incomeTargetGrid}>
            <TargetMetric
              label={t('report.activeIncome')}
              value={activeIncome}
              target={activeTarget}
              color={palette.income}
              hidden={hidden}
            />
            <TargetMetric
              label={t('report.passiveIncome')}
              value={passiveIncome}
              target={passiveTarget}
              color={palette.chart.highlight}
              hidden={hidden}
            />
          </View>
        </>
      )}
    </View>
  );
}

function TargetMetric({
  label,
  value,
  target,
  color,
  hidden,
}: {
  label: string;
  value: number;
  target: number;
  color: string;
  hidden: boolean;
}) {
  const { formatAmount } = useFamilyCurrency();
  const pct = target > 0 ? Math.round((value / target) * 100) : 0;
  return (
    <View style={styles.targetMetric}>
      <ThemedText style={[styles.targetMetricLabel, { color }]}>{label}</ThemedText>
      <ThemedText style={styles.targetMetricValue} numberOfLines={1} adjustsFontSizeToFit>
        {maskAmount(formatAmount(value, ''), hidden)}
      </ThemedText>
      <ThemedText style={styles.targetMetricMeta}>
        {target > 0 ? t('report.ofTarget', { pct }) : t('report.noSplitTarget')}
      </ThemedText>
    </View>
  );
}

export function IncomeTargetSheet({
  visible,
  targets,
  onSave,
  onClose,
}: {
  visible: boolean;
  targets: IncomeTargets;
  onSave: (targets: IncomeTargets) => void;
  onClose: () => void;
}) {
  const { code, symbol } = useFamilyCurrency();
  const currencyDraft = useCurrencyDraft(undefined, visible);
  const palette = useSheetPalette();
  const [annual, setAnnual] = useState(() => centsToYuanText(targets.annual));
  const [custom, setCustom] = useState(() => centsToYuanText(targets.custom));
  const [activeRatio, setActiveRatio] = useState(() => String(targets.activeRatio));

  const save = () => {
    if (!currencyDraft.check(code)) return;
    const ratio = Math.max(0, Math.min(100, Math.round(Number(activeRatio) || DEFAULT_INCOME_TARGETS.activeRatio)));
    onSave({ annual: yuanTextToCents(annual), custom: yuanTextToCents(custom), activeRatio: ratio });
    onClose();
  };

  return (
    <PageSheet visible={visible} onClose={onClose}>
      <View style={[styles.root, { backgroundColor: palette.base }]}>
        <SafeAreaView edges={['top', 'left', 'right']} style={styles.flex}>
          <SheetHeader title={t('report.incomeTarget')} onClose={onClose} onConfirm={save} confirmDisabled={!code} />
          <View style={styles.customRangeContent}>
            <Text style={{ color: palette.textSecondary }}>
              {t('currency.inputHint', { code: code ?? '—', symbol })}
            </Text>
            <TargetInputCard
              label={t('report.annualTarget')}
              value={annual}
              onChangeText={setAnnual}
              palette={palette}
            />
            <TargetInputCard
              label={t('report.customTarget')}
              value={custom}
              onChangeText={setCustom}
              palette={palette}
            />
            <TargetInputCard
              label={t('report.activeShare')}
              value={activeRatio}
              onChangeText={setActiveRatio}
              palette={palette}
            />
            <Text style={[styles.customHint, { color: palette.textSecondary }]}>{t('report.passiveHint')}</Text>
          </View>
        </SafeAreaView>
      </View>
    </PageSheet>
  );
}

function TargetInputCard({
  label,
  value,
  onChangeText,
  palette,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  palette: ReturnType<typeof usePalette>;
}) {
  return (
    <View style={[styles.targetInputCard, { backgroundColor: palette.card }]}>
      <Text style={[styles.customDateLabel, { color: palette.textSecondary }]}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        keyboardType="decimal-pad"
        placeholder="0"
        placeholderTextColor={palette.textHint}
        style={[styles.targetInput, { color: palette.textPrimary }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  card: { borderRadius: Radius.lg, padding: Space[4] },
  compactStats: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Space[2],
  },
  incomeTargetCard: { gap: Space[3] },
  incomeTargetHero: { flexDirection: 'row', alignItems: 'center', gap: Space[4] },
  targetHeroPct: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  targetHeroAmount: { fontSize: 28, lineHeight: 34, fontWeight: '700', fontVariant: ['tabular-nums'] },
  targetHeroMeta: { fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  incomeTargetEmpty: {
    minHeight: 96,
    borderRadius: Radius.md,
    padding: Space[3],
    flexDirection: 'row',
    alignItems: 'center',
    gap: Space[3],
  },
  targetEmptyIcon: {
    width: 54,
    height: 54,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetEmptyTitle: { fontSize: 16, lineHeight: 22, fontWeight: '700', marginBottom: 2 },
  targetEmptyText: { fontSize: 13, lineHeight: 18 },
  incomeStructureTrack: {
    height: 10,
    borderRadius: Radius.full,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  incomeStructureActive: { height: '100%', borderTopLeftRadius: Radius.full, borderBottomLeftRadius: Radius.full },
  incomeStructurePassive: { height: '100%', borderTopRightRadius: Radius.full, borderBottomRightRadius: Radius.full },
  incomeTargetGrid: { flexDirection: 'row', gap: Space[3] },
  targetMetric: { flex: 1, minWidth: 0, gap: Space[1] },
  targetMetricLabel: { fontSize: 13, fontWeight: '700' },
  targetMetricValue: { fontSize: 18, lineHeight: 24, fontWeight: '700', fontVariant: ['tabular-nums'] },
  targetMetricMeta: { fontSize: 12, opacity: 0.7 },
  targetInputCard: { borderRadius: Radius.lg, padding: Space[4], gap: Space[2] },
  targetInput: { fontSize: 28, lineHeight: 34, fontWeight: '700', fontVariant: ['tabular-nums'], padding: 0 },
  customRangeContent: {
    paddingTop: SHEET_CONTENT_TOP_PADDING,
    paddingHorizontal: Space[4],
    paddingBottom: Space[10],
    gap: Space[3],
  },
  customDateLabel: { fontSize: 13 },
  customHint: { fontSize: 13, textAlign: 'center' },
});
