import { Stack } from 'expo-router';
import { BudgetScreen } from '@/features/budget/budget-sheet';
import { t, useLocalePreference } from '@/i18n';

export default function Screen() {
  useLocalePreference();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('budget.screen') }} />
      <BudgetScreen />
    </>
  );
}
