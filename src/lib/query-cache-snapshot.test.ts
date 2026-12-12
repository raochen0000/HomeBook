import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { createQueryCacheSnapshot, parseQueryCacheSnapshot, restoreQueryCacheSnapshot } from './query-cache-snapshot';

describe('persisted query cache', () => {
  it('restores confirmed absence of a family only for its account and without family rows', () => {
    const marker = { version: 1, userId: 'owner', familyId: null, queries: [] };
    const snapshot = parseQueryCacheSnapshot(JSON.stringify(marker), 'owner');
    if (!snapshot) throw new Error('No-family marker was discarded');
    const client = new QueryClient();
    restoreQueryCacheSnapshot(client, snapshot);
    expect(client.getQueryData(['family'])).toBeNull();
    expect(parseQueryCacheSnapshot(JSON.stringify(marker), 'other')).toBeNull();
    const rows = [{ key: ['transactions', 'home-feed'], data: [{}], updatedAt: 1 }];
    expect(parseQueryCacheSnapshot(JSON.stringify({ ...marker, queries: rows }), 'owner')).toBeNull();
  });

  it('retains only the first feed page, excludes critical notifications, and restores budget maps', () => {
    const client = new QueryClient();
    client.setQueryData(['profile'], { id: 'user-1', current_family_id: 'family-1' });
    client.setQueryData(['family'], { id: 'family-1' });
    client.setQueryData(['categories', 'including-archived'], [{ id: 'food' }]);
    client.setQueryData(['category_layout'], []);
    client.setQueryData(['hidden_categories'], []);
    client.setQueryData(['transactions', 'home-feed', 'family-1'], {
      pages: [{ items: [{ id: 'new' }], nextCursor: { id: 'new' } }, { items: [{ id: 'old' }] }],
      pageParams: [null, { id: 'new' }],
    });
    client.setQueryData(['analytics', 'budget-progress', '2026-11'], {
      usedAmount: 200,
      byCategory: new Map([['food', 200]]),
    });
    client.setQueryData(['notifications'], [{ type: 'removed' }]);
    client.setQueryData(['notifications', 'all'], [{ id: 'old' }]);

    const raw = JSON.stringify(createQueryCacheSnapshot(client, 'user-1', 'family-1'));
    const parsed = parseQueryCacheSnapshot(raw, 'user-1');
    expect(parsed).not.toBeNull();
    expect(parseQueryCacheSnapshot(raw, 'user-2')).toBeNull();
    expect(parsed?.queries.some((query) => query.key.length === 1 && query.key[0] === 'notifications')).toBe(false);

    const restored = new QueryClient();
    if (!parsed) throw new Error('Expected a valid snapshot');
    restoreQueryCacheSnapshot(restored, parsed);
    expect(restored.getQueryData(['transactions', 'home-feed', 'family-1'])).toEqual({
      pages: [{ items: [{ id: 'new' }], nextCursor: { id: 'new' } }],
      pageParams: [null],
    });
    expect(restored.getQueryData(['analytics', 'budget-progress', '2026-11'])).toEqual({
      usedAmount: 200,
      byCategory: new Map([['food', 200]]),
    });
  });

  it('does not restore an incomplete category hierarchy', () => {
    const client = new QueryClient();
    client.setQueryData(['categories', 'including-archived'], [{ id: 'food' }]);
    client.setQueryData(['category_layout'], []);
    const snapshot = createQueryCacheSnapshot(client, 'user-1', 'family-1');
    expect(snapshot.queries).toEqual([]);
  });

  it('omits only category subsets that can be restored with the same data and timestamp', () => {
    const client = new QueryClient();
    const active = { id: 'food', status: 'active', type: 'expense' };
    const archived = { id: 'old', status: 'archived', type: 'income' };
    client.setQueryData(['categories', 'including-archived'], [active, archived], { updatedAt: 100 });
    client.setQueryData(['categories', 'all'], [active], { updatedAt: 100 });
    client.setQueryData(['categories', 'expense'], [active], { updatedAt: 101 });
    client.setQueryData(['categories', 'income'], [{ id: 'new', status: 'active', type: 'income' }], {
      updatedAt: 100,
    });
    client.setQueryData(['category_layout'], []);
    client.setQueryData(['hidden_categories'], []);

    const snapshot = createQueryCacheSnapshot(client, 'user-1', 'family-1');
    expect(snapshot.queries.some((query) => query.key[1] === 'all')).toBe(false);
    expect(snapshot.derivedCategories).toEqual([{ key: ['categories', 'all'], updatedAt: 100 }]);
    expect(snapshot.queries.some((query) => query.key[1] === 'expense')).toBe(true);
    expect(snapshot.queries.some((query) => query.key[1] === 'income')).toBe(true);
    const restored = new QueryClient();
    const parsed = parseQueryCacheSnapshot(JSON.stringify(snapshot), 'user-1');
    if (!parsed) throw new Error('Expected a valid snapshot');
    restoreQueryCacheSnapshot(restored, parsed);
    const all = restored.getQueryData<{ status: string }[]>(['categories', 'including-archived']);
    expect(all?.filter((category) => category.status === 'active')).toEqual([active]);
    expect(restored.getQueryData(['categories', 'all'])).toEqual([active]);
    expect(restored.getQueryState(['categories', 'all'])?.dataUpdatedAt).toBe(100);
    expect(restored.getQueryState(['categories', 'including-archived'])?.dataUpdatedAt).toBe(100);
    expect(restored.getQueryState(['categories', 'expense'])?.dataUpdatedAt).toBe(101);
  });

  it('still restores category subsets stored by older versions', () => {
    const raw = JSON.stringify({
      version: 1,
      userId: 'user-1',
      familyId: 'family-1',
      queries: [{ key: ['categories', 'expense'], data: [{ id: 'food' }], updatedAt: 100 }],
    });
    const snapshot = parseQueryCacheSnapshot(raw, 'user-1');
    expect(snapshot).not.toBeNull();
    const restored = new QueryClient();
    if (!snapshot) throw new Error('Expected a valid snapshot');
    restoreQueryCacheSnapshot(restored, snapshot);
    expect(restored.getQueryData(['categories', 'expense'])).toEqual([{ id: 'food' }]);
  });

  it('bounds cache size while keeping core family and homepage queries', () => {
    const client = new QueryClient();
    client.setQueryData(['family'], { id: 'family-1' });
    client.setQueryData(['home_dashboard', '2026-11'], { transaction_count: 1 });
    client.setQueryData(['analytics', 'report', 'oversized'], 'x'.repeat(260_000));
    const snapshot = createQueryCacheSnapshot(client, 'user-1', 'family-1');
    expect(snapshot.queries.some((query) => query.key[0] === 'family')).toBe(true);
    expect(snapshot.queries.some((query) => query.key[0] === 'home_dashboard')).toBe(true);
    expect(snapshot.queries.some((query) => query.key[0] === 'analytics')).toBe(false);
    expect(JSON.stringify(snapshot).length).toBeLessThan(250_000);
  });

  it('limits the number of retained queries and favors recent non-core results', () => {
    const client = new QueryClient();
    client.setQueryData(['family'], { id: 'family-1' });
    for (let index = 0; index < 50; index += 1) {
      client.setQueryData(['analytics', 'report', index], { count: index }, { updatedAt: index + 1 });
    }
    const snapshot = createQueryCacheSnapshot(client, 'user-1', 'family-1');
    expect(snapshot.queries).toHaveLength(40);
    expect(snapshot.queries.some((query) => query.key[0] === 'family')).toBe(true);
    expect(snapshot.queries.some((query) => query.key[2] === 49)).toBe(true);
    expect(snapshot.queries.some((query) => query.key[2] === 0)).toBe(false);
  });

  it('rejects corrupted, wrong-version and unexpected query entries', () => {
    expect(parseQueryCacheSnapshot('{', 'user-1')).toBeNull();
    expect(
      parseQueryCacheSnapshot(JSON.stringify({ version: 2, userId: 'user-1', familyId: 'f', queries: [] }), 'user-1'),
    ).toBeNull();
    expect(
      parseQueryCacheSnapshot(
        JSON.stringify({
          version: 1,
          userId: 'user-1',
          familyId: 'f',
          queries: [{ key: ['auth-token'], data: 'secret', updatedAt: 1 }],
        }),
        'user-1',
      ),
    ).toBeNull();
  });
});
