/**
 * 设计令牌（对齐 docs/DESIGN.md）。
 * 基调：黑白灰做骨架 + 系统蓝做交互（accent），iOS 设置式「灰底白卡」分区。
 * 收支语义色按 DESIGN §2.6：收入=绿、支出=红。
 * theme.ts 的导航与通用组件颜色从这里映射。
 */
import type { BudgetLevel } from '@/lib/budget';
import { useColorScheme } from 'react-native';

export const Radius = {
  sm: 8,
  md: 12,
  lg: 16,
  lgPlus: 20,
  xl: 28,
  full: 9999,
} as const;

/** 自定义排版 fallback（DESIGN §4）：奇数字号 / 行高向下取偶数，实际界面仍优先支持 Dynamic Type。 */
export const Typography = {
  largeTitle: { fontSize: 34, lineHeight: 40, fontWeight: '700' },
  title1: { fontSize: 28, lineHeight: 34, fontWeight: '700' },
  headline: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
  body: { fontSize: 16, lineHeight: 22, fontWeight: '400' },
  subheadline: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  footnote: { fontSize: 12, lineHeight: 18, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  amountHero: { fontSize: 40, lineHeight: 48, fontWeight: '700' },
  amountRow: { fontSize: 16, lineHeight: 22, fontWeight: '600' },
} as const;

/** 8pt 网格的紧凑刻度（DESIGN §6）：旧刻度整体 -2pt。 */
export const Space = {
  1: 2,
  2: 6,
  3: 10,
  4: 14,
  5: 18,
  6: 22,
  8: 30,
  10: 38,
  12: 46,
} as const;

/**
 * iOS 26 原生 NativeTabs 的悬浮 Tab Bar 半透明覆盖在内容之上（不会自动避让），
 * 因此可滚动页面的内容底部需预留此高度，最后一项才能滚到 Tab Bar 上方完整展示。
 * 取值≈悬浮条高度 + 底部安全区 + 余量，对齐首页 @expo/ui 列表的底部留白。
 */
export const TabBarInset = 120;

type StatusColors = {
  surface: string;
  iconBg: string;
  foreground: string;
  body: string;
};

/** 预算预警用 iOS systemOrange：浅色 `#FF9500`，深色 `#FF9F0A`。 */
type WarningColors = StatusColors & { fill: string };

type ButtonColors = {
  bg: string;
  fg: string;
};

type ActionColors = ButtonColors & { pressed: string };

type Palette = {
  income: string;
  expense: string;
  amountIncome: string;
  amountExpense: string;
  overBudget: { fill: string; label: string };
  state: {
    info: StatusColors;
    success: StatusColors;
    warning: WarningColors;
    danger: StatusColors;
  };
  base: string;
  sheet: string;
  card: string;
  elevated: string;
  sheetCard: string;
  textPrimary: string;
  textSecondary: string;
  textHint: string;
  link: string;
  iconMuted: string;
  iconDisabled: string;
  separator: string;
  accent: string;
  accentTint: string;
  onAccent: string;
  tabInactive: string;
  primaryButton: ActionColors;
  secondaryButton: ActionColors;
  outlineButtonPressed: string;
  disabledButton: ButtonColors;
  destructiveButton: ButtonColors;
  field: string;
  fieldBorder: string;
  pressed: string;
  controlTrack: string;
  unreadBadge: string;
  chart: {
    highlight: string;
    balance: string;
    negativeBalance: string;
    previous: string;
    guide: string;
    onSeries: string;
  };
  bannerTint: string;
  shadow: string;
  cardPill: string;
  skeleton: string;
  toastBorder: string;
};

/** 固定色资产及覆盖照片的前景，其颜色语义独立于操作按钮。 */
export const FixedColors = {
  onCategory: '#FFFFFF',
  onPhoto: '#FFFFFF',
  onPhotoSecondary: 'rgba(255,255,255,0.85)',
  photoBadge: 'rgba(255,255,255,0.22)',
  photoBadgeBorder: 'rgba(255,255,255,0.35)',
  coverGradient: 'linear-gradient(145deg, #3C9FFE, #0169D4)',
  coverScrim: 'linear-gradient(180deg, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.06) 42%, rgba(0,0,0,0.40) 100%)',
  dialogScrim: 'rgba(0,0,0,0.45)',
  qrBackground: '#FFFFFF',
  qrForeground: '#000000',
} as const;

export const palettes = {
  light: {
    income: '#2FA36B',
    expense: '#E2563D',
    amountIncome: '#176F46',
    amountExpense: '#D9001B',
    overBudget: { fill: '#D9001B', label: '#FFFFFF' },
    state: {
      info: { surface: '#D6E6FA', iconBg: '#BCD6F6', foreground: '#24558F', body: '#3B5C80' },
      success: { surface: '#D3EBDD', iconBg: '#B5DDCA', foreground: '#1B5D42', body: '#37644F' },
      warning: { surface: '#F5E3BC', iconBg: '#EDD19B', foreground: '#FF9500', body: '#FF9500', fill: '#FF9500' },
      danger: { surface: '#F7DDE5', iconBg: '#EEB8C8', foreground: '#8C2341', body: '#85485C' },
    },
    base: '#F2F1F5',
    sheet: '#F2F1F5',
    card: '#FFFFFF',
    elevated: '#F2F1F5',
    sheetCard: '#FFFFFF',
    textPrimary: '#1C1C1E',
    textSecondary: '#515967',
    textHint: '#626B78',
    link: '#005BC4',
    iconMuted: '#787F8B',
    iconDisabled: '#A8AFB9',
    separator: '#DDDFE5',
    accent: '#0066D6',
    accentTint: '#E3EFFF',
    onAccent: '#FFFFFF',
    tabInactive: '#646570',
    primaryButton: { bg: '#0066D6', fg: '#FFFFFF', pressed: '#0054B3' },
    secondaryButton: { bg: '#EAF3FF', fg: '#0055AD', pressed: '#D8E9FF' },
    outlineButtonPressed: '#D8E9FF',
    disabledButton: { bg: '#E9EBEF', fg: '#626A76' },
    destructiveButton: { bg: '#A32E4B', fg: '#FFFFFF' },
    field: '#F5F5F8',
    fieldBorder: '#808593',
    pressed: '#E8EAF0',
    controlTrack: '#DADFE7',
    unreadBadge: '#D84037',
    chart: {
      highlight: '#0066D6',
      balance: '#0066D6',
      negativeBalance: '#B93826',
      previous: '#626B78',
      guide: '#626B78',
      onSeries: '#FFFFFF',
    },
    bannerTint: '#EEEEF2',
    shadow: 'rgba(0,0,0,0.06)',
    cardPill: '#EEEEF2',
    skeleton: '#E8EAF0',
    toastBorder: 'rgba(0,0,0,0.08)',
  },
  dark: {
    income: '#46C98A',
    expense: '#FF7461',
    amountIncome: '#46C98A',
    amountExpense: '#FF5860',
    overBudget: { fill: '#FF5860', label: '#271019' },
    state: {
      info: { surface: '#1C3048', iconBg: '#294A70', foreground: '#ABD1FF', body: '#A1B9D5' },
      success: { surface: '#18362B', iconBg: '#285242', foreground: '#A0DDBF', body: '#8DBAA4' },
      warning: { surface: '#392C16', iconBg: '#563F1B', foreground: '#FF9F0A', body: '#FF9F0A', fill: '#FF9F0A' },
      danger: { surface: '#452332', iconBg: '#652E45', foreground: '#FFB8CC', body: '#D8A1B2' },
    },
    base: '#000000',
    sheet: '#1C1C1E',
    card: '#1C1C1E',
    elevated: '#2C2C2E',
    sheetCard: '#2C2C2E',
    textPrimary: '#FFFFFF',
    textSecondary: '#B8C0CC',
    textHint: '#A2A9B5',
    link: '#78B8FF',
    iconMuted: '#858E9B',
    iconDisabled: '#666E7B',
    separator: '#3B3D45',
    accent: '#69ACFF',
    accentTint: '#1B3658',
    onAccent: '#071628',
    tabInactive: '#A2A2AC',
    primaryButton: { bg: '#006DDD', fg: '#FFFFFF', pressed: '#0066D6' },
    secondaryButton: { bg: '#162D4A', fg: '#8CC6FF', pressed: '#214063' },
    outlineButtonPressed: '#162D4A',
    disabledButton: { bg: '#30343B', fg: '#A2AAB6' },
    destructiveButton: { bg: '#DF6F89', fg: '#271019' },
    field: '#222226',
    fieldBorder: '#737B89',
    pressed: '#383A42',
    controlTrack: '#454D5A',
    unreadBadge: '#FF7065',
    chart: {
      highlight: '#69ACFF',
      balance: '#69ACFF',
      negativeBalance: '#FF7461',
      previous: '#A2A9B5',
      guide: '#A2A9B5',
      onSeries: '#1C1C1E',
    },
    bannerTint: '#303136',
    shadow: 'rgba(0,0,0,0.4)',
    cardPill: '#303136',
    skeleton: '#383A42',
    toastBorder: 'rgba(255,255,255,0.12)',
  },
} satisfies Record<'light' | 'dark', Palette>;

export function budgetProgressColor(palette: Palette, level: BudgetLevel): string {
  switch (level) {
    case 'danger':
      return palette.overBudget.fill;
    case 'warning':
      return palette.state.warning.fill;
    case 'normal':
      return palette.accent;
  }
}

/**
 * 分类识别色（DESIGN §2.8）。
 * 支出预设色浅色 / 夜间使用同一色值；收入绿仍按主题分开。
 * 相近的旧令牌与所属预设色使用同一色值，避免未折叠的历史 key 画出另一套颜色。
 */
export const CategoryColors = {
  light: {
    medical: '#FF453A',
    periwinkle: '#FF453A',
    food: '#FF9F0A',
    apricot: '#FF9F0A',
    coral: '#FF9F0A',
    amber: '#FF9F0A',
    home: '#FFD60A',
    mint: '#FFD60A',
    olive: '#FFD60A',
    education: '#30D158',
    sky: '#30D158',
    aqua: '#30D158',
    cyan: '#64D2FF',
    transit: '#0A84FF',
    slate: '#0A84FF',
    entertainment: '#5E5CE6',
    plum: '#5E5CE6',
    lavender: '#5E5CE6',
    shopping: '#FF375F',
    rose: '#FF375F',
    social: '#BF5AF2',
    saving: '#AC8E68',
    ochre: '#AC8E68',
    sand: '#AC8E68',
    other: '#8E8E93',
    incomeGeneric: '#2C7A4E',
  },
  dark: {
    medical: '#FF453A',
    periwinkle: '#FF453A',
    food: '#FF9F0A',
    apricot: '#FF9F0A',
    coral: '#FF9F0A',
    amber: '#FF9F0A',
    home: '#FFD60A',
    mint: '#FFD60A',
    olive: '#FFD60A',
    education: '#30D158',
    sky: '#30D158',
    aqua: '#30D158',
    cyan: '#64D2FF',
    transit: '#0A84FF',
    slate: '#0A84FF',
    entertainment: '#5E5CE6',
    plum: '#5E5CE6',
    lavender: '#5E5CE6',
    shopping: '#FF375F',
    rose: '#FF375F',
    social: '#BF5AF2',
    saving: '#AC8E68',
    ochre: '#AC8E68',
    sand: '#AC8E68',
    other: '#8E8E93',
    incomeGeneric: '#2F7A50',
  },
} as const;

export type CategoryColorKey = keyof typeof CategoryColors.light;

export function usePalette(): Palette {
  const scheme = useColorScheme();
  return palettes[scheme === 'dark' ? 'dark' : 'light'];
}

/**
 * pageSheet 内部的语义调色板：Sheet 自身成为独立表面，内容卡片再抬高一层。
 * 仅用于 `presentationStyle="pageSheet"` 的内容树，避免影响普通页面的层级。
 */
export function useSheetPalette(): Palette {
  const palette = usePalette();
  return { ...palette, base: palette.sheet, card: palette.sheetCard };
}

export function useCategoryColors() {
  const scheme = useColorScheme();
  return scheme === 'dark' ? CategoryColors.dark : CategoryColors.light;
}

/**
 * 成员头像回退色块底色（无头像时的首字母 / person.fill 图标底）。4 色循环，按 id 稳定取色。
 *
 * DESIGN §3.0：
 * - 铁律 4——Light / Night 各自取值，不共用同一 hex。
 * - 铁律 3 /§1.2「红绿只在收支」——避开红 / 绿 / 琥珀语义色。旧值里 `#46C98A` 恰为
 *   `dark.expense`、`#F5A623` 恰为 `light.warning`，头像撞成「支出红 / 预警琥珀」，已换成
 *   teal / pink（槽位不变，老用户的回退色仍落在同一 hash 槽，只是换了非语义色相）。
 * 圆底其上的图标 / 文字恒为 `#FFFFFF`（§2.8 豁免，不随主题翻转）。
 */
export const AvatarTints = {
  light: ['#5AA7F0', '#33B0A5', '#E28CAE', '#9B6DD6'],
  dark: ['#6FB4F2', '#4CC3B7', '#EDA3C0', '#AD85E0'],
} as const;

export function useAvatarTints(): readonly string[] {
  const scheme = useColorScheme();
  return scheme === 'dark' ? AvatarTints.dark : AvatarTints.light;
}
