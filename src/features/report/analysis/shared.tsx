import { useFamilyCurrency } from '@/features/family/currency-context';
import { SymbolView } from 'expo-symbols';
import { type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Radius, Space, usePalette } from '@/constants/design';
import { t } from '@/i18n';
import { maskAmount } from '@/lib/format';

export function useReportCurrency() {
  const { formatAmount } = useFamilyCurrency();
  return (value: number, sign: '+' | '-' | '' = '', hidden = false) => maskAmount(formatAmount(value, sign), hidden);
}

export function SectionCard({ children }: { children: ReactNode }) {
  const palette = usePalette();
  return <View style={[styles.card, { backgroundColor: palette.card }]}>{children}</View>;
}

export function PageState({ loading, error, onRetry }: { loading: boolean; error: boolean; onRetry: () => void }) {
  const palette = usePalette();
  if (loading) {
    return (
      <View style={styles.state} accessibilityRole="progressbar" accessibilityLabel={t('common.loading')}>
        <ActivityIndicator color={palette.accent} />
      </View>
    );
  }
  if (error) {
    return (
      <View style={styles.state}>
        <SymbolView name="exclamationmark.triangle" tintColor={palette.state.warning.foreground} size={30} />
        <Text style={[styles.stateTitle, { color: palette.textPrimary }]}>{t('common.loadFailed')}</Text>
        <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <Text style={{ color: palette.link }}>{t('common.retry')}</Text>
        </Pressable>
      </View>
    );
  }
  return null;
}

const styles = StyleSheet.create({
  card: { borderRadius: Radius.lg, padding: Space[4], gap: Space[2] },
  state: { minHeight: 240, alignItems: 'center', justifyContent: 'center', gap: Space[3] },
  stateTitle: { fontSize: 16, fontWeight: '600' },
  retry: { minHeight: 44, justifyContent: 'center', paddingHorizontal: Space[3] },
});
