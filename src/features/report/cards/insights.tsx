import { useFamilyCurrency } from '@/features/family/currency-context';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { type SavingsGoal } from '@/api';
import { ThemedText } from '@/components/themed-text';
import { Radius, Space, usePalette } from '@/constants/design';
import { type TopItem } from '@/features/report/advanced';
import { type FinancialInsight } from '@/features/report/insights-context';
import { t } from '@/i18n';
import { maskAmount } from '@/lib/format';
import type { CatSlice } from './types';

function buildFinancialInsights({
  formatAmount,
  income,
  expense,
  expenseTotal,
  projectedExpense,
  projectedIncome,
  budgetScopeDiffers,
  budgetTotal,
  topCategory,
  topExpense,
  goals,
  incomeTarget,
  hidden,
  nowMs,
}: {
  formatAmount: ReturnType<typeof useFamilyCurrency>['formatAmount'];
  income: number;
  expense: number;
  expenseTotal: number;
  projectedExpense: number | null;
  projectedIncome: number | null;
  budgetScopeDiffers: boolean;
  budgetTotal: number | null;
  topCategory: CatSlice | null;
  topExpense: TopItem | null;
  goals: SavingsGoal[];
  incomeTarget: number;
  hidden: boolean;
  nowMs: number;
}): FinancialInsight[] {
  const insights: FinancialInsight[] = [];
  if (budgetScopeDiffers) {
    insights.push({
      title: t('report.insightBudgetScope'),
      body: t('report.budgetPeriodScopeHint'),
      action: t('report.insightBudgetScopeAction'),
      tone: 'warn',
    });
  }
  if (budgetTotal && budgetTotal > 0 && projectedExpense != null && projectedExpense > budgetTotal) {
    insights.push({
      title: t('report.insightRisk'),
      body: t('report.insightRiskBody', { amount: maskAmount(formatAmount(projectedExpense, ''), hidden) }),
      action: topCategory
        ? t('report.insightRiskActionCat', { name: topCategory.name })
        : t('report.insightRiskAction'),
      tone: 'warn',
    });
  }
  if (topExpense && expenseTotal > 0 && topExpense.amount / expenseTotal >= 0.25) {
    insights.push({
      title: t('report.insightSpike'),
      body: t('report.insightSpikeBody', {
        category: topExpense.category,
        pct: Math.round((topExpense.amount / expenseTotal) * 100),
      }),
      action: t('report.insightSpikeAction'),
      tone: 'danger',
    });
  }
  if (projectedIncome != null && incomeTarget > 0) {
    const gap = projectedIncome - incomeTarget;
    insights.push({
      title: t('report.insightIncome'),
      body:
        gap >= 0
          ? t('report.insightIncomeOver', { amount: maskAmount(formatAmount(gap, ''), hidden) })
          : t('report.insightIncomeShort', { amount: maskAmount(formatAmount(Math.abs(gap), ''), hidden) }),
      action: gap >= 0 ? t('report.insightIncomeOverAction') : t('report.insightIncomeShortAction'),
      tone: gap >= 0 ? 'ok' : 'warn',
    });
  }
  const urgentGoal = goals
    .filter((g) => g.deadline && g.target_amount > g.saved_amount)
    .map((g) => ({
      goal: g,
      days: Math.ceil((new Date(g.deadline as string).getTime() - nowMs) / 86400000),
    }))
    .filter((x) => x.days >= 0)
    .sort((a, b) => a.days - b.days)[0];
  if (urgentGoal) {
    const gap = urgentGoal.goal.target_amount - urgentGoal.goal.saved_amount;
    insights.push({
      title: t('report.insightGoal'),
      body: t('report.insightGoalBody', {
        name: urgentGoal.goal.name,
        days: urgentGoal.days,
        amount: maskAmount(formatAmount(gap, ''), hidden),
      }),
      action: t('report.insightGoalAction'),
      tone: urgentGoal.days <= 30 ? 'warn' : 'ok',
    });
  }
  if (insights.length === 0) {
    insights.push({
      title: t('report.insightCalm'),
      body: t('report.insightCalmBody', {
        income: maskAmount(formatAmount(income, '+'), hidden),
        expense: maskAmount(formatAmount(expense, '-'), hidden),
      }),
      action: t('report.insightCalmAction'),
      tone: 'ok',
    });
  }
  return insights;
}

export function FinancialInsightsCard({
  income,
  expense,
  expenseTotal,
  projectedExpense,
  projectedIncome,
  budgetScopeDiffers,
  budgetTotal,
  topCategory,
  topExpense,
  goals,
  incomeTarget,
  palette,
  hidden,
  onPress,
}: {
  income: number;
  expense: number;
  expenseTotal: number;
  projectedExpense: number | null;
  projectedIncome: number | null;
  budgetScopeDiffers: boolean;
  budgetTotal: number | null;
  topCategory: CatSlice | null;
  topExpense: TopItem | null;
  goals: SavingsGoal[];
  incomeTarget: number;
  palette: ReturnType<typeof usePalette>;
  hidden: boolean;
  onPress: (insights: FinancialInsight[]) => void;
}) {
  const { formatAmount } = useFamilyCurrency();
  const [nowMs] = useState(() => Date.now());
  const insights = buildFinancialInsights({
    formatAmount,
    income,
    expense,
    expenseTotal,
    projectedExpense,
    projectedIncome,
    budgetScopeDiffers,
    budgetTotal,
    topCategory,
    topExpense,
    goals,
    incomeTarget,
    hidden,
    nowMs,
  });
  const lead = insights[0];
  const leadColor = insightToneColor(lead.tone, palette);

  return (
    <Pressable
      style={[styles.card, styles.insightsCard, { backgroundColor: palette.card }]}
      onPress={() => onPress(insights)}
      accessibilityRole="button"
      accessibilityHint={t('report.insightHint')}
    >
      <View style={styles.cardHeaderRow}>
        <ThemedText style={[styles.sectionTitle, styles.noMargin, { color: palette.textPrimary }]}>
          {t('report.familyInsights')}
        </ThemedText>
        <View style={styles.cardHeaderAction}>
          <ThemedText style={[styles.chartMeta, { color: palette.textSecondary }]}>
            {t('report.insightCountShort', { count: insights.length })}
          </ThemedText>
          <SymbolView name="chevron.right" tintColor={palette.textTertiary} size={13} />
        </View>
      </View>
      <View style={[styles.insightLead, { backgroundColor: palette.base }]}>
        <View style={[styles.insightLeadIcon, { backgroundColor: leadColor }]}>
          <SymbolView name={insightToneIcon(lead.tone)} tintColor={palette.onAccent} size={18} />
        </View>
        <View style={styles.flex}>
          <ThemedText style={[styles.insightLeadTitle, { color: palette.textPrimary }]}>{lead.title}</ThemedText>
          <ThemedText style={[styles.insightLeadBody, { color: palette.textSecondary }]}>{lead.body}</ThemedText>
        </View>
      </View>
    </Pressable>
  );
}

function insightToneColor(tone: FinancialInsight['tone'], palette: ReturnType<typeof usePalette>): string {
  if (tone === 'danger') return palette.danger;
  if (tone === 'warn') return palette.warning;
  return palette.info;
}

function insightToneIcon(tone: FinancialInsight['tone']): SymbolViewProps['name'] {
  if (tone === 'danger' || tone === 'warn') return 'exclamationmark.triangle.fill';
  return 'checkmark.circle.fill';
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: { borderRadius: Radius.lg, padding: Space[4] },
  noMargin: { marginBottom: 0 },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: Space[3] },
  cardHeaderAction: { flexDirection: 'row', alignItems: 'center', gap: Space[1] },
  chartMeta: { fontSize: 13, fontWeight: '500', fontVariant: ['tabular-nums'] },
  insightsCard: { gap: Space[3] },
  insightLead: { flexDirection: 'row', gap: Space[3], borderRadius: Radius.lg, padding: Space[3] },
  insightLeadIcon: {
    width: 38,
    height: 38,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  insightLeadTitle: { fontSize: 16, fontWeight: '700', marginBottom: 3 },
  insightLeadBody: { fontSize: 13, lineHeight: 18 },
  sectionTitle: { fontSize: 17, fontWeight: '600', marginBottom: Space[3] },
});
