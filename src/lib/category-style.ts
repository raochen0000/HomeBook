/**
 * 分类识别色。
 * 颜色属于一级分类；二级展示时继承一级。收入分类共用一色。
 * 系统支出分类按中文原名映射。自定义支出一级保存预设令牌或 `#RRGGBB`。
 * 旧的 24 色令牌在读取时并入所属预设色。
 */
import type { CategoryColorKey } from '@/constants/design';

const SAVING_NAMES = new Set(['储蓄·目标存入', '储蓄·目标取出']);

/** 系统分类原名 → 识别色。自定义分类即使同名，也以已保存的 color_key 为准。 */
const NAME_TO_COLOR: Record<string, CategoryColorKey> = {
  餐饮: 'food',
  交通: 'transit',
  购物: 'shopping',
  居家: 'home',
  娱乐: 'entertainment',
  医疗: 'medical',
  教育: 'education',
  人情: 'social',
  其他支出: 'other',
  未分类: 'other',
  '储蓄·目标存入': 'saving',
  '储蓄·目标取出': 'saving',
  工资: 'incomeGeneric',
  奖金: 'incomeGeneric',
  理财: 'incomeGeneric',
  其他收入: 'incomeGeneric',
};

/**
 * 支出色板。顺序就是选择器从左到右、从上到下的顺序，第一项是新建一级时的默认色。
 * 红、橙、黄、绿、青、蓝、紫、粉、浅紫、棕、灰。
 */
export const EXPENSE_COLOR_OPTIONS = [
  'medical',
  'food',
  'home',
  'education',
  'cyan',
  'transit',
  'entertainment',
  'shopping',
  'social',
  'saving',
  'other',
] as const satisfies readonly CategoryColorKey[];

export type ExpenseColorOption = (typeof EXPENSE_COLOR_OPTIONS)[number];

/** 自定义分类可以写入数据库的颜色令牌。十六进制自定义色另外允许。旧令牌仍可留在库里，读取时再折叠。 */
export const PERSISTED_CATEGORY_COLORS = [
  ...EXPENSE_COLOR_OPTIONS,
  'incomeGeneric',
] as const satisfies readonly CategoryColorKey[];

export type CustomCategoryColorKey = (typeof PERSISTED_CATEGORY_COLORS)[number] | `#${string}`;

export type CategoryColorRef = CategoryColorKey | `#${string}`;

const PERSISTED_CATEGORY_COLOR_SET = new Set<string>(PERSISTED_CATEGORY_COLORS);

/** 支出分类上的旧令牌 → 预设色。收入绿若出现在支出上，改记到居家，避免和收入图标撞色。 */
const LEGACY_EXPENSE_COLOR: Record<string, (typeof PERSISTED_CATEGORY_COLORS)[number]> = {
  food: 'food',
  apricot: 'food',
  amber: 'food',
  coral: 'food',
  shopping: 'shopping',
  rose: 'shopping',
  social: 'social',
  entertainment: 'entertainment',
  plum: 'entertainment',
  lavender: 'entertainment',
  periwinkle: 'medical',
  medical: 'medical',
  transit: 'transit',
  slate: 'transit',
  sky: 'education',
  aqua: 'education',
  education: 'education',
  mint: 'home',
  home: 'home',
  olive: 'home',
  ochre: 'saving',
  sand: 'saving',
  saving: 'saving',
  incomeGeneric: 'home',
};

const HEX_COLOR = /^#([0-9A-Fa-f]{6})([0-9A-Fa-f]{2})?$/;

type ColorSource = {
  name: string;
  type: 'income' | 'expense';
  color_key?: string | null;
};

export function normalizeCategoryHex(value: string): `#${string}` | null {
  const match = HEX_COLOR.exec(value.trim());
  if (!match?.[1]) return null;
  return `#${match[1].toUpperCase()}`;
}

/** 把取色器结果收成预设令牌；对不上预设时保留 `#RRGGBB`。 */
export function categoryColorChoice(
  value: string,
  swatches: { readonly [K in ExpenseColorOption]: string },
): CustomCategoryColorKey {
  const hex = normalizeCategoryHex(value);
  if (!hex) return EXPENSE_COLOR_OPTIONS[0];
  const preset = EXPENSE_COLOR_OPTIONS.find((key) => swatches[key].toUpperCase() === hex);
  return preset ?? hex;
}

/** 把一个分类自身当作一级来解析。二级应先找到一级，再调用本函数。 */
export function categoryColorKey(name: string, type: 'income' | 'expense', colorKey?: string | null): CategoryColorRef {
  if (SAVING_NAMES.has(name)) return 'saving';
  if (type === 'income') return 'incomeGeneric';
  if (name === '其他支出' || name === '未分类') return 'other';
  const hex = colorKey ? normalizeCategoryHex(colorKey) : null;
  if (hex) return hex;
  if (colorKey && colorKey !== 'incomeGeneric' && PERSISTED_CATEGORY_COLOR_SET.has(colorKey)) {
    return colorKey as CategoryColorKey;
  }
  if (colorKey && LEGACY_EXPENSE_COLOR[colorKey]) return LEGACY_EXPENSE_COLOR[colorKey];
  return NAME_TO_COLOR[name] ?? 'other';
}

export function persistedCategoryColorKey(colorKey: string): CustomCategoryColorKey {
  const hex = normalizeCategoryHex(colorKey);
  if (hex) return hex;
  if (colorKey !== 'incomeGeneric' && PERSISTED_CATEGORY_COLOR_SET.has(colorKey)) {
    return colorKey as CustomCategoryColorKey;
  }
  const mapped = LEGACY_EXPENSE_COLOR[colorKey];
  if (mapped && PERSISTED_CATEGORY_COLOR_SET.has(mapped)) return mapped;
  return EXPENSE_COLOR_OPTIONS[0];
}

export function categorySwatchColor(colors: Readonly<Record<string, string>>, key: string): string {
  const hex = normalizeCategoryHex(key);
  if (hex) return hex;
  return colors[key] ?? colors.other ?? '#8E8E93';
}

/** 新建或移动到某个一级下面时要保存的颜色。新的支出一级用色板第一色，二级跟随一级，收入固定一色。 */
export function placementCategoryColorKey(input: {
  type: 'income' | 'expense';
  parent?: ColorSource | null;
}): CustomCategoryColorKey {
  if (input.parent) {
    return persistedCategoryColorKey(categoryColorKey(input.parent.name, input.parent.type, input.parent.color_key));
  }
  if (input.type === 'income') return 'incomeGeneric';
  return EXPENSE_COLOR_OPTIONS[0];
}

/** 兜底 SF Symbol（分类无 icon 时）。 */
export function categorySymbol(icon: string | null, type: 'income' | 'expense'): string {
  if (icon) return icon;
  return type === 'income' ? 'plus.circle.fill' : 'circle.fill';
}
