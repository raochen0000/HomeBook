import { DarkTheme, DefaultTheme, Stack, ThemeProvider, usePathname, useRouter, type Href } from 'expo-router';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useColorScheme } from 'react-native';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';

import { LaunchScreenOverlay } from '@/components/launch-screen';
import { ToastHost } from '@/components/toast';
import { NotificationGate } from '@/features/notifications/notification-gate';
import { FamilyCurrencyProvider } from '@/features/family/currency-context';
import { useNotificationObserver } from '@/features/notifications/use-notification-observer';
import { usePushRegistration } from '@/features/notifications/use-push-registration';
import { useRecurringCatchup } from '@/features/record/use-recurring-catchup';
import { SearchProvider } from '@/features/search/search-provider';
import { ReportInsightsProvider } from '@/features/report/insights-context';
import { ThemePreferenceProvider, useThemePreference } from '@/features/settings/theme-preference';
import { FamilyLiveSyncHost } from '@/features/sync/use-family-live-sync';
import { PersonalLedgerProvider, usePersonalLedger } from '@/features/personal-ledger/provider';
import { QueryCacheProvider } from '@/features/sync/query-cache-provider';
import { CacheStatusNotice } from '@/features/sync/cache-status';
import { localePathRef, LocalePreferenceProvider, pendingLocaleRestoreRef, useLocalePreference } from '@/i18n';
import { SessionProvider, useSession } from '@/lib/auth';
import { usesNativeGlassHeader } from '@/lib/native-header';

export default function RootLayout() {
  return (
    <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <ThemePreferenceProvider>
        <LocalePreferenceProvider>
          <SessionProvider>
            <QueryCacheProvider>
              <FamilyCurrencyProvider>
                <PersonalLedgerProvider>
                  <AppShell />
                </PersonalLedgerProvider>
              </FamilyCurrencyProvider>
            </QueryCacheProvider>
          </SessionProvider>
        </LocalePreferenceProvider>
      </ThemePreferenceProvider>
    </SafeAreaProvider>
  );
}

/**
 * 仍有全局 t() 调用的原生页面不会订阅 locale Context；语言变化时重建导航壳，
 * 让 NativeTabs / SwiftUI Host 与所有已挂载页面使用同一份新文案。
 */
function RestoreLocaleRoute() {
  const { locale } = useLocalePreference();
  const router = useRouter();
  const previousLocale = useRef(locale);
  useLayoutEffect(() => {
    if (previousLocale.current === locale) return;
    previousLocale.current = locale;
    const path = pendingLocaleRestoreRef.current;
    pendingLocaleRestoreRef.current = null;
    if (!path) return;
    requestAnimationFrame(() => router.replace(path as Href));
  }, [locale, router]);
  return null;
}

/** Provider 内层：依赖 QueryClient / session 的根级副作用与导航壳。 */
function AppShell() {
  const colorScheme = useColorScheme();
  const { restored: themePreferenceRestored } = useThemePreference();
  const { locale } = useLocalePreference();
  const pathname = usePathname();
  useEffect(() => {
    localePathRef.current = pathname;
  }, [pathname]);
  const { session, loading, offline } = useSession();
  const ledger = usePersonalLedger();
  const hasFamily = !!ledger.familyId;
  const signedIn = !loading && !!session;
  const signedOut = !loading && !session;
  const showLaunchScreen = loading || !themePreferenceRestored;

  // 推送设备令牌注册（层级二骨架）：PUSH_DELIVERY_ENABLED 关时 no-op；APNs 配好翻开即通。
  usePushRegistration(hasFamily);
  // 前台、后台点按与冷启动的系统推送统一跳转到通知对应的安全 App 内页面。
  useNotificationObserver(signedIn);

  // 定时收支补记（PRD §18）：登录态下 App 前台触发一次幂等补记（按天节流）。
  useRecurringCatchup();

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      {/* 搜索入口上下文：各 Tab 顶栏 🔍 共用跳转逻辑（流程 14）。 */}
      <SearchProvider>
        <ReportInsightsProvider key={session?.user.id ?? 'signed-out'}>
          <Stack
            key={locale}
            screenOptions={{
              headerShown: false,
              headerBackButtonDisplayMode: 'minimal',
              ...(usesNativeGlassHeader
                ? {
                    headerTransparent: true,
                    headerBlurEffect: 'systemThinMaterial',
                    scrollEdgeEffects: { top: 'hidden' },
                  }
                : {}),
            }}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="search" />
            <Stack.Screen name="about" />
            <Stack.Screen name="help" />
            <Stack.Screen name="settings/record" />
            <Stack.Screen name="settings/report-cards" />
            <Stack.Protected guard={signedIn && hasFamily}>
              <Stack.Screen name="family-members" />
              <Stack.Screen name="family-settings" />
              <Stack.Screen name="categories" />
              <Stack.Screen name="budget" />
              <Stack.Screen name="income-targets" />
              <Stack.Screen name="savings" />

              <Stack.Screen name="settings/notifications" />
              <Stack.Screen name="settings/recurring" />
            </Stack.Protected>
            <Stack.Protected guard={ledger.isFamilyBook}>
              <Stack.Screen name="summary" />
              <Stack.Screen name="report/[view]" />
            </Stack.Protected>
            <Stack.Protected guard={!ledger.isFamilyBook}>
              <Stack.Screen name="report/personal-category" />
            </Stack.Protected>
            <Stack.Protected guard={signedIn}>
              <Stack.Screen name="feedback" />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && ledger.canManagePersonalCloud}>
              <Stack.Screen name="settings/cloud-sync" />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && !offline}>
              <Stack.Screen name="account/index" />
              <Stack.Screen name="account/email" />
              <Stack.Screen name="account/apple" />
              <Stack.Screen name="account/password" />
            </Stack.Protected>
            <Stack.Protected guard={signedOut}>
              <Stack.Screen name="login" />
            </Stack.Protected>
          </Stack>
          <RestoreLocaleRoute />
        </ReportInsightsProvider>
      </SearchProvider>
      {/* 已登录：家庭协作同步（Realtime 门铃 + 回前台重拉）与关键通知兜底。 */}
      {session && !offline ? <FamilyLiveSyncHost /> : null}
      {session ? <NotificationGate /> : null}
      {session ? <CacheStatusNotice key={pathname} /> : null}
      <ToastHost />
      {showLaunchScreen ? <LaunchScreenOverlay /> : null}
    </ThemeProvider>
  );
}
