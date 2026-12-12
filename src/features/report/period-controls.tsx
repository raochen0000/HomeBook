import { Host, Picker, Text as UIText } from '@expo/ui/swift-ui';
import { pickerStyle, tag } from '@expo/ui/swift-ui/modifiers';
import { SymbolView } from 'expo-symbols';
import { Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Space, usePalette } from '@/constants/design';
import { compactToolbarDateLabel, fullDateLabel } from '@/features/report/period-range';
import { t, useLocalePreference } from '@/i18n';
import { addDays } from '@/lib/local-date';
import type { Dimension, ReportPeriod } from '@/lib/report';
import type { ReportScope } from '@/lib/report-cards';

const REPORT_SCOPES: { key: ReportScope; labelKey: string }[] = [
  { key: 'expense', labelKey: 'record.expense' },
  { key: 'income', labelKey: 'record.income' },
  { key: 'balance', labelKey: 'report.balance' },
];

const DIMENSIONS: { key: Dimension; labelKey: string }[] = [
  { key: 'week', labelKey: 'dates.dimWeek' },
  { key: 'month', labelKey: 'dates.dimMonth' },
  { key: 'year', labelKey: 'dates.dimYear' },
  { key: 'custom', labelKey: 'dates.dimCustom' },
];

export function ReportScopePicker({
  scope,
  onChange,
  disabled = false,
}: {
  scope: ReportScope;
  onChange: (scope: ReportScope) => void;
  disabled?: boolean;
}) {
  const { locale } = useLocalePreference();
  return (
    <View pointerEvents={disabled ? 'none' : 'auto'}>
      <Host key={locale} ignoreSafeArea="all" style={styles.segmentHost}>
        <Picker
          modifiers={[pickerStyle('segmented')]}
          selection={scope}
          onSelectionChange={(value) => {
            const next = REPORT_SCOPES.find(({ key }) => key === value);
            if (next) onChange(next.key);
          }}
        >
          {REPORT_SCOPES.map((item) => (
            <UIText key={item.key} modifiers={[tag(item.key)]}>
              {t(item.labelKey)}
            </UIText>
          ))}
        </Picker>
      </Host>
    </View>
  );
}

export function ReportPeriodControls({
  dimension,
  pendingDimension,
  range,
  isCurrent,
  busy = false,
  disableDimension = false,
  shiftPeriod,
  openCustomRange,
  onDimensionChange,
}: {
  dimension: Dimension;
  pendingDimension?: Dimension | null;
  range: ReportPeriod & { label: string };
  isCurrent: boolean;
  busy?: boolean;
  disableDimension?: boolean;
  shiftPeriod: (delta: number) => void;
  openCustomRange: () => void;
  onDimensionChange: (dimension: Dimension) => void;
}) {
  const palette = usePalette();
  const { locale } = useLocalePreference();
  const customToolbarEnd = addDays(range.end, -1);
  return (
    <View style={styles.periodControlRow}>
      <View style={styles.periodBar}>
        <Pressable hitSlop={10} disabled={busy} onPress={() => shiftPeriod(-1)}>
          <SymbolView name="chevron.left" tintColor={palette.textSecondary} size={18} />
        </Pressable>
        <Pressable disabled={dimension !== 'custom' || busy} onPress={openCustomRange} style={styles.periodLabelButton}>
          {dimension === 'custom' ? (
            <ThemedText
              style={[styles.customPeriodText, { color: palette.textPrimary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.85}
              accessibilityLabel={`${fullDateLabel(range.start)} – ${fullDateLabel(customToolbarEnd)}`}
            >
              {`${compactToolbarDateLabel(range.start)}–${range.start.getFullYear() === customToolbarEnd.getFullYear() ? `${customToolbarEnd.getMonth() + 1}/${customToolbarEnd.getDate()}` : compactToolbarDateLabel(customToolbarEnd)}`}
            </ThemedText>
          ) : (
            <ThemedText
              style={[styles.periodLabel, { color: palette.textPrimary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.82}
            >
              {range.label}
            </ThemedText>
          )}
        </Pressable>
        <Pressable hitSlop={10} onPress={() => shiftPeriod(1)} disabled={isCurrent || busy}>
          <SymbolView
            name="chevron.right"
            tintColor={isCurrent ? palette.iconMuted : palette.textSecondary}
            size={18}
          />
        </Pressable>
      </View>
      <View style={styles.dimensionSegmentFrame} pointerEvents={disableDimension ? 'none' : 'auto'}>
        <Host key={locale} ignoreSafeArea="all" style={styles.dimensionSegmentHost}>
          <Picker
            modifiers={[pickerStyle('segmented')]}
            selection={pendingDimension ?? dimension}
            onSelectionChange={(value) => {
              const next = DIMENSIONS.find(({ key }) => key === value);
              if (next) onDimensionChange(next.key);
            }}
          >
            {DIMENSIONS.map((d) => (
              <UIText key={d.key} modifiers={[tag(d.key)]}>
                {t(d.labelKey)}
              </UIText>
            ))}
          </Picker>
        </Host>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  segmentHost: { height: 44, justifyContent: 'center' },
  dimensionSegmentFrame: { flex: 1, height: 44, justifyContent: 'center', minWidth: 0 },
  dimensionSegmentHost: { height: 34, justifyContent: 'center', minWidth: 0 },
  periodControlRow: { height: 44, flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  periodBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: Space[1],
    width: 144,
    height: 44,
  },
  periodLabel: { fontSize: 16, fontWeight: '600', maxWidth: 92, textAlign: 'center' },
  periodLabelButton: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Space[1] },
  customPeriodText: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
