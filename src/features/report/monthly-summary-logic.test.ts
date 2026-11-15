import { describe, expect, it } from 'vitest';

import {
  budgetStatus,
  remainingCategoryAmount,
  initialSummaryPeriod,
  shiftSummaryPeriod,
  selectAttentionBudget,
} from './monthly-summary-logic';

describe('monthly summary', () => {
  it('normalizes invalid and future deep-link periods', () => {
    for (const value of [
      undefined,
      null,
      ['2026-10'],
      '2026-00',
      '2026-13',
      '2026-1',
      '0000-10',
      '2027-01',
      '2026-10-extra',
    ]) {
      expect(initialSummaryPeriod(value, '2026-11')).toBe('2026-11');
    }
    expect(initialSummaryPeriod('2026-10', '2026-11')).toBe('2026-10');
    expect(initialSummaryPeriod('2026-11', '2026-11')).toBe('2026-11');
  });

  it('steps across years without device-time-zone date conversion', () => {
    expect(shiftSummaryPeriod('2026-01', -1)).toBe('2025-12');
    expect(shiftSummaryPeriod('2026-12', 1)).toBe('2027-01');
    expect(shiftSummaryPeriod('2026-10', 1)).toBe('2026-11');
    expect(shiftSummaryPeriod('0099-12', 1)).toBe('0100-01');
  });

  it('selects the highest budget ratio, preserving ties and skipping unset budgets', () => {
    const categories = [
      { category_id: 'zero', amount: 0 },
      { category_id: 'below', amount: 100 },
      { category_id: 'warning', amount: 100 },
      { category_id: 'over', amount: 200 },
      { category_id: 'tie', amount: 100 },
    ];
    const usage = new Map([
      ['zero', 500],
      ['below', 79],
      ['warning', 80],
      ['over', 250],
      ['tie', 125],
    ]);
    expect(selectAttentionBudget(categories, usage)).toEqual({ id: 'over', used: 250, total: 200 });
    expect(selectAttentionBudget(categories, undefined)).toBeUndefined();
    expect(selectAttentionBudget(categories, new Map())).toBeUndefined();
  });

  it('calculates the remainder using the complete total', () => {
    expect(remainingCategoryAmount(1000, [{ categoryId: 'a', amount: 700, previousAmount: 0 }])).toBe(300);
    expect(remainingCategoryAmount(0, [])).toBe(0);
  });

  it('uses the existing budget thresholds and handles zero budgets', () => {
    expect(budgetStatus(799, 1000)).toBe('normal');
    expect(budgetStatus(800, 1000)).toBe('warning');
    expect(budgetStatus(1000, 1000)).toBe('warning');
    expect(budgetStatus(1001, 1000)).toBe('danger');
    expect(budgetStatus(0, 0)).toBeNull();
  });
});
