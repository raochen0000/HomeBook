import { type ReportAnalyticsInput } from '@/api';
import { type Dimension } from '@/lib/report';

export type ReportAnalysisView =
  | 'trend'
  | 'category'
  | 'balance'
  | 'member'
  | 'rhythm'
  | 'insights'
  | 'category-detail'
  | 'comparison'
  | 'category-change'
  | 'top-expenses';

export const EMPTY_INPUT: ReportAnalyticsInput = {
  start: '1970-01-01',
  end: '1970-01-02',
  previousStart: '1969-12-31',
  historyStart: '1970-01-01',
  memberIds: [],
  categoryIds: [],
};

export type RouteParams = Record<string, string | string[]>;
export type AnalyticsRange = { start: Date; end: Date };
export type ComparisonRanges = { current: AnalyticsRange; previous: AnalyticsRange };
export type AnalysisScope = 'expense' | 'income' | 'balance';
export type DisplayCategory = { id: string; name: string; amount: number; color: string };

export function firstParam(params: RouteParams, key: string): string | undefined {
  const value = params[key];
  return Array.isArray(value) ? value[0] : value;
}

export function idParams(params: RouteParams, key: string): string[] {
  const value = firstParam(params, key);
  return value ? value.split(',').filter(Boolean) : [];
}

export function parseDateKey(value: string | undefined): Date | null {
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day ? date : null;
}

export function routeInput(params: RouteParams): ReportAnalyticsInput | null {
  const start = firstParam(params, 'start');
  const end = firstParam(params, 'end');
  const previousStart = firstParam(params, 'previousStart');
  const historyStart = firstParam(params, 'historyStart');
  if (!parseDateKey(start) || !parseDateKey(end) || !parseDateKey(previousStart) || !parseDateKey(historyStart))
    return null;
  return {
    start: start ?? '',
    end: end ?? '',
    previousStart: previousStart ?? '',
    historyStart: historyStart ?? '',
    memberIds: idParams(params, 'members'),
    categoryIds: idParams(params, 'categories'),
  };
}

export function comparisonRanges(params: RouteParams): ComparisonRanges | null {
  const currentStart = parseDateKey(firstParam(params, 'comparisonCurrentStart'));
  const currentEnd = parseDateKey(firstParam(params, 'comparisonCurrentEnd'));
  const previousStart = parseDateKey(firstParam(params, 'comparisonPreviousStart'));
  const previousEnd = parseDateKey(firstParam(params, 'comparisonPreviousEnd'));
  if (!currentStart || !currentEnd || !previousStart || !previousEnd) return null;
  if (currentEnd <= currentStart || previousEnd <= previousStart) return null;
  return { current: { start: currentStart, end: currentEnd }, previous: { start: previousStart, end: previousEnd } };
}

export function scopeFromParam(value: string | undefined): AnalysisScope {
  if (value === 'income' || value === 'balance') return value;
  return 'expense';
}

export function dimensionFromParam(value: string | undefined): Dimension {
  if (value === 'week' || value === 'year' || value === 'custom') return value;
  return 'month';
}
