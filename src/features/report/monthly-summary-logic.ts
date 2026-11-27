import type { MonthlyStoryCategory } from '@/lib/monthly-summary-story';

/** Route values are untrusted, including deep links with array or malformed params. */
export function initialSummaryPeriod(value: unknown, current: string): string {
  return typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value) && value <= current
    ? value
    : current;
}

export function shiftSummaryPeriod(period: string, delta: -1 | 1): string {
  const [year, month] = period.split('-').map(Number);
  const index = year * 12 + month - 1 + delta;
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${String((index % 12) + 1).padStart(2, '0')}`;
}

export type SummaryPeriodView = {
  period: string;
  scrollDistance: number;
  keepHeader: boolean;
};

/** Header controls keep the reading position; the initial control and horizontal swipe start at the top. */
export function navigateSummaryPeriod(
  view: SummaryPeriodView,
  delta: -1 | 1,
  earliestPeriod: string,
  currentPeriod: string,
  headerScrollDistance: number | null,
): SummaryPeriodView {
  if ((delta === -1 && view.period <= earliestPeriod) || (delta === 1 && view.period >= currentPeriod)) return view;
  return {
    period: shiftSummaryPeriod(view.period, delta),
    scrollDistance: Math.max(0, headerScrollDistance ?? 0),
    keepHeader: headerScrollDistance !== null,
  };
}

/** Clamp a preserved reading position to the new month's scrollable content. */
export function summaryRestoredScrollOffset(
  distance: number,
  contentHeight: number,
  viewportHeight: number,
  topInset: number,
): number {
  const maxDistance = Math.max(0, contentHeight + topInset - viewportHeight);
  return Math.min(Math.max(0, distance), maxDistance) - topInset;
}

/** Finish when the cover's gap below the navigation bar matches its original gap below the month control. */
export function summaryHeaderProgress(
  offset: number,
  topInset: number,
  controlHeight: number,
  coverGap: number,
): number {
  'worklet';
  const transitionDistance = controlHeight - coverGap;
  if (transitionDistance <= 0) return 0;
  return Math.min(1, Math.max(0, (offset + topInset) / transitionDistance));
}

/** Linear selection preserves the existing first-item ordering when ratios tie. */
export function selectAttentionBudget(
  categories: readonly { category_id: string; amount: number }[],
  usage: ReadonlyMap<string, number> | undefined,
): { id: string; used: number; total: number } | undefined {
  let selected: { id: string; used: number; total: number } | undefined;
  if (!usage) return selected;
  for (const category of categories) {
    const used = usage.get(category.category_id) ?? 0;
    if (category.amount <= 0 || used < category.amount * 0.8) continue;
    if (!selected || used / category.amount > selected.used / selected.total) {
      selected = { id: category.category_id, used, total: category.amount };
    }
  }
  return selected;
}

/** Totals are computed over the complete set before the server limits its returned rows. */
export function remainingCategoryAmount(total: number, categories: readonly MonthlyStoryCategory[]): number {
  return Math.max(0, total - categories.reduce((sum, category) => sum + category.amount, 0));
}

export function budgetStatus(used: number, total: number): 'normal' | 'warning' | 'danger' | null {
  if (total <= 0) return null;
  if (used > total) return 'danger';
  if (used >= total * 0.8) return 'warning';
  return 'normal';
}
