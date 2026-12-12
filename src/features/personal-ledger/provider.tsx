import { useQuery, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import { AppState } from 'react-native';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { DEFAULT_ACCOUNTING_PREFS, type AccountingPrefs } from '@/api/accounting-prefs';
import { useMyFamily } from '@/api/families';
import { queryKeys } from '@/api/keys';
import { useSession } from '@/lib/auth';
import { isNetworkAvailable, useNetworkAvailable } from '@/lib/query-network';
import { supabaseAuthStorageKey } from '@/lib/supabase';

import {
  fetchPersonalLedger,
  removePersonalCloudEntry,
  uploadPersonalLedger,
  withCloudDeadline,
  type ImportResult,
  writePersonalCloudEntry,
} from './cloud';
import { isEntryInput, type PersonalBook, type PersonalEntry, type PersonalEntryInput } from './model';
import {
  readCloudLedgerCache,
  readDeviceLedger,
  updateCloudLedgerCache,
  updateDeviceLedger,
  type DeviceLedger,
} from './storage';

const deviceKey = queryKeys.personalDeviceLedger;
type PersonalLedgerValue = {
  isFamilyBook: boolean;
  familyId: string | null;
  canManagePersonalCloud: boolean;
  cloudEnabled: boolean;
  sourceUnavailable: boolean;
  deviceBook: DeviceLedger | undefined;
  book: PersonalBook | null | undefined;
  loading: boolean;
  sourceReady: boolean;
  error: boolean;
  online: boolean;
  syncing: boolean;
  foreignImport: boolean;
  canWrite: boolean;
  preferences: AccountingPrefs;
  refresh: () => Promise<void>;
  enableCloud: (uploadDevice: boolean, merge?: boolean) => Promise<ImportResult>;
  useDeviceBook: () => Promise<void>;
  save: (input: PersonalEntryInput, id: string, editing?: PersonalEntry) => Promise<void>;
  remove: (entry: PersonalEntry) => Promise<void>;
  savePreferences: (preferences: AccountingPrefs) => Promise<void>;
};
const LedgerContext = createContext<PersonalLedgerValue | null>(null);

export function usePersonalLedger() {
  const value = useContext(LedgerContext);
  if (!value) throw new Error('PersonalLedgerProvider is required');
  return value;
}

export function PersonalLedgerProvider({ children }: { children: ReactNode }) {
  const { session, offline } = useSession();
  const userId = session?.user.id ?? null;
  const account = userId ? `${supabaseAuthStorageKey}.${userId}` : null;
  const familyQuery = useMyFamily(!!userId);
  const family = userId ? familyQuery.data : undefined;
  const familyId = family?.id ?? null;
  const isFamilyBook = !!familyId;
  const canManagePersonalCloud = !!account && family === null;
  const client = useQueryClient();
  const online = useNetworkAvailable() && !offline;
  const [syncing, setSyncing] = useState(false);
  const syncInProgress = useRef(false);
  const activeAccount = useRef(account);
  const device = useQuery({
    queryKey: deviceKey,
    queryFn: readDeviceLedger,
    networkMode: 'always',
    staleTime: Infinity,
  });
  const cacheKey = queryKeys.personalCloudCache(account);
  const cache = useQuery({
    queryKey: cacheKey,
    queryFn: () => (account ? readCloudLedgerCache(account) : null),
    enabled: !!account && !isFamilyBook,
    networkMode: 'always',
    staleTime: Infinity,
  });
  // Older installations may have a cloud selection but no saved family marker.
  // Their account-scoped snapshot can be read offline until membership is confirmed.
  const cloudEnabled =
    !isFamilyBook && cache.isSuccess && cache.data?.useCloud === true && (canManagePersonalCloud || !online);
  const sourceReady = !account || (canManagePersonalCloud && cache.isSuccess);
  const cloudKey = queryKeys.personalCloudLedger(account);
  const cloud = useQuery({
    queryKey: cloudKey,
    queryFn: async ({ signal }) => {
      if (!account || !userId) return null;
      const book = await withCloudDeadline(35_000, (deadline) => fetchPersonalLedger(userId, deadline), signal);
      if (activeAccount.current === account && !signal.aborted) {
        await updateCloudLedgerCache(account, (cached) => ({ ...cached, book })).catch(() => {});
      }
      return book;
    },
    enabled: canManagePersonalCloud && online && cloudEnabled,
    networkMode: 'always',
  });

  useEffect(() => {
    activeAccount.current = account;
    return () => {
      activeAccount.current = null;
    };
  }, [account]);

  const cloudBook = cloud.data === undefined ? cache.data?.book : cloud.data;
  useEffect(() => {
    if (!cloudEnabled || !online || !account) return;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void client.invalidateQueries({ queryKey: queryKeys.personalCloudLedger(account) });
    });
    return () => subscription.remove();
  }, [cloudEnabled, online, account, client]);

  const deviceBook = device.data;
  const book = cloudEnabled ? cloudBook : sourceReady ? deviceBook : undefined;
  const canWrite = sourceReady && !syncing && !!book && (cloudEnabled ? online : !deviceBook?.pending);
  const sourceUnavailable = !!account && family === undefined && !cloudEnabled && (!online || familyQuery.isError);

  async function refresh() {
    await Promise.all([
      account && family === undefined && online ? familyQuery.refetch() : undefined,
      account && !isFamilyBook && !cache.isSuccess ? cache.refetch() : undefined,
      !device.isSuccess || (!cloudEnabled && sourceReady) ? device.refetch() : undefined,
      cloudEnabled && online ? cloud.refetch() : undefined,
    ]);
  }

  const selectCloudSource = async (enabled: boolean, confirmedBook?: PersonalBook) => {
    if (!canManagePersonalCloud || !account || activeAccount.current !== account)
      throw new Error('Personal ledger account changed');
    if (!enabled) await client.cancelQueries({ queryKey: cloudKey, exact: true });
    const next = await updateCloudLedgerCache(account, (previous) => ({
      useCloud: enabled,
      book: confirmedBook ?? previous.book,
    }));
    if (activeAccount.current !== account) throw new Error('Personal ledger account changed');
    client.setQueryData(cacheKey, next);
  };

  async function enableCloud(uploadDevice: boolean, merge = false): Promise<ImportResult> {
    if (
      !canManagePersonalCloud ||
      !userId ||
      !account ||
      !online ||
      activeAccount.current !== account ||
      syncInProgress.current
    ) {
      throw new Error('Personal sync is unavailable');
    }
    syncInProgress.current = true;
    setSyncing(true);
    try {
      // Pause the source while its durable receipt is unresolved, including after an app restart.
      if (uploadDevice) {
        const source = await updateDeviceLedger((current) => {
          if (current.pending && current.pending.account !== account)
            throw new Error('Personal import account changed');
          return current.pending ? current : { ...current, pending: { id: randomUUID(), account, merge } };
        });
        client.setQueryData(deviceKey, source);
        if (!source.pending || activeAccount.current !== account) throw new Error('Personal import account changed');
        const imported = await uploadPersonalLedger(userId, source.pending.id, source, source.pending.merge);
        if (imported !== 'success') {
          const restored = await updateDeviceLedger((current) => ({ ...current, pending: null }));
          client.setQueryData(deviceKey, restored);
          void client.invalidateQueries({ queryKey: cloudKey });
          return imported;
        }
        const confirmed = await withCloudDeadline(35_000, (signal) => fetchPersonalLedger(userId, signal));
        if (!confirmed || activeAccount.current !== account)
          throw new Error('Personal import confirmation unavailable');
        await selectCloudSource(true, confirmed);
        client.setQueryData(cloudKey, confirmed);
        const remaining = await updateDeviceLedger((current) => {
          if (current.pending?.id !== source.pending?.id) return current;
          return { ...current, pending: null, entries: [] };
        });
        client.setQueryData(deviceKey, remaining);
      } else {
        const result = await cloud.refetch({ throwOnError: true });
        if (!result.data) throw new Error('No personal cloud ledger');
        await selectCloudSource(true, result.data);
      }
      return 'success';
    } finally {
      syncInProgress.current = false;
      setSyncing(false);
    }
  }

  async function save(input: PersonalEntryInput, id: string, editing?: PersonalEntry) {
    if (!canWrite) throw new Error('Personal ledger unavailable');
    if (!isEntryInput(input)) throw new Error('Invalid personal entry');
    if (cloudEnabled) {
      if (!account || !userId || activeAccount.current !== account) throw new Error('Wrong account');
      try {
        await writePersonalCloudEntry(userId, id, input, editing);
      } finally {
        if (isNetworkAvailable()) void client.invalidateQueries({ queryKey: cloudKey });
      }
      return;
    }
    const next = await updateDeviceLedger((current) => {
      if (current.pending) throw new Error('Personal import pending');
      const previous = current.entries.find((entry) => entry.id === id);
      if (editing && (!previous || previous.updated_at !== editing.updated_at))
        throw new Error('Personal entry changed');
      if (!editing && previous) return current;
      const now = new Date().toISOString();
      const entry = { ...input, id, created_at: previous?.created_at ?? now, updated_at: now };
      return { ...current, entries: [...current.entries.filter((item) => item.id !== id), entry] };
    });
    client.setQueryData(deviceKey, next);
  }

  async function remove(entry: PersonalEntry) {
    if (!canWrite) throw new Error('Personal ledger unavailable');
    if (cloudEnabled) {
      if (!account || !userId || activeAccount.current !== account) throw new Error('Wrong account');
      try {
        await removePersonalCloudEntry(userId, entry);
      } finally {
        if (isNetworkAvailable()) void client.invalidateQueries({ queryKey: cloudKey });
      }
      return;
    }
    const next = await updateDeviceLedger((current) => {
      if (current.pending) throw new Error('Personal import pending');
      return { ...current, entries: current.entries.filter((item) => item.id !== entry.id) };
    });
    client.setQueryData(deviceKey, next);
  }

  return (
    <LedgerContext.Provider
      value={{
        familyId,
        isFamilyBook,
        canManagePersonalCloud,
        cloudEnabled,
        sourceReady,
        sourceUnavailable,
        deviceBook,
        book,
        online,
        syncing,
        foreignImport: !!deviceBook?.pending && deviceBook.pending.account !== account,
        canWrite,
        loading:
          device.isPending ||
          (!!account && !isFamilyBook && cache.isPending) ||
          (!!account && family === undefined && online && familyQuery.isFetching) ||
          (cloudEnabled && online && !cloudBook && cloud.isFetching),
        error:
          sourceUnavailable ||
          cache.isError ||
          device.isError ||
          (cloudEnabled && online && (cloud.isError || cloudBook === null)),
        preferences: deviceBook?.prefs ?? DEFAULT_ACCOUNTING_PREFS,
        refresh,
        enableCloud,
        useDeviceBook: () => selectCloudSource(false),
        save,
        remove,
        savePreferences: async (preferences) => {
          const next = await updateDeviceLedger((current) => ({ ...current, prefs: preferences }));
          client.setQueryData(deviceKey, next);
        },
      }}
    >
      {children}
    </LedgerContext.Provider>
  );
}
