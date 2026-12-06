import { describe, expect, it } from 'vitest';

import type { Category, CategoryLayout } from '@/api/categories';

import { buildCategoryHierarchy, displayedCategoryColorKey } from './category-hierarchy';
import { assignExpenseFamilyColor, categoryColorKey, placementCategoryColorKey } from './category-style';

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

describe('category family colors', () => {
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

  it('folds legacy expense tokens into a family color', () => {
    expect(categoryColorKey('水果', 'expense', 'apricot')).toBe('food');
    expect(categoryColorKey('礼物', 'expense', 'rose')).toBe('shopping');
    expect(categoryColorKey('课程', 'expense', 'mint')).toBe('home');
    expect(categoryColorKey('误用收入绿', 'expense', 'incomeGeneric')).toBe('home');
  });

  it('assigns the least used expense family color and repeats in palette order', () => {
    expect(assignExpenseFamilyColor([{ name: '餐饮', type: 'expense', color_key: null }])).toBe('transit');
    const systemRoots = ['餐饮', '交通', '购物', '居家', '娱乐', '医疗', '教育', '人情'].map((name) => ({
      name,
      type: 'expense' as const,
      color_key: null,
    }));
    expect(assignExpenseFamilyColor(systemRoots)).toBe('food');
    expect(assignExpenseFamilyColor([...systemRoots, { name: '宠物', type: 'expense', color_key: 'food' }])).toBe(
      'transit',
    );
  });

  it('inherits the parent color and gives new income categories the shared color', () => {
    expect(
      placementCategoryColorKey({
        type: 'expense',
        parent: { name: '餐饮', type: 'expense', color_key: null },
        roots: [],
      }),
    ).toBe('food');
    expect(
      placementCategoryColorKey({
        type: 'expense',
        parent: { name: '其他支出', type: 'expense', color_key: null },
        roots: [],
      }),
    ).toBe('other');
    expect(placementCategoryColorKey({ type: 'income', parent: null, roots: [] })).toBe('incomeGeneric');
  });

  it('shows a child with the parent color even when its saved token differs', () => {
    const tree = buildCategoryHierarchy(
      [category('food', '餐饮'), category('breakfast', '早餐', 'plum', false)],
      [layout('breakfast', 'food')],
    );
    expect(displayedCategoryColorKey('breakfast', tree, { name: '早餐', type: 'expense' })).toBe('food');
    expect(displayedCategoryColorKey('food', tree, { name: '餐饮', type: 'expense' })).toBe('food');
  });
});
