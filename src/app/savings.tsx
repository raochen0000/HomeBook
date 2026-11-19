import { Stack, useLocalSearchParams } from 'expo-router';
import { SavingsScreen } from '@/features/savings/savings-sheet';
import { t, useLocalePreference } from '@/i18n';

export default function Screen() {
  const { goalId } = useLocalSearchParams<{ goalId?: string }>();
  useLocalePreference();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('savings.title') }} />
      <SavingsScreen initialGoalId={goalId} />
    </>
  );
}
