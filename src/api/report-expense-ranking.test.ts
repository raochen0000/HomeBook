import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Database } from '@/lib/database.types';

import { fetchReportExpenseRanking, fetchReportExpenseRankingSummary } from './analytics';

const fetchMock = vi.hoisted(() => vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>());

vi.mock('@/lib/supabase', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return {
    supabase: createClient<Database>('https://homebook.invalid', 'test-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: fetchMock },
    }),
  };
});

const scope = {
  familyId: '00000000-0000-0000-0001-000000000001',
  timeZone: 'America/New_York',
  start: '2026-03-07',
  end: '2026-03-10',
  memberIds: ['00000000-0000-0000-0002-000000000001'],
  categoryIds: ['00000000-0000-0000-0003-000000000001'],
};

function respondWith(rows: unknown[]) {
  fetchMock.mockResolvedValueOnce(Response.json(rows));
}

function requestParams(callIndex = 0) {
  const request = fetchMock.mock.calls[callIndex]?.[0];
  return new URL(request instanceof Request ? request.url : String(request)).searchParams;
}

describe('fetchReportExpenseRanking', () => {
  beforeEach(() => fetchMock.mockReset());

  it('requests only the matching normal expenses in the family calendar range', async () => {
    respondWith([]);

    expect(await fetchReportExpenseRanking(scope, null)).toEqual({ rows: [], nextCursor: null });
    const params = requestParams();
    expect(params.get('select')).toBe('id,category_id,recorder_user_id,note,amount,occurred_at');
    expect(params.get('family_id')).toBe(`eq.${scope.familyId}`);
    expect(params.get('type')).toBe('eq.expense');
    expect(params.get('source')).toBe('eq.normal');
    expect(params.get('is_deleted')).toBe('eq.false');
    expect(params.get('recorder_user_id')).toBe(`in.(${scope.memberIds[0]})`);
    expect(params.get('category_id')).toBe(`in.(${scope.categoryIds[0]})`);
    expect(params.getAll('occurred_at')).toEqual([
      'gte.2026-03-07 00:00:00 America/New_York',
      'lt.2026-03-10 00:00:00 America/New_York',
    ]);
    expect(params.get('order')).toBe('amount.desc,occurred_at.desc,id.desc');
    expect(params.get('limit')).toBe('51');
    expect(params.has('or')).toBe(false);
  });

  it('carries all three sort keys into the next page for ties at the boundary', async () => {
    const occurredAt = '2026-03-08T08:30:00.123456+00:00';
    const rows = Array.from({ length: 51 }, (_, index) => ({
      id: `00000000-0000-0000-0000-${String(51 - index).padStart(12, '0')}`,
      category_id: scope.categoryIds[0],
      recorder_user_id: scope.memberIds[0],
      occurred_at: occurredAt,
      amount: 1250,
      note: null,
    }));
    respondWith(rows);
    respondWith(rows.slice(50));

    const first = await fetchReportExpenseRanking(scope, null);
    expect(first.rows).toHaveLength(50);
    expect(first.rows[0].recorderId).toBe(scope.memberIds[0]);
    expect(first.nextCursor).toEqual({ id: rows[49].id, amount: 1250, occurredAt });
    const second = await fetchReportExpenseRanking(scope, first.nextCursor);
    expect(second.rows.map((row) => row.id)).toEqual([rows[50].id]);
    expect(second.nextCursor).toBeNull();
    expect(requestParams(1).get('or')).toBe(
      `(amount.lt.1250,and(amount.eq.1250,occurred_at.lt.${occurredAt}),and(amount.eq.1250,occurred_at.eq.${occurredAt},id.lt.${rows[49].id}))`,
    );
  });

  it('starts category drilldown strictly after the overall top ten boundary', async () => {
    respondWith([]);
    const startAfter = { amount: 1000, occurredAt: '2026-03-08T08:30:00+00:00', id: scope.familyId };

    await fetchReportExpenseRanking({ ...scope, startAfter }, null);
    expect(requestParams().get('category_id')).toBe(`in.(${scope.categoryIds[0]})`);
    expect(requestParams().get('or')).toBe(
      `(amount.lt.1000,and(amount.eq.1000,occurred_at.lt.${startAfter.occurredAt}),and(amount.eq.1000,occurred_at.eq.${startAfter.occurredAt},id.lt.${startAfter.id}))`,
    );
  });
});

describe('fetchReportExpenseRankingSummary', () => {
  beforeEach(() => fetchMock.mockReset());

  it('requests the complete summary for the same family, dates and filters as the ranking', async () => {
    const payload = { top: [], groups: [], totalCount: 0, totalAmount: 0 };
    fetchMock.mockResolvedValueOnce(Response.json(payload));

    expect(await fetchReportExpenseRankingSummary(scope)).toEqual(payload);
    const [request, init] = fetchMock.mock.calls[0];
    const url = request instanceof Request ? request.url : String(request);
    const body = request instanceof Request ? await request.json() : JSON.parse(String(init?.body));
    expect(new URL(url).pathname).toBe('/rest/v1/rpc/get_report_expense_ranking_summary');
    expect(body).toEqual({
      p_family_id: scope.familyId,
      p_start: scope.start,
      p_end: scope.end,
      p_member_ids: scope.memberIds,
      p_category_ids: scope.categoryIds,
    });
  });

  it('rejects an incomplete top list instead of displaying an understated percentage', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ top: [], groups: [], totalCount: 1, totalAmount: 1250 }));

    await expect(fetchReportExpenseRankingSummary(scope)).rejects.toThrow('Incomplete expense ranking summary');
  });
});
