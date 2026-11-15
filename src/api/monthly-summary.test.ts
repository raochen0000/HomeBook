import { CancelledError, QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { fetchMonthlySummary, fetchMonthlySummaryStory } from './analytics';
import { queryKeys } from './keys';

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

afterEach(() => vi.clearAllMocks());

describe('monthly summary requests', () => {
  it('passes the summary request signal through to PostgREST', async () => {
    const signal = new AbortController().signal;
    const maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    const abortSignal = vi.fn(() => ({ maybeSingle }));
    rpc.mockReturnValue({ abortSignal });
    expect(await fetchMonthlySummary('2026-11', signal)).toBeNull();
    expect(rpc).toHaveBeenCalledWith('get_monthly_summary', { p_period: '2026-11' });
    expect(abortSignal).toHaveBeenCalledWith(signal);
  });

  it('aborts an in-flight story request when its query is cancelled', async () => {
    const abortSignal = vi.fn(
      (signal: AbortSignal) =>
        new Promise<{ data: null; error: null }>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
        }),
    );
    rpc.mockReturnValue({ abortSignal });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = queryKeys.monthlySummaryStory('2026-10');
    const request = client.fetchQuery({
      queryKey: key,
      queryFn: ({ signal }) => fetchMonthlySummaryStory('2026-10', signal),
    });
    const cancelled = expect(request).rejects.toBeInstanceOf(CancelledError);
    await client.cancelQueries({ queryKey: key });
    await cancelled;
    expect(abortSignal.mock.calls[0]?.[0].aborted).toBe(true);
    expect(client.getQueryData(key)).toBeUndefined();
    client.clear();
  });

  it('rejects malformed successful responses instead of caching fabricated zero totals', async () => {
    rpc.mockResolvedValue({ data: { categories: [] }, error: null });
    await expect(fetchMonthlySummaryStory('2026-11')).rejects.toThrow('Invalid monthly summary data');
  });
});
