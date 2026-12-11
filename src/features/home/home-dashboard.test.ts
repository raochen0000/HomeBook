import { describe, expect, it, vi } from 'vitest';

import {
  dailyBudget,
  balanceBarLabelPlacement,
  getHomeCalendar,
  nearestBudgetCategory,
  retryHomeMetric,
  resolveHomeOverview,
  toPulseCardData,
  type HomeDashboard,
} from './home-dashboard';

const dashboard: HomeDashboard = {
  family_id: 'family-1',
  is_owner: true,
  budget_total_amount: 100_000,
  income_amount: 250_000,
  expense_amount: 90_000,
  balance_amount: 160_000,
  transaction_count: 12,
  budget_used_amount: 80_000,
};

describe('home dashboard mapping', () => {
  it('maps the server aggregate to the PulseCard contract', () => {
    expect(toPulseCardData(dashboard)).toEqual({
      hasBudget: true,
      totalCents: 100_000,
      usedCents: 80_000,
      balanceCents: 160_000,
      expenseCents: 90_000,
      incomeCents: 250_000,
      isOwner: true,
    });
  });

  it('uses the cash-flow Hero state when the family has no positive budget', () => {
    expect(toPulseCardData({ ...dashboard, budget_total_amount: null })).toMatchObject({
      hasBudget: false,
      totalCents: 0,
    });
  });
});

describe('home overview view', () => {
  const pending = { isPending: true, isError: false, data: undefined };
  const failed = { isPending: false, isError: true, data: null };
  const noFamily = { isPending: false, isError: false, data: null };

  it('keeps the skeleton only while the dashboard has not settled', () => {
    expect(resolveHomeOverview(pending)).toEqual({ status: 'loading' });
    expect(resolveHomeOverview(failed)).toEqual({ status: 'error' });
  });

  it('treats a settled dashboard with no family as a zero cash-flow card', () => {
    expect(resolveHomeOverview(noFamily)).toEqual({
      status: 'empty',
      pulse: {
        hasBudget: false,
        totalCents: 0,
        usedCents: 0,
        balanceCents: 0,
        expenseCents: 0,
        incomeCents: 0,
        isOwner: false,
      },
    });
  });

  it('treats a month with no entries and no budget as a zero cash-flow card', () => {
    expect(
      resolveHomeOverview({
        isPending: false,
        isError: false,
        data: {
          ...dashboard,
          transaction_count: 0,
          budget_total_amount: null,
          income_amount: 0,
          expense_amount: 0,
          balance_amount: 0,
          budget_used_amount: 0,
        },
      }),
    ).toEqual({
      status: 'empty',
      pulse: {
        hasBudget: false,
        totalCents: 0,
        usedCents: 0,
        balanceCents: 0,
        expenseCents: 0,
        incomeCents: 0,
        isOwner: true,
      },
    });
  });

  it('shows the zero-progress pulse when a budget exists but the month has no entries', () => {
    expect(
      resolveHomeOverview({
        isPending: false,
        isError: false,
        data: {
          ...dashboard,
          transaction_count: 0,
          budget_used_amount: 0,
          income_amount: 0,
          expense_amount: 0,
          balance_amount: 0,
        },
      }).status,
    ).toBe('ready');
  });
});

describe('home metric calculations', () => {
  it('rounds daily allowance in cents and preserves an overage', () => {
    expect(dailyBudget(100_000, 31, 5000)).toEqual({ allowanceCents: 3226, remainingCents: -1774 });
    expect(dailyBudget(100, 28, 0)).toEqual({ allowanceCents: 4, remainingCents: 4 });
  });

  it('selects the highest budget usage including overspending, with a stable tie', () => {
    const categories = [
      { category_id: 'b', amount: 100 },
      { category_id: 'a', amount: 200 },
      { category_id: 'c', amount: 0 },
    ];
    const choose = (items: typeof categories, usage: ReadonlyMap<string, number>) =>
      nearestBudgetCategory(
        items,
        usage,
        items.map((item) => ({ id: item.category_id, status: 'active', type: 'expense' })),
        new Set(),
      );
    expect(
      choose(
        categories,
        new Map([
          ['a', 220],
          ['b', 90],
        ]),
      )?.category_id,
    ).toBe('a');
    expect(
      choose(
        categories,
        new Map([
          ['a', 160],
          ['b', 80],
        ]),
      )?.category_id,
    ).toBe('a');
    expect(
      choose(
        categories,
        new Map([
          ['a', 16],
          ['b', 10],
        ]),
      )?.category_id,
    ).toBe('b');
    expect(choose(categories, new Map())?.category_id).toBe('a');
    expect(choose([], new Map())).toBeNull();
    expect(choose([{ category_id: 'c', amount: 0 }], new Map())).toBeNull();
  });

  it('excludes hidden or archived categories before choosing the highest budget usage', () => {
    const budgets = [
      { category_id: 'archived', amount: 100 },
      { category_id: 'hidden', amount: 100 },
      { category_id: 'visible', amount: 100 },
    ];
    const usage = new Map([
      ['archived', 200],
      ['hidden', 150],
      ['visible', 20],
    ]);
    const categories = [
      { id: 'archived', status: 'archived', type: 'expense' },
      { id: 'hidden', status: 'active', type: 'expense' },
      { id: 'visible', status: 'active', type: 'expense' },
    ];

    expect(nearestBudgetCategory(budgets, usage, categories, new Set(['hidden']))?.category_id).toBe('visible');
    expect(nearestBudgetCategory(budgets, usage, categories, new Set(['hidden', 'visible']))).toBeNull();
  });

  it('waits for the family time zone and uses its calendar at a month boundary', () => {
    const now = new Date('2026-03-01T00:30:00Z');
    expect(getHomeCalendar(undefined, now)).toBeNull();
    expect(getHomeCalendar(null, now)).toBeNull();
    expect(getHomeCalendar({ timezone: 'America/Los_Angeles' }, now)).toMatchObject({
      period: '2026-02',
      todayKey: '2026-02-28',
      yesterdayKey: '2026-02-27',
      tomorrowKey: '2026-03-01',
      daysInMonth: 28,
    });
    expect(getHomeCalendar({ timezone: 'Asia/Shanghai' }, now)).toMatchObject({
      period: '2026-03',
      todayKey: '2026-03-01',
      daysInMonth: 31,
    });
  });

  it('keeps bar text entirely on the fill, the empty track, or outside when neither fits', () => {
    expect(balanceBarLabelPlacement(100, 80, 55)).toBe('fill');
    expect(balanceBarLabelPlacement(100, 20, 55)).toBe('track');
    expect(balanceBarLabelPlacement(100, 50, 55)).toBe('outside');
    expect(balanceBarLabelPlacement(100, 0, 55)).toBe('track');
  });

  it('recovers connectivity and verifies the family before retrying a metric', async () => {
    let ready = false;
    const recover = vi.fn(async () => true);
    const refreshIdentity = vi.fn(async () => {
      ready = true;
    });
    const refreshMetric = vi.fn(async () => {});
    await retryHomeMetric({ recover, isReady: () => ready, identityFailed: false, refreshIdentity, refreshMetric });
    expect(refreshIdentity).toHaveBeenCalledOnce();
    expect(refreshMetric).toHaveBeenCalledOnce();
    expect(refreshIdentity.mock.invocationCallOrder[0]).toBeLessThan(refreshMetric.mock.invocationCallOrder[0]);
  });

  it('does not retry a family metric when recovery or family verification fails', async () => {
    const refreshIdentity = vi.fn(async () => {});
    const refreshMetric = vi.fn(async () => {});
    await retryHomeMetric({
      recover: async () => false,
      isReady: () => false,
      identityFailed: false,
      refreshIdentity,
      refreshMetric,
    });
    expect(refreshIdentity).not.toHaveBeenCalled();
    await retryHomeMetric({
      recover: async () => true,
      isReady: () => false,
      identityFailed: false,
      refreshIdentity,
      refreshMetric,
    });
    expect(refreshIdentity).toHaveBeenCalledOnce();
    expect(refreshMetric).not.toHaveBeenCalled();
  });
});
