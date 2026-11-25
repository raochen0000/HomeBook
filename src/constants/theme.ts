import '@/global.css';

import { Platform } from 'react-native';

import { palettes } from '@/constants/design';

function themeColors(palette: (typeof palettes)['light' | 'dark']) {
  return {
    text: palette.textPrimary,
    textSecondary: palette.textSecondary,
    link: palette.link,
    tabActive: palette.accent,
    tabInactive: palette.tabInactive,
    background: palette.card,
    backgroundElement: palette.cardPill,
    backgroundSelected: palette.accentTint,
  };
}

export const Colors = {
  light: themeColors(palettes.light),
  dark: themeColors(palettes.dark),
} as const;

export type ThemeColor = keyof typeof Colors.light & keyof typeof Colors.dark;

export const Fonts = Platform.select({
  ios: {
    /** iOS `UIFontDescriptorSystemDesignDefault` */
    sans: 'system-ui',
    /** iOS `UIFontDescriptorSystemDesignSerif` */
    serif: 'ui-serif',
    /** iOS `UIFontDescriptorSystemDesignRounded` */
    rounded: 'ui-rounded',
    /** iOS `UIFontDescriptorSystemDesignMonospaced` */
    mono: 'ui-monospace',
  },
  default: {
    sans: 'normal',
    serif: 'serif',
    rounded: 'normal',
    mono: 'monospace',
  },
  web: {
    sans: 'var(--font-display)',
    serif: 'var(--font-serif)',
    rounded: 'var(--font-rounded)',
    mono: 'var(--font-mono)',
  },
});

export const Spacing = {
  half: 2,
  one: 4,
  two: 8,
  three: 16,
  four: 24,
  five: 32,
  six: 64,
} as const;

export const MaxContentWidth = 800;
