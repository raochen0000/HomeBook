import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Database } from '@/lib/database.types';

import { fetchPersonalLedgerSettings, writePersonalCloudEntry } from './cloud';
import { PersonalEntryConflict, type PersonalEntryInput } from './model';

vi.mock('@/lib/query-network', () => ({ isNetworkAvailable: () => true }));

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

const draft: PersonalEntryInput = {
  type: 'expense',
  amount: 10000,
  note: null,
  category_id: 'food',
  occurred_at: '2026-12-12T00:30:00+08:00',
};
const saved = {
  ...draft,
  id: 'entry',
  occurred_at: '2026-12-11T16:30:00Z',
  created_at: draft.occurred_at,
  updated_at: draft.occurred_at,
};

describe('personal cloud requests', () => {
  beforeEach(() => fetchMock.mockReset());

  it('checks sync availability using only the account settings', async () => {
    const settings = { currency_code: 'USD', timezone: 'Asia/Shanghai' };
    fetchMock.mockResolvedValueOnce(Response.json([settings]));
    expect(await fetchPersonalLedgerSettings('owner', new AbortController().signal)).toEqual(settings);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [request] = fetchMock.mock.calls[0];
    const url = new URL(request instanceof Request ? request.url : String(request));
    expect(url.pathname).toMatch(/personal_ledgers$/);
    expect(url.searchParams.get('select')).toBe('currency_code,timezone');
    expect(url.searchParams.get('user_id')).toBe('eq.owner');
  });

  it('finishes a new insert without re-reading it', async () => {
    fetchMock.mockResolvedValueOnce(Response.json([{ id: 'entry' }], { status: 201 }));
    await writePersonalCloudEntry('owner', 'entry', draft);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('checks the stored row before acknowledging a retry', async () => {
    fetchMock.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json([saved]));
    await writePersonalCloudEntry('owner', 'entry', draft);
    const [request] = fetchMock.mock.calls[1];
    const url = new URL(request instanceof Request ? request.url : String(request));
    expect(url.searchParams.get('user_id')).toBe('eq.owner');
    expect(url.searchParams.get('id')).toBe('eq.entry');
    expect(url.searchParams.get('is_deleted')).toBe('eq.false');
  });

  it('rejects a changed draft or an entry removed after the first insert', async () => {
    for (const rows of [[saved], []]) {
      fetchMock.mockResolvedValueOnce(Response.json([])).mockResolvedValueOnce(Response.json(rows));
      await expect(writePersonalCloudEntry('owner', 'entry', { ...draft, amount: 12000 })).rejects.toBeInstanceOf(
        PersonalEntryConflict,
      );
    }
  });
});
