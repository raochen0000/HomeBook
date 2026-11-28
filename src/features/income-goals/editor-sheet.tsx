import { BottomSheet, Group, Host, Picker, RNHostView, Text as UIText } from '@expo/ui/swift-ui';
import {
  disabled,
  interactiveDismissDisabled,
  pickerStyle,
  presentationBackground,
  presentationDetents,
  presentationDragIndicator,
  tag,
} from '@expo/ui/swift-ui/modifiers';
import { useEffect, useState } from 'react';
import { onlineManager } from '@tanstack/react-query';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { IncomeTarget } from '@/api';
import { SHEET_CONTENT_TOP_PADDING, SheetHeader } from '@/components/sheet-header';
import { Radius, Space, useSheetPalette } from '@/constants/design';
import { useFamilyCurrency } from '@/features/family/currency-context';
import { useCurrencyDraft } from '@/features/family/use-currency-draft';
import { isSaveAttemptTimeout } from '@/features/record/save-attempt';
import { t } from '@/i18n';
import { incomeGoalInputValue, parseIncomeGoalAmount } from '@/lib/income-planning';
import { isNetworkAvailable } from '@/lib/query-network';

type GoalPeriod = 'month' | 'year';
export type IncomeGoalEditorSnapshot = {
  familyId: string;
  period: GoalPeriod;
  periodStart: string;
  nextMonthStart: string;
  expected: IncomeTarget | null;
  nextExpected: IncomeTarget | null;
};

type EditorProps = {
  snapshot: IncomeGoalEditorSnapshot;
  latest: IncomeTarget | null;
  latestNext: IncomeTarget | null;
  visible: boolean;
  pending: boolean;
  onSave: (amount: number, continues: boolean, expected: IncomeTarget | null, nextMonth: boolean) => Promise<void>;
  onClose: () => void;
  onVerifyingChange: (busy: boolean) => void;
};

function Editor({ snapshot, latest, latestNext, visible, pending, onSave, onClose, onVerifyingChange }: EditorProps) {
  const palette = useSheetPalette();
  const insets = useSafeAreaInsets();
  const { code, symbol, formatAmount } = useFamilyCurrency();
  const currencyDraft = useCurrencyDraft(snapshot.familyId, visible);
  const [value, setValue] = useState(incomeGoalInputValue(snapshot.expected?.amount ?? 0));
  const [error, setError] = useState<'save' | 'conflict' | 'invalid' | 'timeout' | null>(null);
  const [original, setOriginal] = useState(snapshot.expected);
  const [originalNext, setOriginalNext] = useState(snapshot.nextExpected);
  const [nextMonth, setNextMonth] = useState(false);
  const [continues, setContinues] = useState(snapshot.period === 'month' && (snapshot.expected?.continues ?? true));
  const busy = pending || currencyDraft.verifying;
  useEffect(() => {
    onVerifyingChange(currencyDraft.verifying);
    return () => onVerifyingChange(false);
  }, [currencyDraft.verifying, onVerifyingChange]);
  const save = async () => {
    if (!isNetworkAvailable() || !onlineManager.isOnline()) {
      setError('save');
      return;
    }
    const amount = parseIncomeGoalAmount(value);
    if (amount === null) {
      setError('invalid');
      return;
    }
    try {
      setError(null);
      if (!(await currencyDraft.verify())) return;
      await onSave(amount, snapshot.period === 'month' && continues, nextMonth ? originalNext : original, nextMonth);
      onClose();
    } catch (failure) {
      const conflict = typeof failure === 'object' && failure !== null && 'code' in failure && failure.code === '40001';
      setError(isSaveAttemptTimeout(failure) ? 'timeout' : conflict ? 'conflict' : 'save');
    }
  };
  const title = t(snapshot.period === 'month' ? 'report.editMonthlyGoal' : 'report.editAnnualGoal');
  return (
    <View style={[styles.root, { backgroundColor: palette.base }]} onAccessibilityEscape={busy ? undefined : onClose}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + Space[5] }]}
      >
        <Text style={{ color: palette.textSecondary }}>
          {t(snapshot.period === 'month' ? 'report.monthlyIncomeTarget' : 'report.annualIncomeTarget')}
        </Text>
        <View style={[styles.amountField, { backgroundColor: palette.card }]}>
          <Text
            style={[styles.prefix, { color: palette.textSecondary }]}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {symbol || '—'}
          </Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            keyboardType="decimal-pad"
            placeholder="0"
            placeholderTextColor={palette.textHint}
            accessibilityLabel={t('report.incomeGoalInputA11y', { period: title, code: code ?? '' })}
            editable={!busy}
            style={[styles.amountInput, { color: palette.textPrimary }]}
          />
        </View>
        {snapshot.period === 'month' ? (
          <>
            <Host style={styles.segment}>
              <Picker
                modifiers={[pickerStyle('segmented'), disabled(busy)]}
                selection={nextMonth ? 'next' : 'current'}
                onSelectionChange={(selected) => {
                  if (selected === 'next' || selected === 'current') setNextMonth(selected === 'next');
                }}
              >
                <UIText modifiers={[tag('current')]}>{t('report.incomeGoalFromCurrent')}</UIText>
                <UIText modifiers={[tag('next')]}>{t('report.incomeGoalFromNext')}</UIText>
              </Picker>
            </Host>
            {nextMonth ? (
              <Text style={{ color: palette.textSecondary }}>
                {t('report.incomeGoalNextExisting', {
                  amount: originalNext?.amount ? formatAmount(originalNext.amount, '') : t('common.none'),
                })}
              </Text>
            ) : null}
            <Host style={styles.segment}>
              <Picker
                modifiers={[pickerStyle('segmented'), disabled(busy)]}
                selection={continues ? 'repeat' : 'once'}
                onSelectionChange={(selected) => {
                  if (selected === 'repeat' || selected === 'once') setContinues(selected === 'repeat');
                }}
              >
                <UIText modifiers={[tag('repeat')]}>{t('report.incomeGoalRepeat')}</UIText>
                <UIText modifiers={[tag('once')]}>{t('report.incomeGoalOnce')}</UIText>
              </Picker>
            </Host>
          </>
        ) : null}
        <Text style={{ color: palette.textSecondary }}>
          {t(snapshot.period === 'month' ? 'report.incomeGoalMonthlyRepeat' : 'report.incomeGoalYearHint')}
        </Text>
        {error ? (
          <View style={styles.error}>
            <Text accessibilityLiveRegion="polite" style={{ color: palette.state.danger.foreground }}>
              {t(
                error === 'timeout'
                  ? 'report.incomeGoalSaveTimeout'
                  : error === 'conflict'
                    ? 'report.incomeGoalConflict'
                    : error === 'invalid'
                      ? 'report.incomeGoalInvalidAmount'
                      : 'report.incomeGoalSaveError',
              )}
            </Text>
            {error === 'conflict' ? (
              <>
                <Text style={{ color: palette.textSecondary }}>
                  {t('report.incomeGoalLatest', {
                    amount: (nextMonth ? latestNext : latest)?.amount
                      ? formatAmount((nextMonth ? latestNext : latest)?.amount ?? 0, '')
                      : t('common.none'),
                  })}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    setOriginal(latest);
                    setOriginalNext(latestNext);
                    setError(null);
                  }}
                >
                  <Text style={{ color: palette.accent }}>{t('report.incomeGoalReview')}</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        ) : null}
      </ScrollView>
      <SheetHeader
        title={title}
        onClose={onClose}
        closeDisabled={busy}
        onConfirm={() => void save()}
        confirmDisabled={!code || busy}
      />
    </View>
  );
}

/** 保持 host 和编辑草稿直至原生面板的关闭动画结束。 */
export function IncomeGoalEditorSheet({
  visible,
  snapshot,
  latest,
  latestNext,
  pending,
  onSave,
  onClose,
  onDismiss,
}: {
  visible: boolean;
  snapshot: IncomeGoalEditorSnapshot | null;
  latest: IncomeTarget | null;
  latestNext: IncomeTarget | null;
  pending: boolean;
  onSave: EditorProps['onSave'];
  onClose: () => void;
  onDismiss: () => void;
}) {
  const palette = useSheetPalette();
  const [verifying, setVerifying] = useState(false);
  const busy = pending || verifying;
  return (
    <Host style={styles.anchor}>
      <BottomSheet
        isPresented={visible}
        onIsPresentedChange={(shown) => {
          if (!shown && visible && !busy) onClose();
        }}
        onDismiss={onDismiss}
      >
        <Group
          modifiers={[
            presentationDetents([{ fraction: 0.7 }, 'large']),
            presentationDragIndicator('hidden'),
            presentationBackground(palette.base),
            interactiveDismissDisabled(busy),
          ]}
        >
          <RNHostView>
            {snapshot ? (
              <Editor
                key={`${snapshot.familyId}:${snapshot.period}:${snapshot.periodStart}`}
                snapshot={snapshot}
                latest={latest}
                latestNext={latestNext}
                visible={visible}
                pending={pending}
                onSave={onSave}
                onClose={onClose}
                onVerifyingChange={setVerifying}
              />
            ) : (
              <View />
            )}
          </RNHostView>
        </Group>
      </BottomSheet>
    </Host>
  );
}

const styles = StyleSheet.create({
  anchor: { position: 'absolute', width: 1, height: 1 },
  root: { flex: 1 },
  content: { paddingTop: SHEET_CONTENT_TOP_PADDING, paddingHorizontal: Space[5], gap: Space[4] },
  amountField: {
    minHeight: 58,
    borderRadius: Radius.md,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: Space[4],
    gap: Space[2],
  },
  prefix: { fontSize: 22, fontWeight: '600' },
  amountInput: { flex: 1, fontSize: 24, fontWeight: '600', paddingVertical: Space[3] },
  segment: { height: 36 },
  error: { gap: Space[2] },
});
