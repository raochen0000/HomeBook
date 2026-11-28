import { describe, expect, it } from 'vitest';
import {
  effectiveIncomeTarget,
  incomeGoalInputValue,
  incomeTypeTotals,
  parseIncomeGoalAmount,
  sumOrdinaryIncome,
} from './income-planning';

describe('income planning', () => {
  it('resolves recurring months, one-month overrides, stops, and independent years without backfilling', () => {
    const records = [
      { period_type: 'month', period_start: '2026-01-01', continues: true, amount: 100 },
      { period_type: 'month', period_start: '2026-03-01', continues: false, amount: 200 },
      { period_type: 'month', period_start: '2026-06-01', continues: true, amount: 0 },
      { period_type: 'year', period_start: '2026-01-01', continues: false, amount: 1200 },
    ];
    expect(effectiveIncomeTarget(records, 'month', '2025-12-01')).toBeNull();
    expect(effectiveIncomeTarget(records, 'month', '2026-02-01')?.amount).toBe(100);
    expect(effectiveIncomeTarget(records, 'month', '2026-03-01')?.amount).toBe(200);
    expect(effectiveIncomeTarget(records, 'month', '2026-04-01')?.amount).toBe(100);
    expect(effectiveIncomeTarget(records, 'month', '2026-07-01')?.amount).toBe(0);
    expect(effectiveIncomeTarget(records, 'year', '2026-01-01')?.amount).toBe(1200);
    expect(effectiveIncomeTarget(records, 'year', '2027-01-01')).toBeNull();
  });
  it('uses recorded category attributes and keeps unmarked income separate', () => {
    expect(
      incomeTypeTotals(
        [
          { categoryId: 'salary', amount: 100 },
          { categoryId: 'dividend', amount: 30 },
          { categoryId: 'unknown', amount: 20 },
          { categoryId: 'archived', amount: 10 },
        ],
        [
          { category_id: 'salary', income_type: 'active' },
          { category_id: 'dividend', income_type: 'passive' },
          { category_id: 'archived', income_type: 'passive' },
        ],
      ),
    ).toEqual({ active: 100, passive: 40, unclassified: 20 });
  });
  it('counts ordinary income only within the selected family calendar range', () => {
    const days = [
      { date: '2026-10-31', incomeNormalAmount: 100 },
      { date: '2026-11-01', incomeNormalAmount: 200 },
      { date: '2026-11-27', incomeNormalAmount: 300 },
      { date: '2026-11-28', incomeNormalAmount: 400 },
    ];
    expect(sumOrdinaryIncome(days, '2026-11-01', '2026-11-28')).toBe(500);
    expect(sumOrdinaryIncome(days, '2026-01-01', '2026-11-28')).toBe(600);
  });
  it('validates currency input without silently rounding extra decimals', () => {
    expect(parseIncomeGoalAmount('')).toBe(0);
    expect(parseIncomeGoalAmount('16600')).toBe(1660000);
    expect(parseIncomeGoalAmount('12.34')).toBe(1234);
    expect(parseIncomeGoalAmount('12,34')).toBe(1234);
    expect(parseIncomeGoalAmount('.5')).toBe(50);
    expect(parseIncomeGoalAmount('0.29')).toBe(29);
    expect(parseIncomeGoalAmount('90071992547409.90')).toBe(9007199254740990);
    expect(parseIncomeGoalAmount('90071992547409.91')).toBe(Number.MAX_SAFE_INTEGER);
    expect(incomeGoalInputValue(9007199254740990)).toBe('90071992547409.90');
    expect(incomeGoalInputValue(Number.MAX_SAFE_INTEGER)).toBe('90071992547409.91');
    expect(parseIncomeGoalAmount('1.234')).toBeNull();
    expect(parseIncomeGoalAmount('1,234.56')).toBeNull();
    expect(parseIncomeGoalAmount('-1')).toBeNull();
    expect(parseIncomeGoalAmount('90071992547409.92')).toBeNull();
  });
});
