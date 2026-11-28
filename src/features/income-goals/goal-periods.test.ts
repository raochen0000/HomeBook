import { describe, expect, it } from 'vitest';

import { goalPeriodKeys } from './goal-periods';

describe('family income goal calendar', () => {
  it('uses the household time zone at the year boundary', () => {
    const instant = new Date('2026-12-31T16:00:00Z');
    expect(goalPeriodKeys('Asia/Shanghai', instant)).toEqual({
      year: 2027,
      monthStart: '2027-01-01',
      nextMonthStart: '2027-02-01',
      yearStart: '2027-01-01',
      previousStart: '2026-12-31',
      end: '2027-01-02',
    });
    expect(goalPeriodKeys('America/Los_Angeles', instant)).toEqual({
      year: 2026,
      monthStart: '2026-12-01',
      nextMonthStart: '2027-01-01',
      yearStart: '2026-01-01',
      previousStart: '2025-12-31',
      end: '2027-01-01',
    });
  });
});
