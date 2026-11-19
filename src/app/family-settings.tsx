import { Stack } from 'expo-router';

import { FamilySettingsScreen } from '@/features/family/settings-sheet';
import { t, useLocalePreference } from '@/i18n';

export default function FamilySettingsPage() {
  useLocalePreference();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('family.settings') }} />
      <FamilySettingsScreen />
    </>
  );
}
