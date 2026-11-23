import type { IncomeTargets } from '@/features/report/cards/types';
import { i18n } from '@/i18n/instance';
import { fromI18nLanguage, INTL_LOCALE } from '@/i18n/locale';
import { addDays, startOfLocalDay } from '@/lib/local-date';
import { calendarDayDifference, type Dimension } from '@/lib/report';

export function intlLocale(): string {
  return INTL_LOCALE[fromI18nLanguage(i18n.language)];
}

export function targetForDimension(targets: IncomeTargets, dimension: Dimension): number {
  return dimension === 'year' ? targets.annual : targets.custom;
}

export function projectionForRange(
  amount: number,
  range: { start: Date; end: Date },
  isCurrent: boolean,
  today: Date,
): number | null {
  if (!isCurrent) return null;
  const elapsed = Math.max(1, calendarDayDifference(range.start, today) + 1);
  const total = Math.max(1, calendarDayDifference(range.start, range.end));
  return Math.round((amount / elapsed) * total);
}

export function fullDateLabel(date: Date): string {
  return date.toLocaleDateString(intlLocale(), { year: 'numeric', month: 'long', day: 'numeric' });
}

export function compactToolbarDateLabel(date: Date): string {
  return `${String(date.getFullYear()).slice(2)}/${date.getMonth() + 1}/${date.getDate()}`;
}

export function rangeLabel(start: Date, endInclusive: Date): string {
  if (start.getTime() === endInclusive.getTime()) return fullDateLabel(start);
  const startText = `${start.getFullYear()}/${start.getMonth() + 1}/${start.getDate()}`;
  const endText =
    start.getFullYear() === endInclusive.getFullYear()
      ? `${endInclusive.getMonth() + 1}/${endInclusive.getDate()}`
      : `${endInclusive.getFullYear()}/${endInclusive.getMonth() + 1}/${endInclusive.getDate()}`;
  return `${startText}–${endText}`;
}

export function customRange(startInput: Date, endInput: Date): { start: Date; end: Date; label: string } {
  const a = startOfLocalDay(startInput);
  const b = startOfLocalDay(endInput);
  const start = a.getTime() <= b.getTime() ? a : b;
  const endInclusive = a.getTime() <= b.getTime() ? b : a;
  return { start, end: addDays(endInclusive, 1), label: rangeLabel(start, endInclusive) };
}

export function previousEqualRange(start: Date, end: Date): { start: Date; end: Date; label: string } {
  const days = Math.max(1, calendarDayDifference(start, end));
  const prevEnd = new Date(start);
  const prevStart = addDays(prevEnd, -days);
  return { start: prevStart, end: prevEnd, label: rangeLabel(prevStart, addDays(prevEnd, -1)) };
}
