import { describe, expect, it } from 'vitest';

import type { Category, CategoryLayout } from '@/api/categories';

import { buildCategoryHierarchy, displayedCategoryColorKey } from './category-hierarchy';
import {
  categoryColorChoice,
  categoryColorKey,
  categorySwatchColor,
  persistedCategoryColorKey,
  placementCategoryColorKey,
} from './category-style';

const SWATCHES = {
  medical: '#FF453A',
  food: '#FF9F0A',
  home: '#FFD60A',
  education: '#30D158',
  cyan: '#64D2FF',
  transit: '#0A84FF',
  entertainment: '#5E5CE6',
  shopping: '#FF375F',
  social: '#BF5AF2',
  saving: '#AC8E68',
  other: '#8E8E93',
} as const;

function category(id: string, name: string, colorKey: string | null = null, system = true): Category {
  return {
    id,
    name,
    status: 'active',
    type: 'expense',
    family_id: system ? null : 'family',
    is_system: system,
    icon: null,
    color_key: colorKey,
    created_at: '',
    updated_at: '',
  };
}

function layout(categoryId: string, parentId: string | null): CategoryLayout {
  return {
    family_id: 'family',
    category_id: categoryId,
    parent_category_id: parentId,
    is_group: parentId === null,
    legacy_entry: false,
    created_at: '',
  };
}

describe('category colors', () => {
  it('keeps system expense categories on separated hues', () => {
    expect(categoryColorKey('餐饮', 'expense', null)).toBe('food');
    expect(categoryColorKey('交通', 'expense', null)).toBe('transit');
    expect(categoryColorKey('购物', 'expense', null)).toBe('shopping');
    expect(categoryColorKey('居家', 'expense', null)).toBe('home');
    expect(categoryColorKey('娱乐', 'expense', null)).toBe('entertainment');
    expect(categoryColorKey('医疗', 'expense', null)).toBe('medical');
    expect(categoryColorKey('教育', 'expense', null)).toBe('education');
    expect(categoryColorKey('人情', 'expense', null)).toBe('social');
    expect(categoryColorKey('其他支出', 'expense', null)).toBe('other');
    expect(
      new Set([
        categoryColorKey('居家', 'expense', null),
        categoryColorKey('教育', 'expense', null),
        categoryColorKey('工资', 'income', null),
        categoryColorKey('购物', 'expense', null),
        categoryColorKey('人情', 'expense', null),
      ]).size,
    ).toBe(5);
  });

  it('shares one income color and keeps savings brown', () => {
    expect(categoryColorKey('工资', 'income', null)).toBe('incomeGeneric');
    expect(categoryColorKey('理财', 'income', 'food')).toBe('incomeGeneric');
    expect(categoryColorKey('储蓄·目标取出', 'income', null)).toBe('saving');
    expect(categoryColorKey('储蓄·目标存入', 'expense', null)).toBe('saving');
  });

  it('folds legacy expense tokens into a preset color', () => {
    expect(categoryColorKey('水果', 'expense', 'apricot')).toBe('food');
    expect(categoryColorKey('礼物', 'expense', 'rose')).toBe('shopping');
    expect(categoryColorKey('课程', 'expense', 'mint')).toBe('home');
    expect(categoryColorKey('误用收入绿', 'expense', 'incomeGeneric')).toBe('home');
  });

  it('keeps an explicit preset or custom hex on a new expense category', () => {
    expect(categoryColorKey('宠物', 'expense', 'cyan')).toBe('cyan');
    expect(categoryColorKey('宠物', 'expense', 'other')).toBe('other');
    expect(categoryColorKey('宠物', 'expense', '#ab12ef')).toBe('#AB12EF');
    expect(categorySwatchColor(SWATCHES, '#ab12ef')).toBe('#AB12EF');
    expect(categorySwatchColor(SWATCHES, 'food')).toBe('#FF9F0A');
  });

  it('maps a picker color back to its preset and keeps any other hex', () => {
    expect(categoryColorChoice('#FF453A', SWATCHES)).toBe('medical');
    expect(categoryColorChoice('#112233ff', SWATCHES)).toBe('#112233');
    expect(persistedCategoryColorKey('apricot')).toBe('food');
    expect(persistedCategoryColorKey('#00ff00')).toBe('#00FF00');
  });

  it('uses the first palette color for a new expense root and inherits the parent color', () => {
    expect(placementCategoryColorKey({ type: 'expense', parent: null })).toBe('medical');
    expect(
      placementCategoryColorKey({
        type: 'expense',
        parent: { name: '餐饮', type: 'expense', color_key: null },
      }),
    ).toBe('food');
    expect(
      placementCategoryColorKey({
        type: 'expense',
        parent: { name: '其他支出', type: 'expense', color_key: null },
      }),
    ).toBe('other');
    expect(
      placementCategoryColorKey({
        type: 'expense',
        parent: { name: '宠物', type: 'expense', color_key: '#445566' },
      }),
    ).toBe('#445566');
    expect(placementCategoryColorKey({ type: 'income', parent: null })).toBe('incomeGeneric');
  });

  it('shows a child with the parent color even when its saved token differs', () => {
    const tree = buildCategoryHierarchy(
      [category('food', '餐饮'), category('breakfast', '早餐', 'plum', false)],
      [layout('breakfast', 'food')],
    );
    expect(displayedCategoryColorKey('breakfast', tree, { name: '早餐', type: 'expense' })).toBe('food');
    expect(displayedCategoryColorKey('food', tree, { name: '餐饮', type: 'expense' })).toBe('food');
    expect(
      persistedCategoryColorKey(displayedCategoryColorKey('breakfast', tree, { name: '早餐', type: 'expense' })),
    ).toBe('food');
  });
});
