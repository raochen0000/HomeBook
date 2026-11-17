import { Stack, useLocalSearchParams } from 'expo-router';

import { ReportAnalysisScreen, type ReportAnalysisView } from '@/features/report/analysis-pages';
import { t, useLocalePreference } from '@/i18n';

function validView(value: string | undefined): value is ReportAnalysisView {
  return (
    value === 'trend' ||
    value === 'category' ||
    value === 'balance' ||
    value === 'member' ||
    value === 'rhythm' ||
    value === 'insights' ||
    value === 'category-detail' ||
    value === 'comparison' ||
    value === 'category-change' ||
    value === 'top-expenses'
  );
}

function titleFor(view: ReportAnalysisView, scope: string | undefined): string {
  if (view === 'trend') return scope === 'income' ? t('report.incomeTrend') : t('report.expenseTrend');
  if (view === 'comparison') return t('report.comparisonDetails');
  if (view === 'category') return scope === 'income' ? t('report.incomeStructure') : t('report.expenseCategory');
  if (view === 'category-change') return t('report.categoryMom');
  if (view === 'top-expenses') return t('report.topExpenses');
  if (view === 'balance') return t('report.balance');
  if (view === 'member') return t('report.memberAnalysis');
  if (view === 'rhythm') return t('report.moreStats');
  if (view === 'insights') return t('report.insights');
  return t('report.detailTxns');
}

export default function ReportAnalysisRoute() {
  useLocalePreference();
  const { view, scope } = useLocalSearchParams<{ view?: string; scope?: string }>();
  const resolvedView = validView(view) ? view : 'insights';
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: titleFor(resolvedView, scope) }} />
      <ReportAnalysisScreen view={resolvedView} />
    </>
  );
}
