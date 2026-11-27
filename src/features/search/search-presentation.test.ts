import { describe, expect, it } from 'vitest';

import { getSearchPageState } from './search-presentation';

describe('search page state', () => {
  it('keeps invalid filters and search history ahead of stale loading or errors', () => {
    const base = { loading: true, error: true, hasResults: true };
    expect(getSearchPageState({ ...base, presentation: 'invalid' })).toBe('invalid');
    expect(getSearchPageState({ ...base, presentation: 'history' })).toBe('history');
  });

  it('shows loading before errors, and results only after loading succeeds', () => {
    const base = { presentation: 'results' as const, loading: false, error: false, hasResults: true };
    expect(getSearchPageState({ ...base, presentation: 'skeleton' })).toBe('skeleton');
    expect(getSearchPageState({ ...base, loading: true, error: true })).toBe('skeleton');
    expect(getSearchPageState({ ...base, error: true })).toBe('error');
    expect(getSearchPageState({ ...base, hasResults: false })).toBe('empty');
    expect(getSearchPageState(base)).toBe('results');
  });
});
