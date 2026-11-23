import { describe, expect, it } from 'vitest';

import { addDays, localDateKey, startOfLocalDay } from './local-date';

describe('local-date', () => {
  it('zeros the time of day without changing the calendar date', () => {
    const start = startOfLocalDay(new Date(2026, 2, 8, 15, 45, 30, 12));
    expect(start).toEqual(new Date(2026, 2, 8));
  });

  it('adds calendar days and keeps the original time', () => {
    expect(addDays(new Date(2026, 0, 31, 9, 30), 1)).toEqual(new Date(2026, 1, 1, 9, 30));
    expect(addDays(new Date(2026, 2, 8, 9, 30), -29)).toEqual(new Date(2026, 1, 7, 9, 30));
  });

  it('formats the local calendar day', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDateKey(new Date(2026, 10, 12))).toBe('2026-11-12');
  });
});
