import { useQuery } from '@tanstack/react-query';
import { queryKeys } from '@/api/keys';
import { fetchPersonalLedgerSettings, withCloudDeadline } from '@/features/personal-ledger/cloud';
import { Section } from '@expo/ui/swift-ui';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { usePalette } from '@/constants/design';
import { usePersonalLedger } from '@/features/personal-ledger/provider';
import { InfoCaption, Row, SettingsList } from '@/features/settings/native-list';
import { alertOk, t } from '@/i18n';
import { useSession } from '@/lib/auth';

export default function CloudSyncScreen() {
  const palette = usePalette();
  const { session } = useSession();
  const ledger = usePersonalLedger();
  const [syncError, setSyncError] = useState(false);
  const device = ledger.deviceBook;
  const userId = session?.user.id;
  const metadata = useQuery({
    queryKey: queryKeys.personalCloudSettings(userId),
    enabled: !!userId && ledger.canManagePersonalCloud && ledger.online,
    networkMode: 'always',
    queryFn: ({ signal }) => {
      if (!userId) throw new Error('Personal ledger account unavailable');
      return withCloudDeadline(12_000, (deadline) => fetchPersonalLedgerSettings(userId, deadline), signal);
    },
  });
  const cloud = metadata.data;
  const checked = metadata.isSuccess && !metadata.isFetching && ledger.sourceReady;
  const unavailable =
    metadata.error &&
    'code' in metadata.error &&
    (metadata.error.code === 'PGRST205' || metadata.error.code === '42P01');
  function retry() {
    setSyncError(false);
    void ledger.refresh();
    if (ledger.online) void metadata.refetch();
  }
  const pending = !!device?.pending;
  const canCheck = ledger.online && !ledger.syncing && !metadata.isFetching;
  const mismatch = !!(
    device?.entries.length &&
    cloud &&
    (device.currency_code !== cloud.currency_code || device.timezone !== cloud.timezone)
  );

  function enable(upload: boolean, merge = false) {
    setSyncError(false);
    void ledger
      .enableCloud(upload, merge)
      .then((result) => {
        void metadata.refetch();
        if (result === 'mismatch') Alert.alert(t('personal.sync'), t('personal.mismatch'), alertOk());
        if (result === 'merge-required') Alert.alert(t('personal.sync'), t('personal.mergeRequired'), alertOk());
      })
      .catch(() => setSyncError(true));
  }

  const showUpload =
    canCheck &&
    ledger.sourceReady &&
    !unavailable &&
    !!device &&
    (pending || checked) &&
    !ledger.foreignImport &&
    (pending || ((!cloud || device.entries.length > 0) && !mismatch));
  const summary = device
    ? t('personal.deviceSummary', {
        count: device.entries.length,
        currency: device.currency_code,
        timezone: device.timezone,
      })
    : null;
  let message = t(ledger.online ? 'personal.preserveDevice' : 'record.networkRetry');
  if (ledger.cloudEnabled) message = t('personal.disableDeviceHint');
  if (ledger.online && !checked) {
    message = t(unavailable ? 'personal.cloudUnavailable' : 'personal.cloudCheckFailed');
  }
  if (!device) message = t('personal.localError');
  if (metadata.isFetching) message = t('personal.checkingCloud');
  if (mismatch) message = t('personal.mismatch');
  if (syncError) message = t('personal.syncFailed');
  if (pending) message = t('personal.pendingSync');
  if (ledger.foreignImport) message = t('personal.otherAccount');
  if (ledger.syncing) message = t('personal.syncing');

  return (
    <View style={{ flex: 1, backgroundColor: palette.base }}>
      <Stack.Screen options={{ headerShown: true, title: t('personal.sync') }} />
      <SettingsList>
        <Section footer={<InfoCaption text={t('personal.syncBody')} />}>
          <Row
            icon="icloud"
            label={t('personal.sync')}
            value={t(ledger.cloudEnabled ? 'personal.syncOn' : 'personal.syncOff')}
            trailing="none"
          />
          {session?.user.email ? (
            <Row icon="person.crop.circle" label={t('personal.account')} value={session.user.email} trailing="none" />
          ) : null}
        </Section>
        <Section footer={summary ? <InfoCaption text={message} /> : undefined}>
          <InfoCaption text={summary ?? message} />
          {showUpload ? (
            <Row
              icon="icloud.and.arrow.up"
              label={t(pending ? 'common.retry' : cloud ? 'personal.merge' : 'personal.upload')}
              onPress={() => {
                if (pending) {
                  enable(true);
                  return;
                }
                Alert.alert(
                  t(cloud ? 'personal.merge' : 'personal.upload'),
                  `${summary ?? ''}\n${t('personal.syncBody')}`,
                  [
                    { text: t('common.cancel'), style: 'cancel' },
                    { text: t('common.ok'), onPress: () => enable(true, !!cloud) },
                  ],
                );
              }}
            />
          ) : null}
          {canCheck && checked && cloud && !ledger.cloudEnabled && (!pending || ledger.foreignImport) ? (
            <Row icon="icloud" label={t('personal.openCloud')} onPress={() => enable(false)} />
          ) : null}
          {!ledger.syncing && !metadata.isFetching && (!device || (canCheck && !checked)) ? (
            <Row icon="arrow.clockwise" label={t('common.retry')} onPress={retry} />
          ) : null}
          {ledger.cloudEnabled && !ledger.syncing ? (
            <Row
              icon="iphone"
              label={t('personal.continueDevice')}
              onPress={() => {
                void ledger.useDeviceBook().catch(() => setSyncError(true));
              }}
            />
          ) : null}
        </Section>
      </SettingsList>
    </View>
  );
}
