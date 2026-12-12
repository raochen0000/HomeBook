import { QueryClient } from '@tanstack/react-query';
import { expect, it } from 'vitest';

import { queryKeys, shouldCancelForFamilyVerification } from './keys';

it('continues personal ledger reads while cancelling family reads during identity verification', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const keys = [
    queryKeys.personalDeviceLedger,
    queryKeys.personalCloudCache('account'),
    queryKeys.personalCloudLedger('account'),
  ];
  let finishPersonalReads: (value: boolean) => void = () => {};
  const personalRead = new Promise<boolean>((resolve) => {
    finishPersonalReads = resolve;
  });
  const familyRead = client
    .fetchQuery({
      queryKey: queryKeys.transactions,
      queryFn: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
        }),
    })
    .catch(() => 'cancelled');
  const personalReads = keys.map((queryKey) => client.fetchQuery({ queryKey, queryFn: () => personalRead }));

  await client.cancelQueries({ predicate: ({ queryKey }) => shouldCancelForFamilyVerification(queryKey) });

  expect(await familyRead).toBe('cancelled');
  for (const key of keys) expect(client.getQueryState(key)?.fetchStatus).toBe('fetching');
  finishPersonalReads(true);
  await expect(Promise.all(personalReads)).resolves.toEqual([true, true, true]);
  client.clear();
});
