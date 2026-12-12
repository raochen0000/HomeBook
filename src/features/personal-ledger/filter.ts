import { calendarDateInTimeZone } from '@/lib/format';
import { resolveAmountRange, resolveDateRange, validateFilters, type SearchFilters } from '@/lib/search';

import { personalDay, type PersonalBook } from './model';

function calendarKey(value: number) {
  const day = new Date(value);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
}

export function filterPersonalEntries(
  book: PersonalBook,
  filters: SearchFilters,
  namesForCategory: (id: string) => readonly string[],
  now = new Date(),
) {
  const errors = validateFilters(filters);
  if (errors.amount || errors.date) return [];
  const { fromMs, toMs } = resolveDateRange(filters, calendarDateInTimeZone(book.timezone, now));
  const from = fromMs === null ? null : calendarKey(fromMs);
  const to = toMs === null ? null : calendarKey(toMs);
  const { minCents, maxCents } = resolveAmountRange(filters);
  const keyword = filters.keyword.trim().toLowerCase();
  const matchingCategoryIds = keyword
    ? new Set(
        [...new Set(book.entries.map((entry) => entry.category_id))].filter((id) =>
          namesForCategory(id).some((name) => name.toLowerCase().includes(keyword)),
        ),
      )
    : null;

  return book.entries.filter((entry) => {
    if (filters.types.size && !filters.types.has(entry.type)) return false;
    if (filters.categoryIds.size && !filters.categoryIds.has(entry.category_id)) return false;
    if (minCents !== null && entry.amount < minCents) return false;
    if (maxCents !== null && entry.amount > maxCents) return false;
    if (from || to) {
      const date = personalDay(entry.occurred_at, book.timezone);
      if ((from && date < from) || (to && date >= to)) return false;
    }
    return !keyword || matchingCategoryIds?.has(entry.category_id) || entry.note?.toLowerCase().includes(keyword);
  });
}
