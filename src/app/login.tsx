import { Stack } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { View } from 'react-native';

import { ToastHost } from '@/components/toast';
import { Space } from '@/constants/design';
import { LoginScreen } from '@/features/auth/login-screen';
import { t } from '@/i18n';
import { usesNativeGlassHeader } from '@/lib/native-header';

export default function LoginRoute() {
  const headerHeight = useHeaderHeight();
  const toastTop = (usesNativeGlassHeader ? headerHeight : 0) + Space[2];

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ headerShown: true, title: t('personal.signIn'), animation: 'slide_from_right' }} />
      <LoginScreen />
      <ToastHost top={toastTop} />
    </View>
  );
}
