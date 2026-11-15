/**
 * 搜索入口（流程 14）：顶栏 🔍 跳转到独立搜索路由。
 */
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { HeaderGlassSurface } from '@/components/header-glass-surface';
import { t } from '@/i18n';

import { usePalette } from '@/constants/design';

type SearchContextValue = { openSearch: () => void };

const SearchCtx = createContext<SearchContextValue>({ openSearch: () => {} });

export function useSearch() {
  return useContext(SearchCtx);
}

export function SearchProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const value = useMemo(() => ({ openSearch: () => router.push('/search') }), [router]);
  return <SearchCtx.Provider value={value}>{children}</SearchCtx.Provider>;
}

/** 顶栏右上角 🔍（流程 14 入口）。 */
export function HeaderSearchButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const palette = usePalette();
  const { openSearch } = useSearch();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('search.placeholder')}
      onPress={openSearch}
      style={[styles.button, style]}
    >
      <HeaderGlassSurface />
      <SymbolView name="magnifyingglass" tintColor={palette.textPrimary} size={22} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
