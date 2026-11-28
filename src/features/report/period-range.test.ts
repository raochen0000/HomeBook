import { describe, expect, it } from 'vitest';

import { customRange, previousEqualRange } from './period-range';

describe('report period range', () => {
  it('normalizes a custom range to local midnights and an exclusive end', () => {
    const range = customRange(new Date(2026, 2, 10, 15), new Date(2026, 2, 1, 8));
    expect(range.start).toEqual(new Date(2026, 2, 1));
    expect(range.end).toEqual(new Date(2026, 2, 11));
    expect(range.label).toBe('2026/3/1–3/10');
  });

  it('builds the previous range with the same number of calendar days', () => {
    const range = previousEqualRange(new Date(2026, 2, 1), new Date(2026, 3, 1));
    expect(range.start).toEqual(new Date(2026, 0, 29));
    expect(range.end).toEqual(new Date(2026, 2, 1));
    expect(range.label).toBe('2026/1/29–2/28');
  });
});
