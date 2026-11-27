import { describe, expect, it } from 'vitest';

import {
  budgetStatus,
  remainingCategoryAmount,
  initialSummaryPeriod,
  shiftSummaryPeriod,
  navigateSummaryPeriod,
  summaryHeaderProgress,
  summaryRestoredScrollOffset,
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

  it('keeps the reading position when changing months from the header', () => {
    const initial = { period: '2026-11', scrollDistance: 0, keepHeader: false };
    const previous = navigateSummaryPeriod(initial, -1, '2026-09', '2026-11', 320);
    expect(previous).toEqual({ period: '2026-10', scrollDistance: 320, keepHeader: true });
    const earlier = navigateSummaryPeriod(previous, -1, '2026-09', '2026-11', 320);
    expect(earlier).toEqual({ period: '2026-09', scrollDistance: 320, keepHeader: true });
    expect(navigateSummaryPeriod(earlier, -1, '2026-09', '2026-11', 320)).toBe(earlier);
    expect(navigateSummaryPeriod(earlier, 1, '2026-09', '2026-11', null)).toEqual({
      period: '2026-10',
      scrollDistance: 0,
      keepHeader: false,
    });
  });

  it('clamps the restored reading position when the next month has less content', () => {
    expect(summaryRestoredScrollOffset(320, 1500, 800, 100)).toBe(220);
    expect(summaryRestoredScrollOffset(320, 760, 800, 100)).toBe(-40);
    expect(summaryRestoredScrollOffset(320, 600, 800, 100)).toBe(-100);
    expect(summaryRestoredScrollOffset(320, 600, 800, 0)).toBe(0);
  });

  it('finishes the transition with the original gap between the cover and the control', () => {
    // A transparent native header begins with a negative content offset.
    expect(summaryHeaderProgress(-100, 100, 64, 10)).toBe(0);
    expect(summaryHeaderProgress(-73, 100, 64, 10)).toBe(0.5);
    expect(summaryHeaderProgress(-47, 100, 64, 10)).toBeLessThan(1);
    expect(summaryHeaderProgress(-46, 100, 64, 10)).toBe(1);
    expect(summaryHeaderProgress(20, 100, 64, 10)).toBe(1);

    // Opaque headers start at zero; the measured control can grow with text size.
    expect(summaryHeaderProgress(-12, 0, 88, 10)).toBe(0);
    expect(summaryHeaderProgress(39, 0, 88, 10)).toBe(0.5);
    expect(summaryHeaderProgress(78, 0, 88, 10)).toBe(1);
    expect(summaryHeaderProgress(10, 0, 10, 10)).toBe(0);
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
