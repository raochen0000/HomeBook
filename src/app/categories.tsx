import { useSheetPalette } from '@/constants/design';
import { CategoryManageScreen } from '@/features/category/manage-sheet';
import { t, useLocalePreference } from '@/i18n';
import { pageColoredHeaderOptions } from '@/lib/native-header';
import { Stack, useLocalSearchParams } from 'expo-router';

export default function Screen() {
  useLocalePreference();
  const palette = useSheetPalette();
  const { type } = useLocalSearchParams<{ type?: string }>();
  return (
    <>
      <Stack.Screen
        options={{ headerShown: true, title: t('category.title'), ...pageColoredHeaderOptions(palette.base) }}
      />
      <CategoryManageScreen initialType={type === 'income' ? 'income' : 'expense'} />
    </>
  );
}
