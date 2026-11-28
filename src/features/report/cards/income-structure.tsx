import { SymbolView } from 'expo-symbols';
import { Host, Picker, Text as UIText } from '@expo/ui/swift-ui';
import { pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { IncomeCategoryType, ReportAnalytics } from '@/api';
import { Radius, Space, usePalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { t } from '@/i18n';
import { maskAmount } from '@/lib/format';
import { incomeTypeTotals } from '@/lib/income-planning';

export function IncomeStructureCard({
  children,
  rows,
  types,
  noFamily,
  onFamily,
  loading,
  error,
  stale,
  hidden,
  palette,
  onRetry,
}: {
  children: (selector: ReactNode) => ReactNode;
  rows: ReportAnalytics['incomeCategoryChildren'];
  types: IncomeCategoryType[];
  noFamily: boolean;
  onFamily: () => void;
  loading: boolean;
  error: boolean;
  stale: boolean;
  hidden: boolean;
  palette: ReturnType<typeof usePalette>;
  onRetry: () => void;
}) {
  const [mode, setMode] = useState('type');
  const { formatAmount } = useFamilyCurrency();
  const sums = incomeTypeTotals(rows, types);
  const total = sums.active + sums.passive + sums.unclassified;
  const selector = (
    <Host style={{ height: 34, marginBottom: Space[2] }}>
      <Picker
        modifiers={[pickerStyle('segmented')]}
        selection={mode}
        onSelectionChange={(value) => {
          if (value === 'category' || value === 'type') setMode(value);
        }}
      >
        <UIText modifiers={[tag('category')]}>{t('report.incomeByCategory')}</UIText>
        <UIText modifiers={[tag('type')]}>{t('report.incomeByType')}</UIText>
      </Picker>
    </Host>
  );
  return (
    <View>
      {mode === 'category' ? (
        children(selector)
      ) : (
        <View style={[styles.card, { backgroundColor: palette.card }]}>
          <Text style={[styles.title, { color: palette.textPrimary }]}>{t('report.incomeStructure')}</Text>
          {selector}
          {stale && <Text style={{ color: palette.textSecondary }}>{t('common.cachedStatus')}</Text>}
          {noFamily ? (
            <Pressable onPress={onFamily} accessibilityRole="button">
              <Text style={{ color: palette.accent }}>{t('category.noFamily')}</Text>
            </Pressable>
          ) : loading ? (
            <ActivityIndicator color={palette.accent} />
          ) : error ? (
            <Pressable onPress={onRetry}>
              <Text style={{ color: palette.accent }}>
                {t('common.loadFailed')} · {t('common.retry')}
              </Text>
            </Pressable>
          ) : (
            (['active', 'passive', 'unclassified'] as const).map((kind) => (
              <View key={kind} style={styles.row}>
                <View style={styles.label}>
                  <View style={[styles.icon, { backgroundColor: palette.base }]}>
                    <SymbolView
                      name={kind === 'active' ? 'briefcase' : kind === 'passive' ? 'banknote' : 'questionmark'}
                      size={18}
                      tintColor={palette.income}
                    />
                  </View>
                  <Text style={{ color: palette.textPrimary }}>
                    {t(
                      kind === 'active'
                        ? 'report.activeIncome'
                        : kind === 'passive'
                          ? 'report.passiveIncome'
                          : 'category.incomeUnclassified',
                    )}
                  </Text>
                </View>
                <Text style={{ color: palette.textPrimary }}>
                  {maskAmount(formatAmount(sums[kind], ''), hidden)}
                  {!hidden && total > 0 ? `  ${Math.round((sums[kind] / total) * 100)}%` : ''}
                </Text>
              </View>
            ))
          )}
        </View>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4], gap: Space[4] },
  title: { fontSize: 16, fontWeight: '600' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: Space[3] },
  label: { flexDirection: 'row', alignItems: 'center', gap: Space[3], flexShrink: 1 },
  icon: { width: 36, height: 36, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center' },
});
