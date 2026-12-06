import { beforeEach, describe, expect, it, vi } from 'vitest';

import { saveBudget } from './budgets';
import { createRecurringRule, generateDueRecurring, updateRecurringRule } from './recurring';
import { createGoal, deleteGoal, savingsDeposit, savingsWithdraw, updateGoal } from './savings';
import { createTransaction, updateTransaction } from './transactions';

type CapturedRequest = { target: string; body: unknown; headers: Record<string, string> };
const { requests } = vi.hoisted((): { requests: CapturedRequest[] } => ({ requests: [] }));

vi.mock('@/features/family/currency-context', () => ({ useFamilyCurrency: () => ({ code: 'USD' }) }));
vi.mock('@/lib/supabase', () => {
  const request = (target: string) => {
    const entry: CapturedRequest = {
      target,
      body: undefined,
      headers: {},
    };
    requests.push(entry);
    const chain = {
      insert(body: unknown) {
        entry.body = body;
        return chain;
      },
      update(body: unknown) {
        entry.body = body;
        return chain;
      },
      eq() {
        return chain;
      },
      select() {
        return chain;
      },
      single() {
        return chain;
      },
      setHeader(name: string, value: string) {
        entry.headers[name] = value;
        return chain;
      },
      then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
        return Promise.resolve({ data: { id: 'saved' }, error: null }).then(resolve, reject);
      },
    };
    return chain;
  };
  return {
    supabase: {
      from: (target: string) => request(target),
      rpc: (target: string, body: unknown) => {
        const chain = request(target);
        const entry = requests.at(-1);
        if (entry) entry.body = body;
        return chain;
      },
    },
  };
});

describe('currency guard request boundary', () => {
  beforeEach(() => {
    requests.length = 0;
  });

  it('sends the currency seen on transaction drafts without writing it as a transaction field', async () => {
    await createTransaction({
      family_id: 'family',
      recorder_user_id: 'member',
      type: 'expense',
      amount: 1234,
      category_id: 'category',
      note: null,
      occurred_at: '2026-11-19T00:00:00Z',
      expectedCurrency: 'USD',
    });
    await updateTransaction({
      id: 'transaction',
      recorder_user_id: 'member',
      type: 'expense',
      amount: 1234,
      category_id: 'category',
      note: null,
      occurred_at: '2026-11-19T00:00:00Z',
      expectedCurrency: 'GBP',
    });
    expect(requests.map((item) => item.headers['x-homebook-currency'])).toEqual(['USD', 'GBP']);
    expect(requests[0].body).not.toHaveProperty('expectedCurrency');
    expect(requests[1].body).not.toHaveProperty('expectedCurrency');
  });

  it('carries currency through budget, savings, recurring and catch-up writes', async () => {
    await saveBudget({
      familyId: 'family',
      period: '2026-11',
      totalAmount: 10000,
      alertEnabled: true,
      categories: [],
      continues: true,
      expectedPeriod: null,
      expectedRevision: 0,
      expectedCurrency: 'AUD',
    });
    await createGoal({ family_id: 'family', name: 'Goal', target_amount: 10000, expectedCurrency: 'CAD' });
    await savingsDeposit('goal', 100, 1, 'SGD');
    await createRecurringRule({
      family_id: 'family',
      recorder_user_id: 'member',
      created_by: 'member',
      type: 'expense',
      amount: 200,
      category_id: 'category',
      note: null,
      frequency: 'monthly',
      scheduled_minute: 0,
      day_of_month: 1,
      month_of_year: null,
      start_date: '2026-11-01',
      end_date: null,
      expectedCurrency: 'HKD',
    });
    await generateDueRecurring('HKD');
    expect(requests.map((item) => [item.target, item.headers['x-homebook-currency']])).toEqual([
      ['save_family_budget', 'AUD'],
      ['savings_goals', 'CAD'],
      ['savings_deposit', 'SGD'],
      ['recurring_transactions', 'HKD'],
      ['generate_due_recurring_transactions', 'HKD'],
    ]);
    expect(requests[1].body).not.toHaveProperty('expectedCurrency');
    expect(requests[3].body).not.toHaveProperty('expectedCurrency');
  });

  it('guards edits, withdrawals and deletion of saved balances', async () => {
    await updateGoal('goal', { target_amount: 25000 }, 'NZD');
    await savingsWithdraw('goal', 100, 1, 'TWD');
    await deleteGoal('goal', 'AUD');
    await updateRecurringRule({ id: 'rule', amount: 200, expectedCurrency: 'MYR' });
    expect(requests.map((item) => [item.target, item.headers['x-homebook-currency']])).toEqual([
      ['savings_goals', 'NZD'],
      ['savings_withdraw', 'TWD'],
      ['delete_savings_goal', 'AUD'],
      ['recurring_transactions', 'MYR'],
    ]);
    expect(requests[3].body).not.toHaveProperty('expectedCurrency');
  });
});
