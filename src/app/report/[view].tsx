import { Stack, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { usePalette } from '@/constants/design';

import { ReportAnalysisScreen, type ReportAnalysisView } from '@/features/report/analysis-pages';
import { i18n, t, useLocalePreference } from '@/i18n';
import { pageColoredHeaderOptions } from '@/lib/native-header';
import { reportBalanceTitleKey } from '@/lib/report-presentation';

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

function titleFor(view: ReportAnalysisView, scope: string | undefined, balanceSource: string | undefined): string {
  if (view === 'trend') return scope === 'income' ? t('report.incomeTrend') : t('report.expenseTrend');
  if (view === 'comparison') return t('report.comparisonDetails');
  if (view === 'category') return scope === 'income' ? t('report.incomeStructure') : t('report.expenseMix');
  if (view === 'category-change') return t('report.categoryMom');
  if (view === 'top-expenses') return t('report.topExpenses');
  if (view === 'balance') return t(reportBalanceTitleKey(balanceSource));
  if (view === 'member') return t('report.memberAnalysis');
  if (view === 'rhythm') return t('report.moreStats');
  if (view === 'insights') return t('report.insights');
  return t('report.detailTxns');
}

export default function ReportAnalysisRoute() {
  useLocalePreference();
  const palette = usePalette();
  const { view, scope, period, type, dimension, start, balanceSource } = useLocalSearchParams<{
    view?: string;
    scope?: string;
    period?: string;
    type?: string;
    dimension?: string;
    start?: string;
    balanceSource?: string;
  }>();
  const resolvedView = validView(view) ? view : 'insights';
  const title = titleFor(resolvedView, scope, balanceSource);
  const bothFlows = ['comparison', 'balance', 'member', 'insights'].includes(resolvedView);
  const income = resolvedView === 'category-detail' ? type === 'income' : scope === 'income';
  const scopeLabel = bothFlows ? t('report.analysisScopeAll') : t(income ? 'record.income' : 'record.expense');
  const year = dimension === 'year' && start && /^\d{4}-\d{2}-\d{2}$/.test(start) ? Number(start.slice(0, 4)) : null;
  const periodLabel =
    year != null ? new Intl.DateTimeFormat(i18n.language, { year: 'numeric' }).format(new Date(year, 0, 1)) : period;
  const subtitle = [periodLabel, scopeLabel].filter(Boolean).join(' · ');
  const chartPage = resolvedView === 'comparison' || resolvedView === 'trend';
  return (
    <>
      <Stack.Screen
        options={{
          headerShown: true,
          ...pageColoredHeaderOptions(chartPage ? palette.card : palette.base),
          title,
          headerTitleAlign: 'center',
          headerTitle: () => (
            <View
              accessible
              accessibilityRole="header"
              accessibilityLabel={`${title} · ${subtitle}`}
              style={styles.header}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
                style={[styles.title, { color: palette.textPrimary }]}
              >
                {title}
              </Text>
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={1.2}
                style={[styles.subtitle, { color: palette.textSecondary }]}
              >
                {subtitle}
              </Text>
            </View>
          ),
        }}
      />
      <ReportAnalysisScreen view={resolvedView} />
    </>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', justifyContent: 'center', maxWidth: '100%', flexShrink: 1, gap: 1 },
  title: { fontSize: 17, lineHeight: 21, fontWeight: '600', textAlign: 'center' },
  subtitle: { fontSize: 12, lineHeight: 16, textAlign: 'center' },
});
