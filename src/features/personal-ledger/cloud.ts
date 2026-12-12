import { isNetworkAvailable } from '@/lib/query-network';
import { supabase } from '@/lib/supabase';

import {
  isBookSettings,
  isPersonalEntry,
  type PersonalBook,
  type PersonalBookSettings,
  samePersonalEntryInput,
  PersonalEntryConflict,
  type PersonalEntry,
  type PersonalEntryInput,
} from './model';

const transactionColumns = 'id,type,amount,category_id,note,occurred_at,created_at,updated_at';
const PAGE_SIZE = 250;

export async function withCloudDeadline<T>(
  timeout: number,
  run: (signal: AbortSignal) => PromiseLike<T>,
  parentSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (parentSignal?.aborted) abort();
  else parentSignal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', abort);
  }
}

export async function fetchPersonalLedgerSettings(
  userId: string,
  signal: AbortSignal,
): Promise<PersonalBookSettings | null> {
  const { data: settings, error } = await supabase
    .from('personal_ledgers')
    .select('currency_code,timezone')
    .eq('user_id', userId)
    .abortSignal(signal)
    .maybeSingle();
  if (error) throw error;
  if (!settings) return null;
  if (!isBookSettings(settings)) throw new Error('Invalid personal cloud ledger');

  return settings;
}

export async function fetchPersonalLedger(userId: string, signal: AbortSignal): Promise<PersonalBook | null> {
  const settings = await fetchPersonalLedgerSettings(userId, signal);
  if (!settings) return null;
  const entries: PersonalEntry[] = [];
  let afterId: string | undefined;
  for (;;) {
    const query = supabase
      .from('personal_transactions')
      .select(transactionColumns)
      .eq('user_id', userId)
      .eq('is_deleted', false)
      .order('id')
      .limit(PAGE_SIZE)
      .abortSignal(signal);
    if (afterId) query.gt('id', afterId);
    const { data, error: pageError } = await query;
    if (pageError) throw pageError;
    for (const row of data) {
      if (!isPersonalEntry(row)) throw new Error('Invalid personal cloud entry');
      entries.push(row);
    }
    if (data.length < PAGE_SIZE) break;
    afterId = data.at(-1)?.id;
  }

  return { ...settings, entries };
}

export type ImportResult = 'success' | 'mismatch' | 'merge-required';

export async function uploadPersonalLedger(
  userId: string,
  importId: string,
  book: PersonalBook,
  merge: boolean,
): Promise<ImportResult> {
  const status = await withCloudDeadline(12_000, (signal) =>
    supabase
      .from('personal_ledger_imports')
      .select('id')
      .eq('user_id', userId)
      .eq('id', importId)
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (status.error) throw status.error;
  if (status.data) return 'success';

  const { error } = await withCloudDeadline(35_000, (signal) =>
    supabase
      .rpc('import_personal_ledger', {
        p_expected_user: userId,
        p_import_id: importId,
        p_currency_code: book.currency_code,
        p_timezone: book.timezone,
        p_merge_existing: merge,
        p_rows: book.entries.map(({ updated_at: _updatedAt, ...entry }) => entry),
      })
      .abortSignal(signal),
  );
  if (error?.message.includes('PERSONAL_LEDGER_MISMATCH')) return 'mismatch';
  if (error?.message.includes('PERSONAL_LEDGER_MERGE_REQUIRED')) return 'merge-required';
  if (error) throw error;
  return 'success';
}

export async function writePersonalCloudEntry(
  userId: string,
  id: string,
  input: PersonalEntryInput,
  editing?: PersonalEntry,
): Promise<void> {
  if (!isNetworkAvailable()) throw new Error('Offline');
  if (editing) {
    const { data, error } = await withCloudDeadline(12_000, (signal) =>
      supabase
        .from('personal_transactions')
        .update(input)
        .eq('user_id', userId)
        .eq('id', id)
        .eq('updated_at', editing.updated_at)
        .eq('is_deleted', false)
        .select('id')
        .abortSignal(signal)
        .maybeSingle(),
    );
    if (error) throw error;
    if (!data) throw new Error('Personal entry changed');
    return;
  }

  const { data: inserted, error } = await withCloudDeadline(12_000, (signal) =>
    supabase
      .from('personal_transactions')
      .upsert({ ...input, user_id: userId, id }, { onConflict: 'user_id,id', ignoreDuplicates: true })
      .select('id')
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (error) throw error;
  if (inserted) return;
  // A previous attempt may have committed before its response arrived.
  const existing = await withCloudDeadline(12_000, (signal) =>
    supabase
      .from('personal_transactions')
      .select(transactionColumns)
      .eq('user_id', userId)
      .eq('id', id)
      .eq('is_deleted', false)
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (existing.error) throw existing.error;
  if (!isPersonalEntry(existing.data) || !samePersonalEntryInput(existing.data, input))
    throw new PersonalEntryConflict();
}

export async function removePersonalCloudEntry(userId: string, entry: PersonalEntry): Promise<void> {
  if (!isNetworkAvailable()) throw new Error('Offline');
  const { data, error } = await withCloudDeadline(12_000, (signal) =>
    supabase
      .from('personal_transactions')
      .update({ is_deleted: true })
      .eq('user_id', userId)
      .eq('id', entry.id)
      .eq('updated_at', entry.updated_at)
      .eq('is_deleted', false)
      .select('id')
      .abortSignal(signal)
      .maybeSingle(),
  );
  if (error) throw error;
  if (!data) throw new Error('Personal entry changed');
}
