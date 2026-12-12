import { DatePicker, Host, Popover, Button as UIButton, VStack } from '@expo/ui/swift-ui';
import {
  background,
  datePickerStyle,
  environment,
  frame,
  labelsHidden,
  padding,
  shapes,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { FixedColors, Radius, Space, useSheetPalette } from '@/constants/design';
import { NATIVE_LOCALE, t, useLocalePreference } from '@/i18n';
import { calendarDayDifference } from '@/lib/report';
import { fullDateLabel } from '../period-range';
import { startOfLocalDay } from '@/lib/local-date';

export function CustomRangeSheet({
  visible,
  start,
  end,
  onChangeStart,
  onChangeEnd,
  onApply,
  onClose,
  presets,
  onSelectPreset,
}: {
  visible: boolean;
  start: Date;
  end: Date;
  onChangeStart: (date: Date) => void;
  onChangeEnd: (date: Date) => void;
  onApply: () => void;
  onClose: () => void;
  presets?: readonly { label: string; start: Date; end: Date }[];
  onSelectPreset?: (preset: { start: Date; end: Date }) => void;
}) {
  const palette = useSheetPalette();
  const { locale } = useLocalePreference();
  const selectedDays = Math.max(1, Math.abs(calendarDayDifference(start, end)) + 1);
  const [openDate, setOpenDate] = useState<'start' | 'end' | null>(null);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.customModalOverlay}>
        <View accessibilityViewIsModal style={[styles.customModalCard, { backgroundColor: palette.elevated }]}>
          <ScrollView contentContainerStyle={styles.customModalContent} bounces={false}>
            <Text accessibilityRole="header" style={[styles.customModalTitle, { color: palette.textPrimary }]}>
              {t('report.customPeriod')}
            </Text>
            {presets && onSelectPreset ? (
              <View style={styles.presets}>
                {presets.map((preset) => {
                  const selected = +start === +preset.start && +end === +preset.end;
                  return (
                    <Pressable
                      key={preset.label}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => onSelectPreset(preset)}
                      style={[styles.preset, { backgroundColor: selected ? palette.accentTint : palette.cardPill }]}
                    >
                      <Text style={{ color: selected ? palette.accent : palette.textPrimary }}>{preset.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <View style={[styles.customDateCard, { backgroundColor: palette.card }]}>
              <View style={styles.customDateRow}>
                <Text style={[styles.customModalDateLabel, { color: palette.textPrimary }]}>
                  {t('dates.startDate')}
                </Text>
                <Host matchContents style={styles.customDatePicker}>
                  <Popover
                    isPresented={openDate === 'start'}
                    onIsPresentedChange={(open) => setOpenDate(open ? 'start' : null)}
                  >
                    <Popover.Trigger>
                      <UIButton
                        label={fullDateLabel(start)}
                        onPress={() => setOpenDate('start')}
                        modifiers={[
                          padding({ horizontal: 10, vertical: 5 }),
                          background(palette.cardPill, shapes.capsule()),
                          frame({ minHeight: 44 }),
                          tint(palette.textPrimary),
                        ]}
                      />
                    </Popover.Trigger>
                    <Popover.Content>
                      <VStack spacing={0} modifiers={[padding({ all: 16 }), frame({ width: 300 })]}>
                        <DatePicker
                          selection={start}
                          displayedComponents={['date']}
                          onDateChange={(date) => onChangeStart(startOfLocalDay(date))}
                          modifiers={[
                            datePickerStyle('graphical'),
                            tint(palette.accent),
                            labelsHidden(),
                            environment('locale', NATIVE_LOCALE[locale]),
                          ]}
                        />
                      </VStack>
                    </Popover.Content>
                  </Popover>
                </Host>
              </View>
              <View style={[styles.customDateDivider, { backgroundColor: palette.separator }]} />
              <View style={styles.customDateRow}>
                <Text style={[styles.customModalDateLabel, { color: palette.textPrimary }]}>{t('dates.endDate')}</Text>
                <Host matchContents style={styles.customDatePicker}>
                  <Popover
                    isPresented={openDate === 'end'}
                    onIsPresentedChange={(open) => setOpenDate(open ? 'end' : null)}
                  >
                    <Popover.Trigger>
                      <UIButton
                        label={fullDateLabel(end)}
                        onPress={() => setOpenDate('end')}
                        modifiers={[
                          padding({ horizontal: 10, vertical: 5 }),
                          background(palette.cardPill, shapes.capsule()),
                          frame({ minHeight: 44 }),
                          tint(palette.textPrimary),
                        ]}
                      />
                    </Popover.Trigger>
                    <Popover.Content>
                      <VStack spacing={0} modifiers={[padding({ all: 16 }), frame({ width: 300 })]}>
                        <DatePicker
                          selection={end}
                          displayedComponents={['date']}
                          onDateChange={(date) => onChangeEnd(startOfLocalDay(date))}
                          modifiers={[
                            datePickerStyle('graphical'),
                            tint(palette.accent),
                            labelsHidden(),
                            environment('locale', NATIVE_LOCALE[locale]),
                          ]}
                        />
                      </VStack>
                    </Popover.Content>
                  </Popover>
                </Host>
              </View>
            </View>
            <Text style={[styles.customSelectedText, { color: palette.textSecondary }]}>
              {t('report.selectedDays', { count: selectedDays })}
            </Text>
            <View style={styles.customModalActions}>
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.customModalAction,
                  { backgroundColor: pressed ? palette.secondaryButton.pressed : palette.secondaryButton.bg },
                ]}
                onPress={onClose}
              >
                <Text style={[styles.customModalButtonText, { color: palette.secondaryButton.fg }]}>
                  {t('common.cancel')}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                style={({ pressed }) => [
                  styles.customModalAction,
                  { backgroundColor: pressed ? palette.primaryButton.pressed : palette.primaryButton.bg },
                ]}
                onPress={onApply}
              >
                <Text style={[styles.customModalButtonText, { color: palette.primaryButton.fg, fontWeight: '600' }]}>
                  {t('common.done')}
                </Text>
              </Pressable>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

// ── 某分类区间流水明细（下钻）────────────────────────────────────────────────

const styles = StyleSheet.create({
  customModalOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Space[4],
    backgroundColor: FixedColors.dialogScrim,
  },
  customModalCard: { width: '100%', maxWidth: 380, maxHeight: '85%', borderRadius: 24, overflow: 'hidden' },
  customModalContent: { padding: Space[4], gap: Space[3] },
  customModalTitle: { fontSize: 18, fontWeight: '700', textAlign: 'center' },
  customModalDateLabel: { flex: 1, fontSize: 16 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: Space[2] },
  preset: { minHeight: 44, paddingHorizontal: Space[3], justifyContent: 'center', borderRadius: Radius.full },
  customModalActions: { flexDirection: 'row', gap: Space[2] },
  customModalAction: {
    flex: 1,
    minHeight: 44,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  customDateCard: { borderRadius: Radius.lg, paddingHorizontal: Space[4] },
  customDateRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: Space[3] },
  customDateDivider: { height: StyleSheet.hairlineWidth },
  customDatePicker: { minHeight: 44, alignSelf: 'center' },
  customSelectedText: { fontSize: 13, textAlign: 'center', fontVariant: ['tabular-nums'] },
  customModalButtonText: { fontSize: 17 },
});
