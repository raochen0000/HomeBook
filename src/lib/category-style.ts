/**
 * 分类识别色。
 * 颜色属于一级分类；二级展示时继承一级。收入分类共用一色，且不给支出使用。
 * 系统分类按中文原名映射；自定义一级保存颜色令牌。旧的 24 色令牌在读取时并入家族色。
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

/** 支出一级可分配的家族色。用完后按此顺序重复，不再发明相近色。 */
export const EXPENSE_FAMILY_COLORS = [
  'food',
  'transit',
  'shopping',
  'home',
  'entertainment',
  'medical',
  'education',
  'social',
] as const satisfies readonly CategoryColorKey[];

export type ExpenseFamilyColorKey = (typeof EXPENSE_FAMILY_COLORS)[number];

/** 自定义分类可以写入数据库的颜色令牌。旧令牌仍可留在库里，读取时再折叠。 */
export const PERSISTED_CATEGORY_COLORS = [
  ...EXPENSE_FAMILY_COLORS,
  'incomeGeneric',
  'saving',
  'other',
] as const satisfies readonly CategoryColorKey[];

export type CustomCategoryColorKey = (typeof PERSISTED_CATEGORY_COLORS)[number];

const PERSISTED_CATEGORY_COLOR_SET = new Set<string>(PERSISTED_CATEGORY_COLORS);

/** 支出分类上的旧令牌 → 家族色。收入绿若出现在支出上，改记到居家，避免和收入图标撞色。 */
const LEGACY_EXPENSE_COLOR: Record<string, ExpenseFamilyColorKey | 'saving'> = {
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

type ColorSource = {
  name: string;
  type: 'income' | 'expense';
  color_key?: string | null;
};

/** 把一个分类自身当作一级来解析。二级应先找到一级，再调用本函数。 */
export function categoryColorKey(name: string, type: 'income' | 'expense', colorKey?: string | null): CategoryColorKey {
  if (SAVING_NAMES.has(name)) return 'saving';
  if (type === 'income') return 'incomeGeneric';
  if (name === '其他支出' || name === '未分类') return 'other';
  if (!colorKey && NAME_TO_COLOR[name]) return NAME_TO_COLOR[name];
  if (colorKey && LEGACY_EXPENSE_COLOR[colorKey]) return LEGACY_EXPENSE_COLOR[colorKey];
  return NAME_TO_COLOR[name] ?? 'other';
}

export function persistedCategoryColorKey(colorKey: CategoryColorKey): CustomCategoryColorKey {
  if (PERSISTED_CATEGORY_COLOR_SET.has(colorKey)) return colorKey as CustomCategoryColorKey;
  const mapped = LEGACY_EXPENSE_COLOR[colorKey];
  if (mapped && PERSISTED_CATEGORY_COLOR_SET.has(mapped)) return mapped;
  return 'food';
}

/** 在当前家庭的支出一级里选用得最少的家族色；次数相同则按调色板顺序。 */
export function assignExpenseFamilyColor(roots: readonly ColorSource[]): ExpenseFamilyColorKey {
  const counts = new Map<ExpenseFamilyColorKey, number>(EXPENSE_FAMILY_COLORS.map((key) => [key, 0]));
  for (const root of roots) {
    if (root.type !== 'expense') continue;
    const key = categoryColorKey(root.name, 'expense', root.color_key);
    if (!counts.has(key as ExpenseFamilyColorKey)) continue;
    const familyKey = key as ExpenseFamilyColorKey;
    counts.set(familyKey, (counts.get(familyKey) ?? 0) + 1);
  }
  let best: ExpenseFamilyColorKey = EXPENSE_FAMILY_COLORS[0];
  let bestCount = Number.POSITIVE_INFINITY;
  for (const key of EXPENSE_FAMILY_COLORS) {
    const count = counts.get(key) ?? 0;
    if (count < bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

/** 新建或移动分类时要保存的颜色：二级跟随一级，收入固定一色，新的支出一级取最少使用色。 */
export function placementCategoryColorKey(input: {
  type: 'income' | 'expense';
  parent?: ColorSource | null;
  roots: readonly ColorSource[];
}): CustomCategoryColorKey {
  if (input.parent) {
    return persistedCategoryColorKey(categoryColorKey(input.parent.name, input.parent.type, input.parent.color_key));
  }
  if (input.type === 'income') return 'incomeGeneric';
  return assignExpenseFamilyColor(input.roots);
}

/** 兜底 SF Symbol（分类无 icon 时）。 */
export function categorySymbol(icon: string | null, type: 'income' | 'expense'): string {
  if (icon) return icon;
  return type === 'income' ? 'plus.circle.fill' : 'circle.fill';
}
