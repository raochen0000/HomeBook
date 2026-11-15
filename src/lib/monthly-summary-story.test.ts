import { describe, expect, it } from 'vitest';

import { parseMonthlySummaryStory } from './monthly-summary-story';

const id = '00000000-0000-4000-8000-000000000001';
const category = { categoryId: id, amount: 1250, previousAmount: 0 };
const expense = { id, categoryId: id, amount: 1250, occurredAt: '2026-11-15T09:00:00+08:00' };
const valid = { previousCount: 0, participantCount: 1, categories: [category], growth: category, expenses: [expense] };

describe('monthly summary response validation', () => {
  it('accepts real zero totals and empty months', () => {
    expect(parseMonthlySummaryStory(valid)).toEqual(valid);
    const empty = { previousCount: 0, participantCount: 0, categories: [], growth: null, expenses: [] };
    expect(parseMonthlySummaryStory(empty)).toEqual(empty);
  });

  it.each([null, [], {}, { ...valid, previousCount: undefined }, { ...valid, growth: undefined }])(
    'rejects a missing response or missing required fields',
    (value) => expect(() => parseMonthlySummaryStory(value)).toThrow('Invalid monthly summary data'),
  );

  it.each([-1, 0.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, '1250', null])(
    'rejects unsafe or nonnumeric amounts instead of converting them to zero',
    (amount) => expect(() => parseMonthlySummaryStory({ ...valid, categories: [{ ...category, amount }] })).toThrow(),
  );

  it('rejects invalid identifiers, timestamps and unbounded arrays', () => {
    expect(() => parseMonthlySummaryStory({ ...valid, expenses: [{ ...expense, id: 'not-a-uuid' }] })).toThrow();
    for (const occurredAt of ['yesterday', '2026-11-15', '2026-15-55T00:00:00Z']) {
      expect(() => parseMonthlySummaryStory({ ...valid, expenses: [{ ...expense, occurredAt }] })).toThrow();
    }
    expect(() =>
      parseMonthlySummaryStory({ ...valid, categories: [category, category, category, category] }),
    ).toThrow();
    expect(() => parseMonthlySummaryStory({ ...valid, expenses: [expense, expense, expense, expense] })).toThrow();
  });

  it('does not include financial payloads in its error', () => {
    expect(() => parseMonthlySummaryStory({ ...valid, participantCount: 'private-payload' })).toThrow(
      /^Invalid monthly summary data$/,
    );
  });
});
