import type { Category, CategoryType, Transaction } from '@/api';
import { SYSTEM_CATEGORY_CODE } from '@/i18n/system-categories';
import { isCurrencyCode, type CurrencyCode } from '@/lib/currency';

export type PersonalBookSettings = { currency_code: CurrencyCode; timezone: string };
export type PersonalEntryInput = {
  type: CategoryType;
  amount: number;
  category_id: string;
  note: string | null;
  occurred_at: string;
};
export type PersonalEntry = PersonalEntryInput & { id: string; created_at: string; updated_at: string };
export type PersonalBook = PersonalBookSettings & { entries: PersonalEntry[] };

const defaultCategories: [name: string, icon: string, type: CategoryType][] = [
  ['其他支出', 'ellipsis.circle.fill', 'expense'],
  ['餐饮', 'fork.knife', 'expense'],
  ['交通', 'car.fill', 'expense'],
  ['购物', 'bag.fill', 'expense'],
  ['居家', 'house.fill', 'expense'],
  ['娱乐', 'gamecontroller.fill', 'expense'],
  ['医疗', 'cross.case.fill', 'expense'],
  ['教育', 'book.fill', 'expense'],
  ['人情', 'gift.fill', 'expense'],
  ['其他收入', 'ellipsis.circle.fill', 'income'],
  ['工资', 'dollarsign.circle.fill', 'income'],
  ['奖金', 'star.fill', 'income'],
  ['理财', 'chart.line.uptrend.xyaxis', 'income'],
];

export const personalCategories: Category[] = defaultCategories.map(([name, icon, type]) => ({
  id: SYSTEM_CATEGORY_CODE[name],
  name,
  icon,
  type,
  color_key: null,
  family_id: null,
  is_system: true,
  status: 'active',
  created_at: '',
  updated_at: '',
}));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isBookSettings(value: unknown): value is PersonalBookSettings {
  if (!isRecord(value) || !isCurrencyCode(value.currency_code) || typeof value.timezone !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value.timezone });
    return true;
  } catch {
    return false;
  }
}

export function isEntryInput(value: unknown): value is PersonalEntryInput {
  if (!isRecord(value)) return false;
  return (
    typeof value.amount === 'number' &&
    Number.isSafeInteger(value.amount) &&
    value.amount > 0 &&
    typeof value.occurred_at === 'string' &&
    Number.isFinite(Date.parse(value.occurred_at)) &&
    (value.note === null || (typeof value.note === 'string' && Array.from(value.note).length <= 2000)) &&
    personalCategories.some(({ id, type }) => id === value.category_id && type === value.type)
  );
}

export function isPersonalEntry(value: unknown): value is PersonalEntry {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.created_at === 'string' &&
    typeof value.updated_at === 'string' &&
    isEntryInput(value)
  );
}

export function isPersonalBook(value: unknown): value is PersonalBook {
  return (
    isRecord(value) && Array.isArray(value.entries) && value.entries.every(isPersonalEntry) && isBookSettings(value)
  );
}

/** The existing record sheet consumes a family-shaped view model, not a database write. */
export function personalRecordForEditor(entry: PersonalEntry): Transaction {
  return {
    ...entry,
    family_id: '',
    recorder_user_id: '',
    last_editor_user_id: null,
    is_deleted: false,
    is_recurring: false,
    savings_goal_id: null,
    source: 'normal',
    sync_status: 'synced',
  };
}

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

export function personalDay(occurredAt: string, timeZone: string): string {
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    dayFormatters.set(timeZone, formatter);
  }
  const parts = formatter.formatToParts(new Date(occurredAt));
  const year = parts.find(({ type }) => type === 'year')?.value;
  const month = parts.find(({ type }) => type === 'month')?.value;
  const day = parts.find(({ type }) => type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function personalTotals(entries: readonly PersonalEntry[]) {
  let income = 0;
  let expense = 0;
  for (const entry of entries) {
    if (entry.type === 'income') income += entry.amount;
    else expense += entry.amount;
  }
  return { income, expense, net: income - expense };
}

export function sortPersonalEntries(entries: readonly PersonalEntry[]) {
  return [...entries].sort(
    (left, right) => Date.parse(right.occurred_at) - Date.parse(left.occurred_at) || right.id.localeCompare(left.id),
  );
}

export class PersonalEntryConflict extends Error {}

export function samePersonalEntryInput(stored: PersonalEntryInput, draft: PersonalEntryInput) {
  return (
    stored.type === draft.type &&
    stored.amount === draft.amount &&
    stored.category_id === draft.category_id &&
    stored.note === draft.note &&
    Date.parse(stored.occurred_at) === Date.parse(draft.occurred_at)
  );
}

export function personalDailyTotals(entries: readonly PersonalEntry[], timezone: string) {
  const totals = new Map<string, number>();
  for (const entry of entries) {
    const day = personalDay(entry.occurred_at, timezone);
    totals.set(day, (totals.get(day) ?? 0) + (entry.type === 'income' ? entry.amount : -entry.amount));
  }
  return totals;
}
