import { Stack } from 'expo-router';

import { IncomeGoalsScreen } from '@/features/income-goals/income-goals-screen';
import { t, useLocalePreference } from '@/i18n';

export default function Screen() {
  useLocalePreference();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('report.incomeTarget') }} />
      <IncomeGoalsScreen />
    </>
  );
}
