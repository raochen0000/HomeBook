import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import { getCalendars, getLocales } from 'expo-localization';
import * as SecureStore from 'expo-secure-store';
import { openDatabaseAsync } from 'expo-sqlite';

import { DEFAULT_ACCOUNTING_PREFS, type AccountingPrefs } from '@/api/accounting-prefs';
import { initialCurrencyForDevice } from '@/lib/currency';

import { isPersonalBook, type PersonalBook } from './model';

type PendingImport = { id: string; account: string; merge: boolean };
export type DeviceLedger = PersonalBook & { pending: PendingImport | null; prefs: AccountingPrefs };
export type CloudLedgerCache = { useCloud: boolean; book: PersonalBook | null };

const DEVICE_BOOK = 'device';
const KEY_NAME = 'homebook.personal-ledger.v1';
let queue: Promise<unknown> = Promise.resolve();
let database: ReturnType<typeof openDatabaseAsync> | undefined;
const cloudEpochs = new Map<string, number>();
const blockedCloudAccounts = new Set<string>();

function serialize<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation, operation);
  queue = next.catch(() => {});
  return next;
}

function openDatabase() {
  database ??= openDatabaseAsync('personal-ledger.db')
    .then(async (db) => {
      await db.execAsync('CREATE TABLE IF NOT EXISTS ledger_documents (scope TEXT PRIMARY KEY, sealed TEXT NOT NULL)');
      return db;
    })
    .catch((error: unknown) => {
      database = undefined;
      throw error;
    });
  return database;
}

async function encryptionKey(create: boolean) {
  const encoded = await SecureStore.getItemAsync(KEY_NAME);
  if (encoded) return AESEncryptionKey.import(encoded, 'hex');
  if (!create) throw new Error('Personal ledger key is unavailable');
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(KEY_NAME, await key.encoded('hex'), {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return key;
}

async function readDocument(scope: string): Promise<unknown> {
  const db = await openDatabase();
  const row = await db.getFirstAsync<{ sealed: string }>('SELECT sealed FROM ledger_documents WHERE scope = ?', scope);
  if (!row) return undefined;
  const decrypted = await aesDecryptAsync(AESSealedData.fromCombined(row.sealed), await encryptionKey(false));
  return JSON.parse(new TextDecoder().decode(decrypted));
}

async function writeDocument(scope: string, value: unknown) {
  const key = await encryptionKey(true);
  const sealed = await aesEncryptAsync(new TextEncoder().encode(JSON.stringify(value)), key);
  const db = await openDatabase();
  await db.runAsync(
    'INSERT INTO ledger_documents (scope, sealed) VALUES (?, ?) ON CONFLICT(scope) DO UPDATE SET sealed = excluded.sealed',
    scope,
    await sealed.combined('base64'),
  );
}

async function readDeviceBook(): Promise<DeviceLedger> {
  const value = await readDocument(DEVICE_BOOK);
  if (value === undefined) {
    return {
      currency_code: initialCurrencyForDevice(getLocales()[0]?.currencyCode),
      timezone: getCalendars()[0]?.timeZone ?? 'UTC',
      entries: [],
      pending: null,
      prefs: DEFAULT_ACCOUNTING_PREFS,
    };
  }
  if (!isPersonalBook(value) || !('prefs' in value) || !('pending' in value)) {
    throw new Error('Invalid personal ledger document');
  }
  const { prefs, pending } = value;
  if (!isRecord(prefs) || !isValidPrefs(prefs) || (pending !== null && !isPending(pending))) {
    throw new Error('Invalid personal ledger preferences');
  }
  return { ...value, prefs, pending };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isValidPrefs(value: Record<string, unknown>): value is Record<string, unknown> & AccountingPrefs {
  return (
    (value.default_txn_type === 'income' || value.default_txn_type === 'expense') &&
    (value.after_record_behavior === 'close' || value.after_record_behavior === 'continue') &&
    typeof value.amount_privacy === 'boolean' &&
    typeof value.show_monthly_summary_entry === 'boolean' &&
    Array.isArray(value.report_card_order) &&
    value.report_card_order.every((item: unknown) => typeof item === 'string') &&
    Array.isArray(value.report_card_hidden) &&
    value.report_card_hidden.every((item: unknown) => typeof item === 'string')
  );
}

function isPending(value: unknown): value is PendingImport {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.account === 'string' &&
    typeof value.merge === 'boolean'
  );
}

export function readDeviceLedger() {
  return serialize(readDeviceBook);
}

export function updateDeviceLedger(update: (previous: DeviceLedger) => DeviceLedger) {
  return serialize(async () => {
    const next = update(await readDeviceBook());
    await writeDocument(DEVICE_BOOK, next);
    return next;
  });
}

/** Account retirement ends its import attempt but does not erase the original on-device entries. */
export function releaseRetiredAccountImport(account: string) {
  return serialize(async () => {
    const current = await readDeviceBook();
    if (current.pending?.account === account) await writeDocument(DEVICE_BOOK, { ...current, pending: null });
  });
}

function cloudCacheKey(account: string) {
  return `cloud.${account}`;
}

async function readCloudLedger(account: string): Promise<CloudLedgerCache> {
  const value = await readDocument(cloudCacheKey(account));
  if (value === undefined) return { useCloud: false, book: null };
  if (!isRecord(value) || typeof value.useCloud !== 'boolean') throw new Error('Invalid personal ledger selection');
  return { useCloud: value.useCloud, book: isPersonalBook(value.book) ? value.book : null };
}

export function readCloudLedgerCache(account: string) {
  return serialize(async () =>
    blockedCloudAccounts.has(account) ? { useCloud: false, book: null } : readCloudLedger(account),
  );
}

export function updateCloudLedgerCache(account: string, update: (previous: CloudLedgerCache) => CloudLedgerCache) {
  const epoch = cloudEpochs.get(account) ?? 0;
  return serialize(async () => {
    if (blockedCloudAccounts.has(account) || (cloudEpochs.get(account) ?? 0) !== epoch) {
      throw new Error('Personal cloud cache was retired');
    }
    const next = update(await readCloudLedger(account));
    await writeDocument(cloudCacheKey(account), next);
    return next;
  });
}

const searchHistoryKey = (account: string | null) => (account ? `search.cloud.${account}` : 'search.device');

async function readSearchHistory(account: string | null): Promise<string[]> {
  const value = await readDocument(searchHistoryKey(account));
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

export function readPersonalSearchHistory(account: string | null) {
  return serialize(async () => (account && blockedCloudAccounts.has(account) ? [] : readSearchHistory(account)));
}

export function updatePersonalSearchHistory(account: string | null, update: (items: string[]) => string[]) {
  const epoch = account ? (cloudEpochs.get(account) ?? 0) : 0;
  return serialize(async () => {
    if (account && (blockedCloudAccounts.has(account) || (cloudEpochs.get(account) ?? 0) !== epoch)) return [];
    const next = update(await readSearchHistory(account));
    await writeDocument(searchHistoryKey(account), next);
    return next;
  });
}

/** Keep only the device's source selection when the account leaves this app session. */
export function clearCloudLedgerCache(account: string) {
  blockedCloudAccounts.add(account);
  cloudEpochs.set(account, (cloudEpochs.get(account) ?? 0) + 1);
  return serialize(async () => {
    const { useCloud } = await readCloudLedger(account);
    const db = await openDatabase();
    await db.runAsync('DELETE FROM ledger_documents WHERE scope = ?', searchHistoryKey(account));
    await writeDocument(cloudCacheKey(account), { useCloud, book: null });
  });
}

export function activateCloudLedgerCache(account: string) {
  blockedCloudAccounts.delete(account);
}
