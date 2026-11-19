import { Stack } from 'expo-router';
import { CategoryManageScreen } from '@/features/category/manage-sheet';
import { t, useLocalePreference } from '@/i18n';

export default function Screen() {
  useLocalePreference();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: t('category.title') }} />
      <CategoryManageScreen />
    </>
  );
}
