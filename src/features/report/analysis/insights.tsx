import { SymbolView } from 'expo-symbols';
import { StyleSheet, Text, View } from 'react-native';
import { Radius, Space, usePalette } from '@/constants/design';
import { useReportInsights } from '@/features/report/insights-context';
import { t } from '@/i18n';
import { SectionCard } from './shared';

export function InsightsAnalysis() {
  const palette = usePalette();
  const { insights } = useReportInsights();
  if (!insights)
    return (
      <SectionCard>
        <Text style={{ color: palette.textSecondary }}>{t('common.loadFailed')}</Text>
      </SectionCard>
    );

  return (
    <>
      <SectionCard>
        <Text style={[styles.eyebrow, { color: palette.textSecondary }]}>{t('report.insightStatus')}</Text>
        <Text style={[styles.heroAmount, { color: palette.accent }]}>
          {t('report.insightCount', { count: insights.length })}
        </Text>
        <Text style={[styles.caption, { color: palette.textSecondary }]}>{t('report.insightGenerated')}</Text>
      </SectionCard>
      {insights.map((insight) => {
        const colors =
          palette.state[insight.tone === 'warn' ? 'warning' : insight.tone === 'ok' ? 'success' : 'danger'];
        return (
          <SectionCard key={`${insight.title}-${insight.body}`}>
            <View style={styles.insightHeader}>
              <View style={[styles.insightIcon, { backgroundColor: colors.iconBg }]}>
                <SymbolView
                  name={
                    insight.tone === 'ok'
                      ? 'checkmark.circle'
                      : insight.tone === 'warn'
                        ? 'exclamationmark.triangle'
                        : 'exclamationmark.circle'
                  }
                  tintColor={colors.foreground}
                  size={18}
                />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.cardTitle, { color: colors.foreground }]}>{insight.title}</Text>
                <Text style={[styles.caption, { color: colors.body }]}>{insight.body}</Text>
                <Text style={[styles.caption, { color: colors.body }]}>{insight.action}</Text>
              </View>
            </View>
          </SectionCard>
        );
      })}
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  cardTitle: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
  eyebrow: { fontSize: 13, lineHeight: 18 },
  heroAmount: { fontSize: 32, lineHeight: 40, fontWeight: '700', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 13, lineHeight: 19 },
  insightHeader: { flexDirection: 'row', gap: Space[3], alignItems: 'flex-start' },
  insightIcon: { width: 38, height: 38, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
});
