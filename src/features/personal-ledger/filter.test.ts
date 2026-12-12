import { describe, expect, it } from 'vitest';

import { EMPTY_FILTERS } from '@/lib/search';

import { filterPersonalEntries } from './filter';
import {
  isEntryInput,
  personalDailyTotals,
  samePersonalEntryInput,
  personalTotals,
  type PersonalBook,
  type PersonalEntry,
} from './model';

function entry(id: string, occurredAt: string, change: Partial<PersonalEntry> = {}): PersonalEntry {
  return {
    id,
    type: 'expense',
    amount: 375,
    note: 'Lunch',
    category_id: 'food',
    occurred_at: occurredAt,
    created_at: occurredAt,
    updated_at: occurredAt,
    ...change,
  };
}

describe('personal ledger', () => {
  it('calculates full-day net amounts before paging and uses the ledger midnight', () => {
    const expenses = Array.from({ length: 31 }, (_, i) => entry(String(i), '2026-11-30T16:00:00Z', { amount: 100 }));
    const totals = personalDailyTotals(
      [
        ...expenses,
        entry('salary', '2026-12-01T00:20:00Z', { type: 'income', category_id: 'salary', amount: 500 }),
        entry('earlier', '2026-11-30T15:59:59Z'),
      ],
      'Asia/Shanghai',
    );
    expect(totals.get('2026-12-01')).toBe(-2600);
    expect(totals.get('2026-11-30')).toBe(-375);
  });

  it('confirms an uncertain insert only when all saved fields match the draft', () => {
    const original = entry('draft', '2026-12-12T00:30:00+08:00');
    expect(samePersonalEntryInput(original, { ...original, occurred_at: '2026-12-11T16:30:00.000Z' })).toBe(true);
    for (const changed of [
      { amount: 12000 },
      { note: null },
      { category_id: 'home' },
      { type: 'income' as const },
      { occurred_at: '2026-12-11T16:31:00Z' },
    ]) {
      expect(samePersonalEntryInput(original, { ...original, ...changed })).toBe(false);
    }
  });

  it('validates whole cents and category ownership by transaction type', () => {
    const valid = entry('food', '2026-12-01T00:00:00Z');
    expect(isEntryInput(valid)).toBe(true);
    expect(isEntryInput({ ...valid, amount: 3.75 })).toBe(false);
    expect(isEntryInput({ ...valid, type: 'income' })).toBe(false);
  });

  it('uses the saved ledger date on opposite sides of midnight and combines search filters', () => {
    const book: PersonalBook = {
      currency_code: 'USD',
      timezone: 'Asia/Shanghai',
      entries: [
        entry('november', '2026-11-30T15:59:59Z'),
        entry('december', '2026-11-30T16:00:00Z'),
        entry('large', '2026-12-01T10:00:00Z', { amount: 4000 }),
        entry('salary', '2026-12-01T10:00:00Z', { category_id: 'salary', type: 'income' }),
      ],
    };
    const items = filterPersonalEntries(
      book,
      { ...EMPTY_FILTERS, datePreset: 'thisMonth', keyword: '餐饮', amountMaxYuan: '3.75' },
      (id) => (id === 'food' ? ['餐饮', 'Dining'] : ['工资', 'Salary']),
      new Date('2026-12-01T10:00:00Z'),
    );
    expect(items.map(({ id }) => id)).toEqual(['december']);
    expect(personalTotals(items)).toEqual({ expense: 375, income: 0, net: -375 });
  });

  it('matches a keyword phrase within a note or category name, without joining the fields', () => {
    const occurredAt = '2026-12-11T11:00:00Z';
    const book: PersonalBook = {
      currency_code: 'USD',
      timezone: 'UTC',
      entries: [entry('lunch', occurredAt, { note: 'Team Lunch at noon' })],
    };
    const search = (keyword: string) =>
      filterPersonalEntries(book, { ...EMPTY_FILTERS, keyword }, () => ['餐饮', 'Eating Out']);

    expect(search('TEAM LUNCH')).toHaveLength(1);
    expect(search('eating out')).toHaveLength(1);
    expect(search('out team')).toHaveLength(0);
    expect(search('餐饮 eating')).toHaveLength(0);
  });
});
