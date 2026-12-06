import { describe, expect, it } from 'vitest';

import { effectiveBudget, onceFallbackAmount, resumeBudgetAmount, shiftPeriod } from './budget';

const rows = [
  { period: '2026-01', continues: true, total_amount: 8000 },
  { period: '2026-08', continues: false, total_amount: 12000 },
  { period: '2026-10', continues: true, total_amount: 9000 },
];

describe('effective budget', () => {
  it('keeps months before the first plan empty and carries a plan forward', () => {
    expect(effectiveBudget(rows, '2025-12')).toBeNull();
    expect(effectiveBudget(rows, '2026-07')?.total_amount).toBe(8000);
  });

  it('uses a one-month amount only in that month, then returns to the earlier plan', () => {
    expect(effectiveBudget(rows, '2026-08')?.total_amount).toBe(12000);
    expect(effectiveBudget(rows, '2026-09')?.total_amount).toBe(8000);
    expect(resumeBudgetAmount(rows, '2026-08')).toBe(8000);
    expect(resumeBudgetAmount(rows, '2026-07')).toBeNull();
  });

  it('lets a later repeating plan replace the months after it', () => {
    expect(effectiveBudget(rows, '2026-10')?.total_amount).toBe(9000);
    expect(effectiveBudget(rows, '2027-01')?.total_amount).toBe(9000);
  });

  it('names the saved amount next month returns to when this month is one-off', () => {
    expect(onceFallbackAmount(rows, '2026-06')).toBe(8000);
    expect(onceFallbackAmount(rows, '2026-07')).toBe(12000);
    expect(onceFallbackAmount(rows, '2026-08')).toBe(8000);
    expect(onceFallbackAmount([], '2026-12')).toBeNull();
    expect(
      onceFallbackAmount(
        [
          { period: '2026-12', continues: true, total_amount: 8000 },
          { period: '2027-01', continues: true, total_amount: 10000 },
        ],
        '2026-12',
      ),
    ).toBe(10000);
  });

  it('shifts a period across the year boundary', () => {
    expect(shiftPeriod('2026-12', 1)).toBe('2027-01');
    expect(shiftPeriod('2026-01', -1)).toBe('2025-12');
  });
});
