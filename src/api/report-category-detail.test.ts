import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Database } from '@/lib/database.types';

import { fetchCategoryDetail } from './analytics';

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

const input = {
  start: '2026-11-01',
  end: '2026-12-01',
  historyStart: '2026-06-01',
  categoryIds: ['category'],
  memberIds: [],
  type: 'expense' as const,
  familyId: 'family',
};
const page = {
  count: 2,
  amount: 300,
  days: [],
  notes: [],
  rows: [
    { id: 'one', occurredAt: '2026-11-17T10:00:00Z', amount: 100, note: null },
    { id: 'two', occurredAt: '2026-11-16T10:00:00Z', amount: 200, note: '午餐' },
  ],
};

describe('category detail transaction metadata', () => {
  beforeEach(() => fetchMock.mockReset());

  it('loads only the current page from the current family and preserves order when a row disappears', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(page));
    fetchMock.mockResolvedValueOnce(Response.json([{ id: 'one', category_id: 'food', recorder_user_id: 'member' }]));
    const result = await fetchCategoryDetail(input);
    expect(result.rows.map(({ id, categoryId, recorderId }) => ({ id, categoryId, recorderId }))).toEqual([
      { id: 'one', categoryId: 'food', recorderId: 'member' },
      { id: 'two', categoryId: null, recorderId: null },
    ]);
    const request = fetchMock.mock.calls[1][0];
    const params = new URL(request instanceof Request ? request.url : String(request)).searchParams;
    expect(params.get('select')).toBe('id,category_id,recorder_user_id');
    expect(params.get('family_id')).toBe('eq.family');
    expect(params.get('is_deleted')).toBe('eq.false');
    expect(params.get('id')).toBe('in.(one,two)');
  });

  it('propagates a metadata query failure so the page can be retried', async () => {
    fetchMock.mockResolvedValueOnce(Response.json(page));
    fetchMock.mockResolvedValueOnce(Response.json({ message: 'unavailable' }, { status: 500 }));
    await expect(fetchCategoryDetail(input)).rejects.toMatchObject({ message: 'unavailable' });
  });

  it('does not issue an extra query for an empty page', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ...page, rows: [] }));
    await fetchCategoryDetail(input);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
