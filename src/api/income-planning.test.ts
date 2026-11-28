import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { SAVE_NETWORK_TIMEOUT_MS, SaveAttemptTimeoutError } from '@/features/record/save-attempt';
import { saveIncomeTarget, type IncomeTarget, type SaveIncomeTargetInput } from './income-planning';

const { rpc, from } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, from } }));
vi.mock('@/lib/auth', () => ({ useSession: vi.fn() }));
vi.mock('./families', () => ({ useMyFamily: vi.fn() }));

const saved: IncomeTarget = {
  family_id: 'family-1',
  period_type: 'month',
  period_start: '2026-11-01',
  amount: 20000,
  continues: true,
  revision: 2,
  updated_at: '2026-11-28T00:00:00Z',
};
const input: SaveIncomeTargetInput = {
  familyId: saved.family_id,
  periodType: 'month',
  periodStart: saved.period_start,
  amount: saved.amount,
  continues: true,
  expected: { ...saved, amount: 10000, revision: 1 },
};
type ReadResult = { data: IncomeTarget | null; error: { message: string } | null };
function mockRead(result: Promise<ReadResult>) {
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    lte: vi.fn(() => query),
    or: vi.fn(() => query),
    order: vi.fn(() => query),
    limit: vi.fn(() => query),
    abortSignal: vi.fn(() => query),
    maybeSingle: vi.fn(() => result),
  };
  from.mockReturnValue(query);
  return query;
}

describe('income goal save recovery', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('releases a hung write at the deadline and ignores a late success', async () => {
    let complete: ((result: ReadResult) => void) | undefined;
    const pending = new Promise<ReadResult>((resolve) => {
      complete = resolve;
    });
    const abortSignal = vi.fn((_signal: AbortSignal) => pending);
    rpc.mockReturnValue({ abortSignal });
    const result = saveIncomeTarget(input);
    const rejected = expect(result).rejects.toBeInstanceOf(SaveAttemptTimeoutError);
    await vi.advanceTimersByTimeAsync(SAVE_NETWORK_TIMEOUT_MS);
    await rejected;
    expect(abortSignal.mock.calls[0]?.[0].aborted).toBe(true);
    complete?.({ data: saved, error: null });
    await Promise.resolve();
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('recognizes a committed write without submitting it again', async () => {
    mockRead(Promise.resolve({ data: saved, error: null }));
    await expect(saveIncomeTarget(input, true)).resolves.toEqual(saved);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('allows an explicit retry when the previous write did not change the target', async () => {
    mockRead(Promise.resolve({ data: input.expected, error: null }));
    rpc.mockReturnValue({ abortSignal: vi.fn(() => Promise.resolve({ data: saved, error: null })) });
    await expect(saveIncomeTarget(input, true)).resolves.toEqual(saved);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('keeps the original expected revision when the latest target differs', async () => {
    mockRead(Promise.resolve({ data: { ...saved, amount: 30000, revision: 3 }, error: null }));
    const conflict = { code: '40001', message: 'changed' };
    rpc.mockReturnValue({ abortSignal: vi.fn(() => Promise.resolve({ data: null, error: conflict })) });
    await expect(saveIncomeTarget(input, true)).rejects.toEqual(conflict);
    expect(rpc).toHaveBeenCalledWith(
      'save_family_income_target',
      expect.objectContaining({
        p_expected_start: input.expected?.period_start,
        p_expected_revision: 1,
      }),
    );
  });

  it('does not write if verification fails', async () => {
    const error = { message: 'network failed' };
    mockRead(Promise.resolve({ data: null, error }));
    await expect(saveIncomeTarget(input, true)).rejects.toEqual(error);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('does not start a late write after verification times out', async () => {
    let complete: ((result: ReadResult) => void) | undefined;
    const pending = new Promise<ReadResult>((resolve) => {
      complete = resolve;
    });
    mockRead(pending);
    const result = saveIncomeTarget(input, true);
    const rejected = expect(result).rejects.toBeInstanceOf(SaveAttemptTimeoutError);
    await vi.advanceTimersByTimeAsync(SAVE_NETWORK_TIMEOUT_MS);
    await rejected;
    complete?.({ data: input.expected, error: null });
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
  });
});
