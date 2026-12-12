import { usePersonalLedger } from '@/features/personal-ledger/provider';
/**
 * G10 记账设置（PRD §18.3.1 / DESIGN §10.5）。原生 SwiftUI List/Section 实现。
 *
 * 个人级偏好，改动即时落库、无「保存」按钮（accounting_preferences，服务端持久化，乐观更新）：
 *   - 记账偏好：默认记账类型 / 记一笔后行为（Picker 下拉）、金额隐私模式（开关）；金额恒显角分不设开关。
 *   - 报表：报表卡片（显隐 + 拖动排序，子页）。
 */
import { Section } from '@expo/ui/swift-ui';
import { Stack, useRouter, type Href } from 'expo-router';
import { Alert, View } from 'react-native';

import {
  DEFAULT_ACCOUNTING_PREFS,
  useAccountingPrefs,
  useSaveAccountingPrefs,
  type AfterRecordBehavior,
  type DefaultTxnType,
} from '@/api';
import { alertOk, t } from '@/i18n';
import { usePalette } from '@/constants/design';
import { InfoCaption, MenuRow, Row, SettingsList, ToggleRow } from '@/features/settings/native-list';

export default function RecordSettingsScreen() {
  const palette = usePalette();
  const router = useRouter();
  const ledger = usePersonalLedger();
  const { data } = useAccountingPrefs(ledger.isFamilyBook);
  const save = useSaveAccountingPrefs();

  // 加载中 / 行不存在时回落默认；乐观更新让控件即时响应。
  const prefs = ledger.isFamilyBook ? (data ?? DEFAULT_ACCOUNTING_PREFS) : ledger.preferences;
  const change = (next: typeof prefs) => {
    if (ledger.isFamilyBook) save.mutate(next);
    else void ledger.savePreferences(next).catch(() => Alert.alert(t('personal.localError'), undefined, alertOk()));
  };

  return (
    <View style={{ flex: 1, backgroundColor: palette.base }}>
      <Stack.Screen options={{ headerShown: true, title: t('settings.recordSettings') }} />
      <SettingsList>
        <Section title={t('settings.recordPrefs')} footer={<InfoCaption text={t('settings.amountPrivacyHint')} />}>
          <MenuRow<DefaultTxnType>
            icon="arrow.left.arrow.right"
            label={t('settings.defaultType')}
            selection={prefs.default_txn_type}
            tintColor={palette.textSecondary}
            onSelectionChange={(v) => change({ ...prefs, default_txn_type: v })}
            options={[
              { value: 'expense', label: t('record.expense') },
              { value: 'income', label: t('record.income') },
            ]}
          />
          <MenuRow<AfterRecordBehavior>
            icon="checkmark.circle"
            label={t('settings.afterRecord')}
            selection={prefs.after_record_behavior}
            tintColor={palette.textSecondary}
            onSelectionChange={(v) => change({ ...prefs, after_record_behavior: v })}
            options={[
              { value: 'close', label: t('settings.afterClose') },
              { value: 'continue', label: t('settings.afterContinue') },
            ]}
          />
          <ToggleRow
            icon="eye.slash.fill"
            label={t('settings.amountPrivacy')}
            value={prefs.amount_privacy}
            onValueChange={(v) => change({ ...prefs, amount_privacy: v })}
          />
        </Section>

        {ledger.isFamilyBook ? (
          <Section title={t('settings.homeSection')} footer={<InfoCaption text={t('settings.summaryBannerHint')} />}>
            <ToggleRow
              icon="doc.text.fill"
              label={t('settings.summaryBanner')}
              value={prefs.show_monthly_summary_entry}
              onValueChange={(v) => change({ ...prefs, show_monthly_summary_entry: v })}
            />
          </Section>
        ) : null}

        <Section
          title={t('settings.reportsSection')}
          footer={
            <InfoCaption
              text={t(ledger.isFamilyBook ? 'settings.reportCardsHint' : 'settings.personalReportCardsHint')}
            />
          }
        >
          <Row
            icon="rectangle.grid.1x2.fill"
            label={t('settings.reportCards')}
            onPress={() => router.push('/settings/report-cards' as Href)}
          />
        </Section>
      </SettingsList>
    </View>
  );
}
